import { bindings, defineConfig, defineContainer, exports } from 'cf/config';
const doom = defineContainer({
  name:'dns-doom-container',
  image:{dockerfile:'../Dockerfile.cloudflare',buildContext:'..'},
  instanceType:'standard-3',maxInstances:1,
});
export default defineConfig({
  accountId:'e857c740cc49dc71df4e5a92c4aa007b',
  containers:[doom],
  worker:{
    name:'dns-doom-container',entrypoint:'src.ts',compatibilityDate:'2026-10-05',workersDev:true,
    observability:{enabled:false},
    exports:{DoomContainer:exports.durableObject({storage:'sqlite',container:doom})},
    env:{VERSION:bindings.versionMetadata(),HONEYCOMB_API_KEY:bindings.secret(),DOOM:bindings.durableObject({worker:'dns-doom-container',exportName:'DoomContainer'}),DNSDEMO_ACCESS_TOKEN:bindings.secret()},
    domains:['doom.shitposting.monster'],
  },
});
