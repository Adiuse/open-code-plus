import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,chmod,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {GatewayDiscovery,normalizeGatewayConfig,readGatewayConfig,manifestOf,restrictCatalog} from '../scheduler/gateway.mjs';
import {catalogOf,targetFor,normalizeSelection,ConfigurationError} from '../scheduler/selection.mjs';
import {Adapter} from '../scheduler/adapter.mjs';
import {Engine} from '../scheduler/engine.mjs';
import {Store} from '../scheduler/store.mjs';
const now=Date.UTC(2026,11,16,3),account='account-a',providerID='sub2api-plus',key='test-key-account-a-123456',baseUrl='https://gateway.example/v1';
const config={schemaVersion:1,accountId:account,providerID,baseUrl,apiKey:key};
const provider={id:providerID,activation:'enabled',settings:{baseURL:baseUrl,apiKey:key}};
const ref=(id='local-model',variant)=>({providerID,id,...(variant?{variant}:{})});
const agents=[{id:'build',name:'Build',hidden:false,mode:'primary'},{id:'plan',name:'Plan',hidden:false,mode:'primary'}];
const raw={...ref(),modelID:'gateway-alias',name:'Model',type:'chat',enabled:true,settings:{reasoningEffort:'medium'},variants:[{id:'high',settings:{reasoningEffort:'high'}},{id:'extreme',body:{reasoning_effort:'max'}},{id:'not-reasoning',settings:{temperature:0}},{id:'low',settings:{reasoningEffort:'low'}}]};
const model=(levels=['medium','high'])=>({slug:'gateway-alias',visibility:'list',supported_in_api:true,default_reasoning_level:'medium',supported_reasoning_levels:levels.map(effort=>({effort}))});
const response=(models=[model()])=>Response.json({models});
const local=()=>catalogOf(agents,[raw],providerID);
const sel={agent:'plan',model:ref('local-model','high'),policy:'apply'};
const pinned={...sel,gatewayEffort:'high'};
const spec={projectId:'project-a',sessionId:'ses_example',message:'continue exactly',date:'2026-12-16',time:'03:00',timezone:'UTC',repeat:'once',missedPolicy:'catchup',graceMinutes:15,selection:pinned};

