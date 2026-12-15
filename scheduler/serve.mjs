import {randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile,chmod,lstat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {resolve} from 'node:path';
import {readAccount,Adapter} from './adapter.mjs';
import {Store} from './store.mjs';
import {Engine} from './engine.mjs';
import {createHttp} from './http.mjs';
process.umask(0o077);
const account=await readAccount();const state=resolve(homedir(),'.local/state/opencode-orchestrator',account.id,'scheduler');await mkdir(state,{mode:0o700,recursive:true});const info=await lstat(state);if(!info.isDirectory()||info.uid!==process.getuid())throw new Error('Unsafe scheduler state directory');await chmod(state,0o700);
const tokenPath=resolve(state,'access-token');let token;try{const info=await lstat(tokenPath);if(!info.isFile()||info.uid!==process.getuid()||(info.mode&0o077)!==0)throw new Error('Unsafe token file');token=(await readFile(tokenPath,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;token=randomBytes(32).toString('hex');await writeFile(tokenPath,token+'\n',{mode:0o600,flag:'wx'});}
if(!/^[a-f0-9]{64}$/.test(token))throw new Error('Invalid scheduler token');
if(process.argv.includes('--token')){console.log(token);process.exit(0);} // explicit user action only; never service logs
if(process.env.OPENCODE_SCHEDULER_LOCKED!=='1')throw new Error('Start through scripts/run-scheduler.sh (requires exclusive flock)');
const port=Number(process.env.OPENCODE_SCHEDULER_PORT??(+new URL(account.baseUrl).port+10));if(!Number.isInteger(port)||port<1024||port>65535||port===+new URL(account.baseUrl).port)throw new Error('Invalid scheduler port');
const adapter=new Adapter(account,process.env.OPENCODE_PASSWORD);const store=new Store(resolve(state,'scheduler.sqlite'),account.id);const engine=new Engine(store,adapter);const server=createHttp({store,adapter,account,token,port});
await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});engine.start();console.log(`OpenCode Session Scheduler: http://127.0.0.1:${port}/ (account ${account.id})`);
let closing=false;const shutdown=async()=>{if(closing)return;closing=true;server.close();await engine.stop();store.close();process.exit(0);};process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
