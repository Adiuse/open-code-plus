import { randomBytes } from 'node:crypto';
import { mkdir,readFile,writeFile,chmod,lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { readAccount,Adapter } from './adapter.mjs';
import { Store } from './store.mjs';
import { Engine } from './engine.mjs';
import { createHttp } from './http.mjs';
import { createNativeService } from './native-service.mjs';
import { readSettings } from './settings.mjs';
import {readGatewayConfig,GatewayDiscovery} from './gateway.mjs';

process.umask(0o077);
const account=await readAccount(),settings=readSettings(process.env,+new URL(account.baseUrl).port);
const state=resolve(homedir(),'.local/state/opencode-orchestrator',account.id,'scheduler');
await mkdir(state,{mode:0o700,recursive:true});
const info=await lstat(state);if(!info.isDirectory()||info.uid!==process.getuid())throw new Error('Unsafe scheduler state directory');await chmod(state,0o700);
async function checkPrivateFile(path){
  try{const info=await lstat(path);if(!info.isFile()||info.uid!==process.getuid()||(info.mode&0o077)!==0)throw new Error('Unsafe scheduler state file');return true;}
  catch(e){if(e.code==='ENOENT')return false;throw e;}
}
const legacy=process.env.OPENCODE_SCHEDULER_LEGACY_BROWSER;
if(legacy!==undefined&&!['0','1'].includes(legacy))throw new Error('Invalid OPENCODE_SCHEDULER_LEGACY_BROWSER');
const legacyEnabled=legacy==='1'||(legacy!=='0'&&settings.portalPort>0);
let token;
if(legacyEnabled||process.argv.includes('--token')){
  const tokenPath=resolve(state,'access-token');
  if(!await checkPrivateFile(tokenPath)){
    try{await writeFile(tokenPath,randomBytes(32).toString('hex')+'\n',{mode:0o600,flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
  }
  await checkPrivateFile(tokenPath);token=(await readFile(tokenPath,'utf8')).trim();
  if(!/^[a-f0-9]{64}$/.test(token))throw new Error('Invalid scheduler token');
}
if(process.argv.includes('--token')){console.log(token);process.exit(0);} // explicit legacy action only; never service logs
if(process.env.OPENCODE_SCHEDULER_LOCKED!=='1')throw new Error('Start through scripts/run-scheduler.sh (requires exclusive flock)');
const dbFile=resolve(state,'scheduler.sqlite');for(const file of [dbFile,dbFile+'-wal',dbFile+'-shm'])await checkPrivateFile(file);
const required=process.env.OPENCODE_SCHEDULER_GATEWAY_REQUIRED;
if(required!==undefined&&!['0','1'].includes(required))throw new Error('Invalid OPENCODE_SCHEDULER_GATEWAY_REQUIRED');
const gatewayConfig=await readGatewayConfig(resolve(state,'gateway.json'),account.id,required==='1');
const gateway=gatewayConfig?new GatewayDiscovery(gatewayConfig,settings):null;
const adapter=new Adapter(account,process.env.OPENCODE_PASSWORD,{...settings,gateway}),store=new Store(dbFile,account.id);
let closing=false;
const engine=new Engine(store,adapter,{...settings,onFatal:()=>void shutdown(1)});
const native=createNativeService({store,adapter,account,port:settings.port,maxMessageBytes:settings.maxMessageBytes});
const server=createHttp({store,adapter,account,token,port:settings.port,portalPort:settings.portalPort,maxMessageBytes:settings.maxMessageBytes,native,legacyEnabled});
async function shutdown(code=0){if(closing)return;closing=true;const closed=new Promise(ok=>server.close(ok));server.closeIdleConnections?.();await Promise.all([closed,native.close(),engine.stop()]);store.close();process.exitCode=code;}
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(settings.port,'127.0.0.1',ok);});
try{await native.start(state);}catch(e){await shutdown(1);throw e;}
engine.start();console.log(`OpenCode Session Scheduler ready (account ${account.id}, loopback port ${settings.port})`);
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