test('private config pins account and provider, forbids unsafe transport, malformed credentials and symlinks',async()=>{
  assert.equal(normalizeGatewayConfig(config,account).providerID,providerID);
  for(const value of [{...config,accountId:'account-b'},{...config,baseUrl:'http://gateway.example/v1'},{...config,baseUrl:'https://gateway.example/v1?q=secret'},{...config,apiKey:'short'},{...config,unexpected:true}])assert.throws(()=>normalizeGatewayConfig(value,account),ConfigurationError);
  const d=await mkdtemp(join(tmpdir(),'gateway-config-')),file=join(d,'gateway.json');
  try{
    assert.equal(await readGatewayConfig(file,account),null);await assert.rejects(readGatewayConfig(file,account,true),ConfigurationError);
    await writeFile(file,JSON.stringify(config),{mode:0o600});assert.deepEqual(await readGatewayConfig(file,account,true),normalizeGatewayConfig(config,account));
    await chmod(file,0o644);await assert.rejects(readGatewayConfig(file,account),e=>e.reason==='gateway_config_permissions');
    await chmod(file,0o600);const link=join(d,'link');await symlink(file,link);await assert.rejects(readGatewayConfig(link,account),ConfigurationError);
  }finally{await rm(d,{recursive:true,force:true});}
});
test('manifest uses Gateway alias not local ID and only explicit supported variant efforts; provider secret never returned',async()=>{
  const discovery=new GatewayDiscovery(normalizeGatewayConfig(config,account),{fetcher:async(url,init)=>{assert.equal(url,'https://gateway.example/backend-api/codex/models');assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer '+key);assert.equal(init.redirect,'error');return response();}});
  const c=await discovery.catalog(provider,[raw],local());assert.deepEqual(c.models[0].variants,['high']);assert.deepEqual(c.models[0].variantEfforts,[{id:'high',effort:'high'}]);assert.equal(c.models[0].defaultEffort,'medium');assert.ok(!JSON.stringify(c).includes(key));
  assert.deepEqual(targetFor(pinned,{agent:'build',model:ref()},c),{agent:'plan',model:pinned.model});
  assert.throws(()=>targetFor({...sel,model:ref('local-model','low')},{agent:'build',model:ref()},c),ConfigurationError);
  assert.throws(()=>targetFor({...pinned,gatewayEffort:'low'},{agent:'build',model:ref()},c),e=>e.reason==='gateway_reasoning_effort_changed');
  assert.throws(()=>targetFor(pinned,{agent:'build',model:ref()},local()),e=>e.reason==='gateway_reasoning_effort_changed');
});
test('manifest filter removes hidden, unsupported, duplicate, foreign aliases and route-changing overlays',()=>{
  const filter=(items,models)=>restrictCatalog(items,catalogOf(agents,items,providerID),manifestOf({models}),provider);
  assert.equal(filter([raw],[{...model(),visibility:'hide'}]).models.length,0);
  assert.equal(filter([raw],[{...model(),supported_in_api:false}]).models.length,0);
  assert.equal(filter([raw],[{...model(),slug:'local-model'}]).models.length,0);
  assert.equal(filter([{...raw,headers:{Authorization:'foreign'}}],[model()]).models.length,0);
  assert.equal(filter([{...raw,variants:[{id:'high',settings:{reasoningEffort:'high',baseURL:'https://foreign.invalid/v1'}}]}],[model()]).models[0].variants.length,0);
  assert.throws(()=>manifestOf({models:[model(),model()]}),ConfigurationError);
  assert.throws(()=>manifestOf({models:[{...model(),supported_reasoning_levels:null}]}),ConfigurationError);
});
test('unverified defaults are not substituted; conflicting wire-field values are not accepted',()=>{
  const c=restrictCatalog([raw],local(),manifestOf({models:[{...model(['high']),default_reasoning_level:'unknown'}]}),provider);
  assert.equal(c.models[0].defaultAllowed,false);assert.deepEqual(c.models[0].variants,['high']);
  assert.throws(()=>targetFor({...sel,model:ref()},{agent:'build',model:ref()},c),ConfigurationError);
  assert.deepEqual(targetFor(pinned,{agent:'build',model:ref()},c).model,pinned.model);
});
test('provider binding mismatch fails before network, no redirects and no leaked upstream errors',async()=>{
  let calls=0;const g=new GatewayDiscovery(normalizeGatewayConfig(config,account),{fetcher:async()=>{calls++;return new Response('secret '+key,{status:503});}});
  for(const p of [{...provider,id:'other'},{...provider,settings:{...provider.settings,baseURL:'https://evil.example/v1'}},{...provider,settings:{...provider.settings,apiKey:'other-key'}},{...provider,headers:{'X-Account-ID':'other'}},{...provider,experimental:{identity:'different'}}])await assert.rejects(g.catalog(p,[raw],local()),ConfigurationError);
  await assert.rejects(g.catalog({...provider,settings:{baseURL:baseUrl}},[raw],local()),e=>e.reason==='gateway_provider_credential_unverified');
  assert.equal(calls,0);await assert.rejects(g.catalog(provider,[raw],local()),e=>e.reason==='gateway_manifest_unavailable'&&!e.message.includes(key));assert.equal(calls,1);
});
test('real local HTTP manifest request uses account-key and never follows cross-origin redirect',async()=>{
  let count=0,targetCount=0;const target=createServer((q,r)=>{targetCount++;r.end('{}');});
  await new Promise(ok=>target.listen(0,'127.0.0.1',ok));
  const server=createServer((req,res)=>{count++;assert.equal(req.method,'GET');assert.equal(req.url,'/backend-api/codex/models');assert.equal(req.headers.authorization,'Bearer '+key);if(count===1){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({models:[model()]}));}else{res.writeHead(302,{Location:'http://127.0.0.1:'+target.address().port+'/capture'});res.end();}});
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  try{
    const url='http://127.0.0.1:'+server.address().port+'/v1',g=new GatewayDiscovery(normalizeGatewayConfig({...config,baseUrl:url},account));const p={...provider,settings:{...provider.settings,baseURL:url}};
    assert.equal((await g.catalog(p,[raw],local())).models.length,1);await assert.rejects(g.catalog(p,[raw],local()),ConfigurationError);assert.equal(targetCount,0);
  }finally{await Promise.all([new Promise(ok=>server.close(ok)),new Promise(ok=>target.close(ok))]);}
});
function fake(){
  let current={id:'ses_example',agent:'build',model:ref(),time:{updated:now,busy:now-50,idle:now-10},location:{directory:'/workspace/project'}},levels=['medium','high'],variantEffort='high',calls=[],reads=0,afterSwitch=null;
  const adapter=Object.create(Adapter.prototype);adapter.opts=()=>({});adapter.selectionQuietMs=0;
  adapter.gateway=new GatewayDiscovery(normalizeGatewayConfig(config,account),{fetcher:async()=>{reads++;return response([model(levels)]);}});
  adapter.verify=async()=>structuredClone(current);
  adapter.client={provider:{get:async()=>({data:provider})},agent:{list:async()=>({data:agents})},model:{list:async()=>({data:[{...raw,variants:[{id:'high',settings:{reasoningEffort:variantEffort}}]}]})},message:{list:async()=>({data:[{id:'previous'}]})},session:{active:async()=>({}),inbox:{list:async()=>[]},switchAgent:async input=>{calls.push('agent');current.agent=input.agent;current.time.updated++;},switchModel:async input=>{calls.push('model');current.model=structuredClone(input.model);current.time.updated++;afterSwitch?.();},prompt:async input=>{calls.push('prompt');return {id:input.id,sessionID:input.sessionID,type:'user',payload:{text:input.text}};}}};
  return {adapter,calls,get reads(){return reads;},get current(){return current;},levels:x=>{levels=x;},effort:x=>{variantEffort=x;},afterSwitch:fn=>{afterSwitch=fn;}};
}
async function withStore(fn){const s=new Store(':memory:',account);try{await fn(s);}finally{s.close();}}
test('save pins effective effort from Gateway and configured OpenCode model; execution rechecks twice',async()=>withStore(async s=>{
  const f=fake();assert.deepEqual(await f.adapter.validateSelection(spec.projectId,spec.sessionId,sel),pinned);
  s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.deepEqual(f.calls,['agent','model','prompt']);assert.equal(f.reads,3);assert.equal(s.history()[0].status,'delivered');assert.deepEqual(s.history()[0].configuration_events.find(e=>e.phase==='gateway_verified').detail,{model:pinned.model,effort:'high',source:'group_manifest'});
}));
test('removed Gateway effort before dispatch blocks before switches; old unpinned explicit choice requires resave',async()=>withStore(async s=>{
  const f=fake();f.levels(['medium']);s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.equal(f.calls.length,0);assert.equal(s.history()[0].status,'blocked_configuration');
  s.resolve(s.history()[0].id,'abandon',now);f.levels(['high','medium']);s.create({...spec,selection:sel,message:'legacy'},now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.equal(s.history().find(x=>x.reason==='gateway_reasoning_selection_requires_resave').status,'blocked_configuration');
}));
test('renamed effort behind same Variant ID is not equivalent to saved choice',async()=>withStore(async s=>{
  const f=fake();f.effort('low');f.levels(['medium','low']);s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.equal(f.calls.length,0);assert.equal(s.history()[0].reason,'gateway_reasoning_effort_changed');
}));
test('Gateway changes after switches stop prompt and preserve configuration evidence',async()=>withStore(async s=>{
  const f=fake();f.afterSwitch(()=>f.levels(['medium']));s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.deepEqual(f.calls,['agent','model']);assert.equal(s.history()[0].status,'blocked_configuration');assert.equal(s.history()[0].attempts,0);
}));
test('strict mode guards inherited configuration, fails closed if Provider changes, serializes pending strict deliveries',async()=>withStore(async s=>{
  const f=fake();s.create({...spec,selection:null},now,now-1);const engine=new Engine(s,f.adapter,{clock:()=>now});await engine.tick();assert.deepEqual(f.calls,['prompt']);const prior=s.history()[0];assert.ok(prior.resolved_selection);s.create({...spec,selection:null,message:'second'},now,now-1);s.materialize(now);assert.equal(s.candidates(now).length,0);
  s.noteExecution(prior.id,{status:'succeeded',observed:{agent:'build',model:ref()}},now);f.current.model={...ref(),providerID:'foreign'};await engine.tick();assert.equal(f.calls.length,1);assert.equal(s.history().find(x=>x.id!==prior.id).status,'blocked_configuration');
}));
test('new strict account service waits for an older legacy pending delivery, including claim path',async()=>withStore(async s=>{
  s.create({...spec,selection:null},now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now),sent=s.promote(o.id,o.claim_revision,providerID,now);s.finish(o.id,'delivered',now,{remoteId:sent.request_id});
  s.create({...spec,selection:null,message:'second'},now,now-1);s.materialize(now);assert.equal(s.candidates(now,30,true).length,0);const other=s.history().find(x=>x.id!==o.id);assert.equal(s.claim(other.id,now,true),null);
}));
test('selection pin cannot be supplied without explicit variant',()=>{assert.throws(()=>normalizeSelection({...sel,model:ref(),gatewayEffort:'high'}),/Invalid/);assert.deepEqual(normalizeSelection(pinned),pinned);});
