import { Container, getContainer } from '@cloudflare/containers';
import { controlSpan } from './telemetry';
import html from '../dns32/demo.html?raw';
interface Env { VERSION: {id: string}; HONEYCOMB_API_KEY: string; DOOM: DurableObjectNamespace<DoomContainer>; DNSDEMO_ACCESS_TOKEN: string }
type State = { phase: string; [key: string]: unknown };
async function authenticated(request: Request, secret: string): Promise<boolean> {
  if (!secret) return false;
  const token = request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('dnsdemo='))?.slice(8) ?? '';
  const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [a,b] = await Promise.all([digest(token),digest(secret)]);
  return new Uint8Array(a).every((x,i) => x === new Uint8Array(b)[i]);
}
const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
export class DoomContainer extends Container<Env> {
  defaultPort = 8080;
  sleepAfter = '5m';
  enableInternet = false;
  envVars = {DNSDEMO_ACCESS_TOKEN:this.env.DNSDEMO_ACCESS_TOKEN};
  // Publish a complete generation before accepting a new start or stop.
  private serial: Promise<void> = Promise.resolve();
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const result=this.serial.then(fn);
    this.serial=result.then(()=>{},()=>{});
    return result;
  }
  async pollRun() {
    return this.exclusive(()=>this.pollCurrent());
  }
  private async pollCurrent() {
    try {
      const previous=await this.ctx.storage.get<State>('status');
      if(!previous || !['starting','running'].includes(previous.phase)) return;
      const started=await this.ctx.storage.get<number>('runStarted');
      if(started && Date.now()-started>36*60_000) throw new Error('Computation exceeded 36-minute watchdog');
      const response=await this.containerFetch('http://localhost/api/status');
      if(!response.ok) throw new Error('Container status request failed');
      let state=await response.json<State>();
      if(state.phase==='idle' && previous && ['starting','running'].includes(previous.phase)) {
        state={...previous,phase:'failed',error:'Container restarted during the computation. Start a new run.'};
      }
      const updates:Record<string,unknown>={status:state,pollErrors:0};
      if (['starting','running'].includes(state.phase)) {
        this.renewActivityTimeout();
        await this.ctx.storage.put(updates);
        await this.schedule(5,'pollRun');
      } else if(state.phase==='complete') {
        for (const path of ['/api/image','/api/result','/api/report']) {
          const result=await this.containerFetch('http://localhost'+path);
          if(result.status===404 && path!=='/api/result') continue; // Fibonacci has no frame/report.
          if(!result.ok) throw new Error('Completed result retrieval failed');
          const body=await result.arrayBuffer();
          // Current result/report/frame are 26/30/3 KB; stay below the 128 KiB DO value limit.
          if(body.byteLength>120*1024) throw new Error('Completed result exceeds durable storage size limit');
          updates[path]={body,type:result.headers.get('Content-Type') ?? 'application/octet-stream'};
        }
        await this.ctx.storage.put(updates);
      } else await this.ctx.storage.put(updates);
    } catch(error) {
      const failures=(await this.ctx.storage.get<number>('pollErrors') ?? 0)+1;
      await this.ctx.storage.put('pollErrors',failures);
      const started=await this.ctx.storage.get<number>('runStarted');
      if(failures<6 && (!started || Date.now()-started<=36*60_000)) {
        await this.schedule(5,'pollRun');
      } else {
        const previous=await this.ctx.storage.get<State>('status') ?? {};
        await this.ctx.storage.put('status',{...previous,phase:'failed',error:'Computation or result retrieval failed.'});
        await this.stop();
      }
    }
  }
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const control = await authenticated(request,this.env.DNSDEMO_ACCESS_TOKEN);
    if(request.method==='POST') {
      if(!control) return Response.json({error:'Demo access required'},{status:403,headers});
      const origin=request.headers.get('Origin');
      if(origin && origin!==new URL(request.url).origin) return new Response('Origin mismatch',{status:403});
      if(!['/api/run','/api/stop'].includes(path)) return new Response('Not found',{status:404});
      return this.exclusive(async()=>{
      const forwarded = new Request(request);
      forwarded.headers.delete('Origin'); // Already checked against the public URL.
      forwarded.headers.set('X-Forwarded-Proto','https');
      const response=await this.containerFetch(forwarded);
      if(path==='/api/run' && response.status===202) {
        await this.ctx.storage.delete(['/api/image','/api/result','/api/report']);
        await this.ctx.storage.put('status',{phase:'starting'});
        await this.ctx.storage.put('runStarted',Date.now());
        await this.ctx.storage.put('pollErrors',0);
        await this.schedule(1,'pollRun');
      }
      if(path==='/api/stop' && response.ok) {
        await this.ctx.storage.put('status',{phase:'stopped'});
      }
      return response;
      });
    }
    const state=await this.ctx.storage.get<State>('status') ?? {phase:'idle'};
    if(path==='/api/status') return Response.json({...state,can_control:control},{headers});
    if(!['/api/image','/api/result','/api/report'].includes(path)) return new Response('Not found',{status:404});
    if(['starting','running'].includes(state.phase)) return this.containerFetch(request);
    const saved=await this.ctx.storage.get<{body:ArrayBuffer;type:string}>(path);
    return saved ? new Response(saved.body,{headers:{...headers,'Content-Type':saved.type}}) : new Response('Not found',{status:404});
  }
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url=new URL(request.url);
    if(url.searchParams.has('access')) {
      const check=new Request(request);check.headers.set('Cookie','dnsdemo='+url.searchParams.get('access'));
      const valid=await authenticated(check,env.DNSDEMO_ACCESS_TOKEN);
      return new Response(null,{status:303,headers:{...headers,Location:'/', 'Set-Cookie':(valid?'dnsdemo='+env.DNSDEMO_ACCESS_TOKEN:'dnsdemo=; Max-Age=0')+'; Path=/; HttpOnly; Secure; SameSite=Lax'}});
    }
    if(url.pathname==='/' && request.method==='GET') return new Response(html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
    const started=Date.now();
    const response=await getContainer(env.DOOM,'stage').fetch(request);
    if (request.method==='POST' && response.ok && ['/api/run','/api/stop'].includes(url.pathname)) {
      ctx.waitUntil(controlSpan(env,'dns-doom.'+url.pathname.slice(5),started,response.status).catch(()=>{}));
    }
    return response;
  }
} satisfies ExportedHandler<Env>;
