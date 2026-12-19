"""Select RAM-backed DNS scratch, then drop privileges before serving HTTP."""
import os
from pathlib import Path

minimum = 3 * 1024**3
mounts = [(Path(parts[1]), parts[2]) for line in Path('/proc/mounts').read_text().splitlines()
          if len(parts := line.split()) >= 3]

def ram_backed(path):
    matches = [(len(str(mount)), kind) for mount, kind in mounts
               if path == mount or mount in path.parents]
    return bool(matches and max(matches)[1] in ('tmpfs', 'devtmpfs'))

explicit = os.environ.get('DNS32_TMPDIR')
candidates = [Path(explicit)] if explicit else [Path('/run/dnsdoom'), Path('/dev/shm'), Path('/dev')]
for parent in candidates:
    if not parent.is_dir() or not ram_backed(parent):
        continue
    space = os.statvfs(parent)
    if space.f_bavail * space.f_frsize < minimum:
        continue
    scratch = parent / 'dnsdoom-scratch'
    scratch.mkdir(mode=0o700, exist_ok=True)
    os.chown(scratch, 10001, 10001)
    os.environ['DNS32_TMPDIR'] = str(scratch)
    print(f'DNS scratch: {scratch} (RAM filesystem, {space.f_bavail * space.f_frsize // 1024**2} MiB free)', flush=True)
    break
else:
    raise SystemExit('DNS Doom needs >=3 GiB free RAM-backed scratch. Locally add --tmpfs /run/dnsdoom:rw,size=4g. No slow disk fallback is used.')
os.setgroups([])
os.setgid(10001)
os.setuid(10001)
os.execvp('python', ['python', '-m', 'dns32.demo', '--host', '0.0.0.0', '--port', '8080'])
