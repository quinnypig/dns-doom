# Cloudflare staging for DNS Doom

The Cloudflare path runs the existing DNS32 computation and BIND inside
one container. The public demo at doom.shitposting.cloud still uses the
EC2 tunnel. The separate staging domain in the configuration is
doom.shitposting.monster. A build does not change either route.

## Verification

From cloudflare run `npm ci`, `npm run check`, `npm test` and `npm run build`.
The scripts use the locked cf CLI through agent-env. The build also needs
Docker buildx with linux/amd64 support. Do not change the host's binfmt
configuration as part of a deployment.

For a native container test run from the repository root with an isolated
test credential supplied by a private file outside the repository.

```sh
docker build -f Dockerfile.cloudflare -t dnsdoom-cloudflare:test .
docker run --rm --name dnsdoom-cf-test --cpus 2 --memory 8g \
  --tmpfs /run/dnsdoom:rw,size=4g --env-file /path/to/private-test.env \
  -p 127.0.0.1:8772:8080 dnsdoom-cloudflare:test
```

The direct executor is opt-in. The existing service still launches Docker.
The entrypoint requires at least 3 GiB free on a RAM filesystem before
dropping privileges. Test this on Cloudflare before moving traffic.
The container has no external network access. The presenter controls
jobs with the private DNSDEMO_ACCESS_TOKEN cookie. Do not share control
links or record request URLs containing credentials.

A scheduled poll checks active work every five seconds. Operator changes
and polls are serialized. Completion publishes the result and any frame
and report together. A restarted job, six poll errors or the 36-minute
watchdog lead to a failed run. The container sleeps after five idle minutes.
The Worker keeps only the latest result set. Historical EC2 artifacts
must be preserved separately. Do not retire them with the service.

## Cutover gates

1. Confirm the personal account's Containers entitlement, deployment grant,
   authorized usage and staging domain ownership. A previous attempt on
   2026-10-05 created a Worker before the Containers step failed. Inspect
   existing state before another attempt. A token authorization error alone
   does not establish plan status.
2. Provision the operator secret and personal-scope HONEYCOMB_API_KEY out
   of band. Follow the telemetry runbook. With approval use `npm run deploy`
   from here, supplying secrets through the approved private mechanism.
3. Verify local RAM capacity, denied viewer writes and an accepted Fibonacci
   run. Check the run span for the Worker version. Exercise stop, restart,
   cold start and the existing reference checks. Verify the latest result
   remains readable after sleep without starting compute.
4. Keep the original tunnel and history available. Only after the staging
   checks pass, update the production route and telemetry environment in a
   separate reviewed change. To reverse, stop accepting jobs on the Worker,
   drain active work and restore the original tunnel route.
