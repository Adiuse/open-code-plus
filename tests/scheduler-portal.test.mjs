import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {request as httpRequest} from 'node:http';
import {Store} from '../scheduler/store.mjs';
import {createHttp} from '../scheduler/http.mjs';
import {createPortalHttp} from '../scheduler/portal.mjs';
import {PortalRegistry} from '../scheduler/public/portal-client.mjs';
import {readSettings} from '../scheduler/settings.mjs';
const now=Date.UTC(2026,11,16,3),portalPort=49400,origin=`http://127.0.0.1:${portalPort}`;
const selection={agent:'plan',model:{providerID:'sub2api-plus',id:'advanced',variant:'high'},policy:'match'};
const spec={projectId:'project-a',sessionId:'ses_example',message:'test',date:'2026-12-16',time:'03:00',timezone:'UTC',repeat:'once',missedPolicy:'catchup',graceMinutes:15,selection};
async function freePort(){const probe=createServer();await new Promise((ok,fail)=>{probe.once('error',fail);probe.listen(0,'127.0.0.1',ok);});const port=probe.address().port;await new Promise(r=>probe.close(r));return port===portalPort?freePort():port;}
async function account(id,token,allowed=portalPort){
  const port=await freePort(),store=new Store(':memory:',id);let clock=now;const validated=[];
  const adapter={list:async()=>[{id:'project-a',name:id,sessions:[{id:'ses_example',title:'same session name'}]}],verify:async(p,s)=>{if(p!=='project-a'||s!=='ses_example')throw new Error('Destination is invalid');},
    validateSelection:async(p,s,v)=>{validated.push({p,s,v});if(v.model&&v.model.providerID!=='sub2api-plus')throw new Error('Invalid model');},
    catalog:async()=>({current:{agent:'build',model:{providerID:'sub2api-plus',id:'base'}},agents:[{id:'plan',name:'Plan'}],models:[{providerID:'sub2api-plus',id:'advanced',name:'Advanced',variants:['high']}]})};
  const server=createHttp({store,adapter,account:{id,name:id},token,port,portalPort:allowed,clock:()=>clock});
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
  return {id,port,adapter,base:`http://127.0.0.1:${port}`,token,store,validated,setClock:v=>{clock=v;},close:async()=>{await new Promise(r=>server.close(r));store.close();}};
}
async function request(a,path,{method='GET',originValue=origin,access,data,headers={}}={}){
  return fetch(a.base+path,{method,headers:{...(originValue?{Origin:originValue}:{}),...(access?{Authorization:'Bearer '+access}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...headers},body:data===undefined?undefined:JSON.stringify(data),redirect:'error'});
}
async function pair(a){
  const login=await request(a,'/api/login',{method:'POST',originValue:a.base,data:{token:a.token}});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const r=await request(a,'/api/portal/pair',{method:'POST',originValue:a.base,data:{},headers:{cookie}});assert.equal(r.status,200);const data=await r.json();return {code:data.code,cookie};
}
test('three independent account services, same project and session IDs, portal CRUD routes exclusively to selected account',async()=>{
  const accounts=await Promise.all([account('account-a','a'.repeat(64)),account('account-b','b'.repeat(64)),account('account-c','c'.repeat(64))]);const seen=[];
  const portal=new PortalRegistry(async(url,init)=>{seen.push({url,credentials:init.credentials,hasAuthorization:!!init.headers.Authorization});return fetch(url,{...init,headers:{...init.headers,Origin:origin}});});
  try{
    for(const a of accounts)await portal.connect(a.id,a.port,(await pair(a)).code);
    assert.equal(portal.list().filter(a=>a.connected).length,3);assert.ok(portal.list().every(a=>!Object.hasOwn(a,'access')));
    for(const a of accounts){
      const chosen=await portal.request(a.id,'/api/options?project=project-a&session=ses_example');assert.equal(chosen.models[0].variants[0],'high');
      const s=await portal.request(a.id,'/api/schedules','POST',{...spec,message:a.id});assert.equal(s.accountId,a.id);
      assert.equal(a.store.list()[0].spec.message,a.id);assert.deepEqual(a.validated[0].v,selection);const overview=await portal.request(a.id,'/api/overview');assert.equal(overview.schedules[0].accountId,a.id);assert.equal(overview.schedules[0].sessionId,'ses_example');assert.ok(!Object.hasOwn(overview.schedules[0],'message'));assert.ok(!Object.hasOwn(overview.schedules[0],'spec'));
    }
    const b=accounts[1],row=b.store.list()[0];
    await portal.request(b.id,'/api/schedules/'+row.id,'PUT',{revision:row.revision,enabled:false});
    assert.equal(b.store.list()[0].enabled,false);assert.equal(accounts[0].store.list()[0].enabled,true);assert.equal(accounts[2].store.list()[0].enabled,true);
    await assert.rejects(portal.request(accounts[0].id,'/api/schedules/'+row.id,'DELETE',{revision:row.revision}),/not found/i);
    assert.ok(seen.every(r=>r.credentials==='omit'));assert.equal(seen.filter(r=>r.url.endsWith('/api/portal/identity')).length,3);
    await portal.logout(b.id);await assert.rejects(portal.request(b.id,'/api/state'),/requires login/i);assert.equal((await portal.request(accounts[2].id,'/api/state')).schedules.length,1);
  }finally{await Promise.all(accounts.map(a=>a.close()));}
});
test('portal enrollment checks account identity before sending token and rejects duplicated ports',async()=>{
  const a=await account('account-a','a'.repeat(64)),b=await account('account-b','b'.repeat(64));const paths=[];
  const portal=new PortalRegistry(async(url,init)=>{paths.push(new URL(url).pathname);return fetch(url,{...init,headers:{...init.headers,Origin:origin}});});
  try{
    await assert.rejects(portal.connect('account-b',a.port,b.token),/identity mismatch/i);
    assert.deepEqual(paths,['/api/portal/identity']);await portal.connect(a.id,a.port,(await pair(a)).code);
    await assert.rejects(portal.connect(b.id,a.port,b.token),/already registered/);
    await assert.rejects(portal.connect(a.id,b.port,a.token),/already registered/);
    await assert.rejects(portal.request(a.id,'//evil.example/api/state'),/Invalid account API path/);
  }finally{await Promise.all([a.close(),b.close()]);}
});
test('portal origin opt-in, CORS preflight, cross-account grants, revocation and expiry fail closed',async()=>{
  const a=await account('account-a','a'.repeat(64)),b=await account('account-b','b'.repeat(64)),disabled=await account('account-off','c'.repeat(64),0);
  try{
    const options=await request(a,'/api/state',{method:'OPTIONS',headers:{'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}});
    assert.equal(options.status,204);assert.equal(options.headers.get('access-control-allow-origin'),origin);assert.equal(options.headers.get('access-control-allow-credentials'),null);
    assert.equal((await request(a,'/api/state',{method:'OPTIONS',originValue:'http://evil.example',headers:{'Access-Control-Request-Method':'GET'}})).status,403);
    assert.equal((await request(disabled,'/api/portal/identity')).status,403);
    assert.equal((await request(a,'/api/portal/login',{method:'POST',data:{accountId:'account-b',token:a.token}})).status,401);
    assert.equal((await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:a.token}})).status,401);
    const pairing=await pair(a);
    const login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:pairing.code}});
    assert.equal(login.status,200);assert.equal(login.headers.get('set-cookie'),null);const {access}=await login.json();assert.notEqual(access,a.token);assert.equal((await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:pairing.code}})).status,401);
    assert.equal((await request(a,'/api/state',{access})).status,200);
    assert.equal((await request(b,'/api/state',{access})).status,401);
    assert.equal((await request(a,'/api/state',{access,originValue:null})).status,401);
    assert.equal((await request(a,'/api/state',{access,originValue:'http://localhost:49400'})).status,403);
    const local=await request(a,'/api/login',{method:'POST',originValue:a.base,data:{token:a.token}});assert.equal(local.status,200);
    assert.equal((await request(a,'/api/state',{headers:{cookie:local.headers.get('set-cookie').split(';')[0]}})).status,401);
    assert.equal((await request(a,'/api/logout',{method:'POST',access,data:{}})).status,200);
    assert.equal((await request(a,'/api/state',{access})).status,401);
    const login2=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:(await pair(a)).code}}),second=(await login2.json()).access;
    a.setClock(now+8*3600000);assert.equal((await request(a,'/api/state',{access:second})).status,401);
  }finally{await Promise.all([a.close(),b.close(),disabled.close()]);}
});
test('API verifies requested configuration before persisting and refuses account spoofing',async()=>{
  const a=await account('account-a','a'.repeat(64));
  try{
    const login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:(await pair(a)).code}}),{access}=await login.json();
    let r=await request(a,'/api/schedules',{method:'POST',access,data:{...spec,selection:{...selection,model:{providerID:'foreign',id:'advanced'}}}});
    assert.equal(r.status,400);assert.equal(a.store.list().length,0);
    r=await request(a,'/api/schedules',{method:'POST',access,data:{...spec,accountId:'account-b'}});assert.equal(r.status,400);assert.equal(a.store.list().length,0);
    r=await request(a,'/api/schedules',{method:'POST',access,data:spec});assert.equal(r.status,201);const s=await r.json();assert.deepEqual(s.spec.selection,selection);
    r=await request(a,'/api/schedules/'+s.id,{method:'PUT',access,data:{...spec,revision:1,selection:{...selection,model:{providerID:'foreign',id:'advanced'}}}});assert.equal(r.status,400);assert.deepEqual(a.store.get(s.id).spec.selection,selection);
  }finally{await a.close();}
});
test('static portal serves only assets, contains no proxy API and refuses non-loopback host',async()=>{
  const port=await freePort(),server=createPortalHttp(port);
  await new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',ok);});
  try{
    const base=`http://127.0.0.1:${port}`,r=await fetch(base+'/');assert.equal(r.status,200);
    assert.match(await r.text(),/data-mode="portal"/);assert.match(r.headers.get('content-security-policy'),/connect-src http:\/\/127\.0\.0\.1:\*/);
    assert.equal((await fetch(base+'/api/state')).status,404);assert.equal((await fetch(base+'/portal-client.mjs')).status,200);
    const badHost=await new Promise((ok,fail)=>{const req=httpRequest({hostname:'127.0.0.1',port,path:'/',headers:{Host:'evil.example'}},res=>{res.resume();ok(res.statusCode);});req.once('error',fail);req.end();});assert.equal(badHost,404);
  }finally{await new Promise(r=>server.close(r));}
});
test('portal is disabled by default and rejects colliding, privileged or invalid ports',()=>{
  assert.equal(readSettings({},49374).portalPort,0);
  assert.equal(readSettings({OPENCODE_SCHEDULER_PORTAL_PORT:'49400'},49374).portalPort,49400);
  for(const port of ['49374','49384','80','-1','65536'])assert.throws(()=>readSettings({OPENCODE_SCHEDULER_PORTAL_PORT:port},49374));
});
test('pairing codes expire, are local-only and account owner can revoke all grants without deleting schedules',async()=>{
  const a=await account('account-a','a'.repeat(64));
  try{
    const first=await pair(a);a.setClock(now+5*60000);
    assert.equal((await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:first.code}})).status,401);
    const second=await pair(a),login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:second.code}}),{access}=await login.json();
    assert.equal(login.status,200);assert.equal((await request(a,'/api/portal/pair',{method:'POST',access,data:{}})).status,403);
    assert.equal((await request(a,'/api/portal/revoke',{method:'POST',access,data:{}})).status,403);
    const s=await request(a,'/api/schedules',{method:'POST',access,data:{...spec,time:'03:10'}});assert.equal(s.status,201);
    const unused=await pair(a);const revoke=await request(a,'/api/portal/revoke',{method:'POST',originValue:a.base,data:{},headers:{cookie:second.cookie}});assert.equal(revoke.status,200);
    assert.equal((await request(a,'/api/state',{access})).status,401);assert.equal((await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:unused.code}})).status,401);
    assert.equal(a.store.list().length,1);
  }finally{await a.close();}
});
function barrier(){let entered,release;const started=new Promise(r=>entered=r),wait=new Promise(r=>release=r);return {started,release,block:async()=>{entered();await wait;}};}
test('owner revocation during asynchronous destination verification prevents portal create or edit commit',async()=>{
  const a=await account('account-a','a'.repeat(64));
  try{
    const paired=await pair(a),login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:paired.code}}),{access}=await login.json();
    const progress=barrier();a.adapter.validateSelection=progress.block;
    const pending=request(a,'/api/schedules',{method:'POST',access,data:spec});
    await progress.started;
    assert.equal((await request(a,'/api/portal/revoke',{method:'POST',originValue:a.base,data:{},headers:{cookie:paired.cookie}})).status,200);
    progress.release();assert.equal((await pending).status,401);assert.equal(a.store.list().length,0);
  }finally{await a.close();}
});
test('grant expiry during asynchronous catalog lookup withholds account data',async()=>{
  const a=await account('account-a','a'.repeat(64));
  try{
    const login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:(await pair(a)).code}}),{access}=await login.json();
    const progress=barrier();a.adapter.catalog=async()=>{await progress.block();return {secret:'must-not-return'};};
    const pending=request(a,'/api/options?project=project-a&session=ses_example',{access});
    await progress.started;a.setClock(now+8*3600000);progress.release();
    const r=await pending;assert.equal(r.status,401);assert.ok(!(await r.text()).includes('must-not-return'));
  }finally{await a.close();}
});
test('strict validation saves server-pinned effort and rejects spoofed pin without changing prior schedule',async()=>{
  const a=await account('account-a','a'.repeat(64));
  try{
    const login=await request(a,'/api/portal/login',{method:'POST',data:{accountId:a.id,token:(await pair(a)).code}}),{access}=await login.json();
    a.adapter.gateway={};a.adapter.validateSelection=async(p,s,v)=>{if(v?.gatewayEffort&&v.gatewayEffort!=='high')throw new Error('Invalid gateway effort');return v?{...v,gatewayEffort:'high'}:null;};
    const r=await request(a,'/api/schedules',{method:'POST',access,data:spec});assert.equal(r.status,201);const row=await r.json();assert.equal(row.spec.selection.gatewayEffort,'high');
    const invalid=await request(a,'/api/schedules/'+row.id,{method:'PUT',access,data:{...spec,revision:row.revision,selection:{...selection,gatewayEffort:'low'}}});assert.equal(invalid.status,400);assert.equal(a.store.get(row.id).spec.selection.gatewayEffort,'high');
  }finally{await a.close();}
});
test('concurrent enrollment reserves ID and port before sending any competing pairing code',async()=>{
  const a=await account('account-a','a'.repeat(64)),progress=barrier();let requests=0;
  const portal=new PortalRegistry(async(url,init)=>{requests++;if(new URL(url).pathname==='/api/portal/identity')await progress.block();return fetch(url,{...init,headers:{...init.headers,Origin:origin}});});
  try{
    const one=portal.connect(a.id,a.port,(await pair(a)).code);await progress.started;
    await assert.rejects(portal.connect('account-b',a.port,'f'.repeat(64)),/already in progress/);
    await assert.rejects(portal.connect(a.id,a.port,'f'.repeat(64)),/already in progress/);
    assert.equal(requests,1);progress.release();await one;assert.equal(portal.list().length,1);assert.equal(requests,2);
  }finally{progress.release();await a.close();}
});
test('three accounts, multiple independent Session schedules and distinct Agent/model/variant selections',async()=>{
  const accounts=await Promise.all([account('account-a','a'.repeat(64)),account('account-b','b'.repeat(64)),account('account-c','c'.repeat(64))]);
  const portal=new PortalRegistry((url,init)=>fetch(url,{...init,headers:{...init.headers,Origin:origin}}));
  try{
    for(let i=0;i<accounts.length;i++){
      const a=accounts[i],count=[4,3,5][i]; const sessions=Array.from({length:count},(_,j)=>({id:'ses_'+j,title:'Session '+j}));
      a.adapter.list=async()=>[{id:'project-a',name:a.id,sessions}];
      a.adapter.verify=async(p,s)=>{if(p!=='project-a'||!sessions.some(x=>x.id===s))throw new Error('Destination is invalid');};
      a.adapter.validateSelection=async(p,s,v)=>{if(v.model.id!==a.id+'-model')throw new Error('Invalid model');};
      await portal.connect(a.id,a.port,(await pair(a)).code);
      assert.equal((await portal.request(a.id,'/api/sessions')).projects[0].sessions.length,count);
      for(let j=0;j<sessions.length;j++){
        const chosen={agent:j%2?'build':'plan',model:{providerID:'sub2api-plus',id:a.id+'-model',variant:j%2?'low':'high'},policy:'apply'};
        for(let k=0;k<2;k++)await portal.request(a.id,'/api/schedules','POST',{...spec,sessionId:sessions[j].id,message:a.id+' '+j+' '+k,selection:chosen});
      }
      assert.equal(a.store.list().length,2*count);
      assert.ok(a.store.list().every(s=>s.spec.selection.model.id===a.id+'-model'&&s.spec.message.startsWith(a.id)));
    }
    await assert.rejects(portal.request(accounts[0].id,'/api/schedules','POST',{...spec,sessionId:'ses_4'}),/Destination/);
    assert.deepEqual(accounts.map(a=>a.store.list().length),[8,6,10]);
  }finally{await Promise.all(accounts.map(a=>a.close()));}
});
