import {build} from 'esbuild';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
const dir=await mkdtemp(tmpdir()+'/dnsdoom-worker-');
await build({entryPoints:['src.ts'],bundle:true,platform:'node',format:'esm',outfile:dir+'/worker.mjs',loader:{'.html':'text'},plugins:[{name:'raw-html',setup(b){b.onResolve({filter:/\.html\?raw$/},args=>({path:new URL('../dns32/demo.html',new URL('../',import.meta.url)).pathname}));}}],alias:{'@cloudflare/containers':new URL('./container-stub.ts',import.meta.url).pathname}});
const {DoomContainer,default:worker}=await import(dir+'/worker.mjs');
const secret='test-only-secret';
const request=(path,method='GET',auth=false)=>new Request('https://doom.example'+path,{method,headers:auth?{Cookie:'dnsdemo='+secret}:{}});
test('public page and idle status never start a container',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 assert.equal((await worker.fetch(request('/'),{DNSDEMO_ACCESS_TOKEN:secret})).status,200);
 assert.deepEqual(await (await c.fetch(request('/api/status'))).json(),{phase:'idle',can_control:false});
 assert.equal(c.calls.length,0);
});
test('unauthorized and cross-origin starts are rejected before compute',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 assert.equal((await c.fetch(request('/api/run','POST'))).status,403);
 const r=request('/api/run','POST',true);r.headers.set('Origin','https://evil.example');
 assert.equal((await c.fetch(r)).status,403);assert.equal(c.calls.length,0);
});
test('active job renews and completed result survives without waking compute',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 c.responses.set('/api/run',()=>Response.json({id:'test'},{status:202}));
 assert.equal((await c.fetch(request('/api/run','POST',true))).status,202);
 assert.deepEqual(c.schedules,[[1,'pollRun']]);
 c.responses.set('/api/status',()=>Response.json({phase:'running',id:'test'}));
 await c.pollRun();assert(c.calls.includes('renew'));
 c.responses.set('/api/status',()=>Response.json({phase:'complete',id:'test'}));
 c.responses.set('/api/image',()=>new Response('frame',{headers:{'Content-Type':'image/png'}}));
 await c.pollRun();const count=c.calls.length;
 assert.equal(await (await c.fetch(request('/api/image'))).text(),'frame');
 assert.equal((await (await c.fetch(request('/api/status'))).json()).phase,'complete');
 assert.equal(c.calls.length,count);
});

test('poll failures retry then settle failed and stop compute',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 await c.ctx.storage.put('status',{phase:'running'});
 c.responses.set('/api/status',()=>{throw new Error('unavailable')});
 for(let i=0;i<6;i++) await c.pollRun();
 assert.equal(c.schedules.length,5);
 assert.equal((await c.ctx.storage.get('status')).phase,'failed');
 assert(c.calls.includes('stop'));
});
test('lost container state does not leave a permanently running result',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 await c.ctx.storage.put('status',{phase:'running',id:'test'});
 c.responses.set('/api/status',()=>Response.json({phase:'idle'}));
 await c.pollRun();
 assert.equal((await c.ctx.storage.get('status')).phase,'failed');
});

test('partial retrieval cannot publish a completed run or a stale frame',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 await c.ctx.storage.put('status',{phase:'running'});
 c.responses.set('/api/status',()=>Response.json({phase:'complete'}));
 c.responses.set('/api/result',()=>new Response(null,{status:500}));
 await c.pollRun();
 assert.equal((await c.ctx.storage.get('status')).phase,'running');
 assert.equal(await c.ctx.storage.get('/api/image'),undefined);
});
test('a queued stop wins over an outstanding status read and later alarm',async()=>{
 const c=new DoomContainer({DNSDEMO_ACCESS_TOKEN:secret});
 await c.ctx.storage.put('status',{phase:'running'});
 const pending=Promise.withResolvers();
 c.responses.set('/api/status',()=>pending.promise);
 c.responses.set('/api/stop',()=>Response.json({stopped:true}));
 const first=c.pollRun();
 const stop=c.fetch(request('/api/stop','POST',true));
 pending.resolve(Response.json({phase:'running'}));
 await Promise.all([first,stop]);
 const count=c.calls.length;
 await c.pollRun();
 assert.equal(c.calls.length,count);
 assert.equal((await c.ctx.storage.get('status')).phase,'stopped');
});

test('accepted controls export metadata without the presenter secret',async t=>{
 const key='ingest-test';
 const sink=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:200}));
 const waits=[];
 const env={DOOM:{fetch:async()=>new Response(null,{status:202})},DNSDEMO_ACCESS_TOKEN:secret,
   HONEYCOMB_API_KEY:key,VERSION:{id:'synthetic-version'}};
 const response=await worker.fetch(request('/api/run','POST',true),env,{waitUntil:x=>waits.push(x)});
 assert.equal(response.status,202);
 await Promise.all(waits);
 const payload=sink.mock.calls[0].arguments[1].body;
 assert.match(payload,/dns-doom.run/);
 assert.ok(!payload.includes(secret) && !payload.includes(key));
});
