export class Container {
  env: any;
  ctx: any;
  calls: any[] = [];
  schedules: any[] = [];
  responses = new Map<string, any>();
  constructor(env: any) {
    this.env=env;
    const data=new Map();
    this.ctx={storage:{get:async(k:string)=>data.get(k),put:async(k:any,v:any)=>typeof k==='string'?data.set(k,v):Object.entries(k).forEach(([key,value])=>data.set(key,value)),delete:async(keys:string[])=>keys.forEach(k=>data.delete(k))}};
  }
  async containerFetch(request:Request|string) {
    const path=new URL(typeof request==='string'?request:request.url).pathname;
    this.calls.push(path);
    return this.responses.get(path)?.() ?? Response.json({});
  }
  async schedule(delay:number,name:string){this.schedules.push([delay,name]);}
  async stop(){this.calls.push('stop');}
  renewActivityTimeout(){this.calls.push('renew');}
}
export function getContainer(env:any){return env;}
