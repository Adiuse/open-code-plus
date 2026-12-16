import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {mkdtemp,mkdir,rm,lstat,chmod,readFile,symlink,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {Store} from '../scheduler/store.mjs';
import {createHttp} from '../scheduler/http.mjs';
import {createNativeService} from '../scheduler/native-service.mjs';
import {NativeClient} from '../scheduler/native-client.mjs';
import {seal,unseal,derive,random,parseInvitation} from '../scheduler/native-crypto.mjs';
const port=async()=>{const p=createServer();await new Promise(r=>p.listen(0,'127.0.0.1',r));const n=p.address().port;await new Promise(r=>p.close(r));return n;};
const selected={agent:'plan',model:{providerID:'sub2api-plus',id:'gpt',variant:'high'},policy:'match',gatewayEffort:'high'};
const spec=(n=1)=>({projectId:'proj',sessionId:'ses_'+n,date:'2099-12-17',time:'03:00',timezone:'Asia/Tehran',message:'continue '+n,repeat:'once',missedPolicy:'catchup',graceMinutes:15,selection:selected});
async function fixture(t){
  const root=await mkdtemp(resolve('n-'));
  const services=[];
  t.after(async()=>{for(const s of services)await s.close();await rm(root,{recursive:true,force:true});});
  async function make(id){
    const home=join(root,id),dir=join(home,'.local/state/opencode-orchestrator',id,'scheduler');await mkdir(dir,{recursive:true,mode:0o700});
    const p=await port(),account={id,name:'Account '+id};const adapter={async verify(project,session){if(project!=='proj'||!/^ses_[1-4]$/.test(session))throw new Error('Destination is invalid');},async list(){return [{id:'proj',name:'Project',sessions:[1,2,3,4].map(n=>({id:'ses_'+n,title:'Session '+n}))}];},async catalog(){return {agents:[{id:'plan',name:'Plan'}],models:[{...selected.model,variants:['high'],variantEfforts:[{id:'high',effort:'high'}]}],current:{agent:'build',model:selected.model},gateway:{mode:'manifest'}};},async validateSelection(_p,_s,selection){if(selection?.model?.providerID!=='sub2api-plus')throw new Error('Invalid model');return {...selection,gatewayEffort:'high'};}};
    const s={id,home,dir,port:p,adapter,client:new NativeClient({home,accountId:id}),clock:Date.now,async start(){this.store=new Store(join(dir,'scheduler.sqlite'),id);this.native=createNativeService({store:this.store,adapter,account,port:p,clock:()=>this.clock()});this.http=createHttp({store:this.store,adapter,account,token:'a'.repeat(64),port:p,native:this.native,clock:()=>this.clock()});await new Promise((ok,fail)=>{this.http.once('error',fail);this.http.listen(p,'127.0.0.1',ok);});await this.native.start(dir);},async close(){if(!this.http)return;await Promise.all([this.native.close(),new Promise(r=>this.http.close(r))]);this.store.close();this.http=null;}};
    services.push(s);await s.start();return s;
  }
  return {make,root};
}
test('native private owner credential, three accounts, 12 sessions and 24 schedules; links survive Desktop and service restart',async t=>{
  const f=await fixture(t),a=await f.make('aa'),b=await f.make('bb'),c=await f.make('cc');
  assert.equal((await lstat(join(a.dir,'native-owner.json'))).mode&0o777,0o600);
  const automatic=new NativeClient({home:a.home});assert.equal((await automatic.accounts())[0].id,'aa');
  for(const s of [b,c]){const invite=await s.client.ownerAction('invite',{});await a.client.connect(invite.code);assert.equal((await s.client.ownerAction('links',{})).links.length,1);}
  let desktop=new NativeClient({home:a.home,accountId:'aa'});
  assert.deepEqual((await desktop.accounts()).map(x=>x.id).sort(),['aa','bb','cc']);
  for(const s of [a,b,c]){const data=await desktop.rpc(s.id,'sessions');assert.equal(data.projects[0].sessions.length,4);for(let n=1;n<=4;n++){assert.equal((await desktop.rpc(s.id,'options',{project:'proj',session:'ses_'+n})).gateway.mode,'manifest');for(let j=0;j<2;j++)await desktop.rpc(s.id,'create',{spec:spec(n),creationId:randomUUID()});}}
  for(const s of [a,b,c]){const data=await desktop.rpc(s.id,'state');assert.equal(data.schedules.length,8);assert.ok(data.schedules.every(r=>r.accountId===s.id&&r.spec.selection.gatewayEffort==='high'));}
  const rows=(await desktop.rpc('bb','state')).schedules;await desktop.rpc('bb','setEnabled',{id:rows[0].id,revision:1,enabled:false});
  await assert.rejects(desktop.rpc('aa','remove',{id:rows[0].id,revision:1}),/Schedule not found/);
  await assert.rejects(desktop.rpc('bb','setEnabled',{id:rows[0].id,revision:1,enabled:true}),/Schedule changed/);
  await desktop.rpc('bb','replace',{id:rows[1].id,revision:1,spec:{...spec(1),message:'updated'}});
  await desktop.rpc('bb','remove',{id:rows[2].id,revision:1});
  await b.close();await b.start();desktop=new NativeClient({home:a.home,accountId:'aa'});assert.equal((await desktop.rpc('bb','state')).schedules.length,7);
  assert.equal((await desktop.rpc('cc','state')).schedules.length,8);
  assert.equal((await lstat(join(desktop.links,'bb.json'))).mode&0o777,0o600);
  const records=await b.client.ownerAction('links',{});assert.ok(!JSON.stringify(records).includes('key'));
  await desktop.disconnect('bb',false);assert.equal((await b.client.ownerAction('links',{})).links.length,0);assert.equal(b.store.list().length,7);
});
test('native encrypted protocol rejects replay, cross-account/ciphertext substitution, browser and expired invitations',async t=>{
  const f=await fixture(t),a=await f.make('aa'),b=await f.make('bb');
  const invitation=await b.client.ownerAction('invite',{}),parsed=parseInvitation(invitation.code);
  await a.client.connect(invitation.code);
  const link=JSON.parse(await readFile(join(a.client.links,'bb.json'),'utf8'));
  const raw={account:'bb',id:link.id,box:seal(link.key,'request','bb',link.id,{request:random(),at:Date.now(),op:'state',input:{}})};
  const post=(s,path,data,headers={})=>fetch('http://127.0.0.1:'+s.port+path,{method:'POST',headers:{'Content-Type':'application/json',connection:'close',...headers},body:JSON.stringify(data)});
  const first=await post(b,'/api/native/rpc',raw);assert.equal(first.status,200);assert.equal(unseal(link.key,'response','bb',link.id,(await first.json()).box).account.id,'bb');
  assert.equal((await post(b,'/api/native/rpc',raw)).status,401);
  assert.equal((await post(a,'/api/native/rpc',{...raw,account:'aa'})).status,401);
  assert.equal((await post(b,'/api/native/rpc',{...raw,box:{...raw.box,tag:'0'.repeat(32)}})).status,401);
  assert.equal((await post(b,'/api/native/rpc',raw,{origin:'http://127.0.0.1:'+b.port})).status,401);
  assert.equal((await post(b,'/api/native/rpc',raw,{cookie:'anything'})).status,401);
  assert.equal((await post(b,'/api/native/enroll',{account:'bb',id:parsed.id,box:seal(parsed.secret,'enroll','bb',parsed.id,{link:random()})})).status,401);
  const expired=parseInvitation((await b.client.ownerAction('invite',{})).code);b.clock=()=>Date.now()+301000;
  assert.equal((await post(b,'/api/native/enroll',{account:'bb',id:expired.id,box:seal(expired.secret,'enroll','bb',expired.id,{link:random()})})).status,401);
  b.clock=Date.now;await b.close();await b.start();
  assert.equal((await post(b,'/api/native/rpc',raw)).status,401);
  const stale={...raw,box:seal(link.key,'request','bb',link.id,{request:random(),at:Date.now()-121000,op:'state',input:{}})};
  assert.equal((await post(b,'/api/native/rpc',stale)).status,401);
  const wrong=derive(parsed.secret,'aa',link.id);assert.throws(()=>unseal(wrong,'request','bb',link.id,raw.box));
});
test('revocation fences in-flight catalog and write; owner access remains; uncertain native create is idempotent',async t=>{
  const f=await fixture(t),a=await f.make('aa'),b=await f.make('bb');
  await a.client.connect((await b.client.ownerAction('invite',{})).code);
  const id=randomUUID();const first=await a.client.rpc('bb','create',{spec:spec(),creationId:id});
  const second=await a.client.rpc('bb','create',{spec:spec(),creationId:id});assert.equal(first.id,second.id);assert.equal(b.store.list().length,1);
  await assert.rejects(a.client.rpc('bb','create',{spec:{...spec(),message:'changed'},creationId:id}),/Schedule already exists/);
  let release,entered;const inflight=new Promise(r=>entered=r);b.adapter.verify=async()=>{entered();await new Promise(r=>release=r);};
  const pending=a.client.rpc('bb','create',{spec:spec(2)});const rejection=assert.rejects(pending,/revoked|expired/);await inflight;
  const [link]= (await b.client.ownerAction('links',{})).links;await b.client.ownerAction('revoke',{id:link.id});release();await rejection;
  assert.equal(b.store.list().length,1);await assert.rejects(a.client.rpc('bb','state'),/rejected/);
  assert.equal((await b.client.rpc('bb','state')).schedules.length,1);
  await a.client.disconnect('bb',true);assert.equal((await a.client.accounts()).length,1);
});
test('unsafe file mode, owner-file symlink, invalid target and account spoofing fail closed',async t=>{
  const f=await fixture(t),a=await f.make('aa'),b=await f.make('bb');
  await a.client.connect((await b.client.ownerAction('invite',{})).code);
  const path=join(a.client.links,'bb.json');await chmod(path,0o644);await assert.rejects(a.client.rpc('bb','state'),/Unsafe/);await chmod(path,0o600);
  await assert.rejects(a.client.rpc('bb','create',{spec:{...spec(),accountId:'aa'}}),/Invalid schedule field/);
  await assert.rejects(a.client.rpc('bb','create',{spec:{...spec(),sessionId:'ses_99'}}),/Destination/);
  await assert.rejects(a.client.rpc('bb','owner',{op:'invite'}),/Unsafe/);
  await assert.rejects(a.client.rpc('cc','state'),/ENOENT/);
  await a.close();const sock=join(a.dir,'native-owner.json');await symlink(b.dir+'/native-owner.json',sock);
  await assert.rejects(a.client.rpc('aa','state'),/Unsafe/);await unlink(sock);
});
test('native-only service blocks legacy browser; owner credential rotates; paginated CRUD does not cap schedules',async t=>{
  const f=await fixture(t),a=await f.make('aa');
  const ownerFile=join(a.dir,'native-owner.json'),old=JSON.parse(await readFile(ownerFile,'utf8'));
  for(let n=0;n<12;n++)await a.client.rpc('aa','create',{spec:spec(n%4+1),creationId:randomUUID()});
  const all=await a.client.rpc('aa','state'),first=await a.client.rpc('aa','state',{scheduleLimit:5}),second=await a.client.rpc('aa','state',{scheduleLimit:5,scheduleOffset:5,includeHistory:false}),third=await a.client.rpc('aa','state',{scheduleLimit:5,scheduleOffset:10,includeHistory:false});
  assert.equal(first.moreSchedules,true);assert.equal(second.moreSchedules,true);assert.equal(third.moreSchedules,false);
  assert.deepEqual([...first.schedules,...second.schedules,...third.schedules].map(r=>r.id),all.schedules.map(r=>r.id));
  await a.close();await a.start();const current=JSON.parse(await readFile(ownerFile,'utf8'));assert.notEqual(current.key,old.key);
  const post=(path,data)=>fetch('http://127.0.0.1:'+a.port+path,{method:'POST',headers:{'Content-Type':'application/json',connection:'close'},body:JSON.stringify(data)});
  assert.equal((await post('/api/native/owner',{account:'aa',id:old.id,box:seal(old.key,'owner-request','aa',old.id,{request:random(),at:Date.now(),op:'state',input:{}})})).status,401);
  assert.equal((await a.client.rpc('aa','state')).schedules.length,12);
  await new Promise(r=>a.http.close(r));
  a.http=createHttp({store:a.store,adapter:a.adapter,account:{id:'aa',name:'A'},token:'a'.repeat(64),port:a.port,native:a.native,legacyEnabled:false});
  await new Promise((ok,fail)=>{a.http.once('error',fail);a.http.listen(a.port,'127.0.0.1',ok);});
  assert.equal((await fetch('http://127.0.0.1:'+a.port+'/',{headers:{connection:'close'}})).status,404);
  assert.equal((await post('/api/login',{token:'a'.repeat(64)})).status,404);
  assert.equal((await a.client.rpc('aa','state')).schedules.length,12);
});
test('revoked link cannot read catalog after in-flight discovery and cannot use owner operations',async t=>{
  const f=await fixture(t),a=await f.make('aa'),b=await f.make('bb');
  await a.client.connect((await b.client.ownerAction('invite',{})).code);
  const credential=JSON.parse(await readFile(join(a.client.links,'bb.json'),'utf8'));
  await assert.rejects(a.client.encrypted(credential,'invite',{}),/Invalid operation/);
  let release,entered;const inflight=new Promise(r=>entered=r);b.adapter.catalog=async()=>{entered();await new Promise(r=>release=r);return {secret:'must not appear'};};
  const pending=a.client.rpc('bb','options',{project:'proj',session:'ses_1'});const rejection=assert.rejects(pending,/revoked|expired/);await inflight;
  const [link]=(await b.client.ownerAction('links',{})).links;await b.client.ownerAction('revoke',{id:link.id});release();await rejection;
});
test('identical creation recovers after due time and catalog outage, with no second validation or duplicate',async t=>{
  const f=await fixture(t),a=await f.make('aa'),id=randomUUID(),request={spec:spec(),creationId:id};
  const first=await a.client.rpc('aa','create',request);
  a.adapter.verify=async()=>{throw new Error('Destination is unavailable');};
  // Keep the crypto wall clock intact; advance only the API clock using a direct dispatch.
  const {createSchedulerApi}=await import('../scheduler/api.mjs');
  const dispatch=createSchedulerApi({store:a.store,adapter:a.adapter,account:{id:'aa',name:'A'},clock:()=>Date.UTC(2100,0,1)});
  const replay=await dispatch('create',{creationId:id,spec:Object.fromEntries(Object.entries(request.spec).reverse())},()=>{});
  assert.equal(first.id,replay.id);assert.equal(a.store.list().length,1);
  await assert.rejects(dispatch('create',{creationId:id,spec:{...request.spec,message:'different'}},()=>{}),/Schedule already exists/);
  await assert.rejects(dispatch('create',request,()=>{throw new Error('revoked');}),/revoked/);
  a.store.setEnabled(id,1,false,Date.now());
  await assert.rejects(dispatch('create',request,()=>{}),/Schedule already exists/);
});
test('keyset schedule paging survives deletion before cursor; overview summary and history remain scoped',async t=>{
  const f=await fixture(t),a=await f.make('aa');
  for(let n=0;n<12;n++)await a.client.rpc('aa','create',{spec:spec(n%4+1),creationId:randomUUID()});
  const all=await a.client.rpc('aa','state'),first=await a.client.rpc('aa','state',{scheduleLimit:5,includeHistory:false});
  assert.equal(first.summary.total,12);assert.equal(first.summary.active,12);assert.ok(first.nextScheduleCursor);
  const descending=await a.client.rpc('aa','state',{scheduleLimit:5,newestFirst:true,includeHistory:false});
  assert.deepEqual(descending.schedules.map(r=>r.id),all.schedules.slice().reverse().slice(0,5).map(r=>r.id));
  const descendingNext=await a.client.rpc('aa','state',{scheduleLimit:5,newestFirst:true,scheduleCursor:descending.nextScheduleCursor,includeHistory:false});
  assert.deepEqual(descendingNext.schedules.map(r=>r.id),all.schedules.slice().reverse().slice(5,10).map(r=>r.id));
  await a.client.rpc('aa','remove',{id:first.schedules[0].id,revision:1});
  const second=await a.client.rpc('aa','state',{scheduleLimit:5,scheduleCursor:first.nextScheduleCursor,includeHistory:false});
  const third=await a.client.rpc('aa','state',{scheduleLimit:5,scheduleCursor:second.nextScheduleCursor,includeHistory:false});
  assert.deepEqual([...second.schedules,...third.schedules].map(r=>r.id),all.schedules.slice(5).map(r=>r.id));
  const overview=await a.client.rpc('aa','overview',{summaryOnly:true});assert.equal(overview.summary.total,11);assert.deepEqual(overview.schedules,[]);
  assert.equal((await a.client.rpc('aa','history',{offset:0})).account.id,'aa');
  await assert.rejects(a.client.rpc('aa','state',{scheduleLimit:5,scheduleCursor:{created:0,id:'bad'}}),/Invalid schedule ID/);
});
test('owner-only terminal invitation links a second account without a second Desktop and survives restart',{skip:process.getuid?.()===0},async t=>{
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const run=promisify(execFile),f=await fixture(t),a=await f.make('aa'),b=await f.make('bb');
  assert.deepEqual((await a.client.accounts()).map(x=>x.id),['aa']);
  const safeEnv=home=>({...process.env,HOME:home});
  await assert.rejects(run(process.execPath,['scheduler/native-invite.mjs','bb'],{env:safeEnv(a.home)}),e=>!e.stdout&&e.stderr.includes('Cannot create an invitation'));
  const {stdout,stderr}=await run(process.execPath,['scheduler/native-invite.mjs','bb'],{env:safeEnv(b.home)});
  assert.equal(stderr,'');assert.equal(stdout.trim().split('\n').length,1);const code=stdout.trim();
  assert.equal(parseInvitation(code).account,'bb');
  await a.client.connect(code);
  const restarted=new NativeClient({home:a.home,accountId:'aa'});
  assert.deepEqual((await restarted.accounts()).map(x=>x.id).sort(),['aa','bb']);
  assert.equal((await restarted.rpc('bb','sessions')).projects[0].sessions.length,4);
  assert.equal((await b.client.ownerAction('links',{})).links.length,1);
});
