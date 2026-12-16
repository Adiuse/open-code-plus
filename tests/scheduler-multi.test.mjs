import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {OpenCode} from '@opencode/client';
import {Store} from '../scheduler/store.mjs';
import {Engine} from '../scheduler/engine.mjs';
import {Adapter,messageId} from '../scheduler/adapter.mjs';
import {normalizeSelection,catalogOf,targetFor,ConfigurationError} from '../scheduler/selection.mjs';
import {validateSpec} from '../scheduler/time.mjs';
const now=Date.UTC(2026,11,16,3), model=(id='base',variant)=>({providerID:'sub2api-plus',id,...(variant?{variant}:{})});
const selection={agent:'plan',model:model('advanced','high'),policy:'apply'};
const spec={projectId:'project-a',sessionId:'ses_example',message:'continue exactly',date:'2026-12-16',time:'03:00',timezone:'UTC',repeat:'once',intervalMinutes:null,missedPolicy:'catchup',graceMinutes:15,selection};
const agents=[{id:'build',name:'Build',hidden:false,mode:'primary'},{id:'plan',name:'Plan',hidden:false,mode:'primary'}];
const models=[{...model(),name:'Base',enabled:true,type:'chat',variants:[{id:'low'}]},{...model('advanced'),name:'Advanced',enabled:true,type:'chat',variants:[{id:'high'},{id:'low'}]}];
async function useStore(fn){const s=new Store(':memory:','account-a');try{await fn(s);}finally{s.close();}}

// Adapter uses its actual guard/catalog/switch implementation with deterministic fake server state.
function fake(){
  let current={id:'ses_example',agent:'build',model:model(),time:{updated:now,busy:now-50,idle:now-10},location:{directory:'/workspace/project'}},latest='old-message',busy=false,inbox=[],calls=[],onAgent=null,onModel=null,promptCount=0;
  const adapter=Object.create(Adapter.prototype);
  adapter.verify=async(p,id)=>{assert.equal(p,'project-a');assert.equal(id,current.id);return structuredClone(current);};
  adapter.opts=()=>({});adapter.selectionQuietMs=0;
  adapter.client={agent:{list:async()=>({data:agents})},model:{list:async()=>({data:models})},
    message:{list:async()=>({data:[{id:latest}],cursor:{}})},
    session:{active:async()=>busy?{[current.id]:{type:'running'}}:{},inbox:{list:async()=>inbox},
      switchAgent:async input=>{calls.push(['agent',input]);current.agent=input.agent;current.time.updated++;await onAgent?.();},
      switchModel:async input=>{calls.push(['model',input]);current.model=structuredClone(input.model);current.time.updated++;await onModel?.();},
      prompt:async input=>{promptCount++;calls.push(['prompt',input]);return {id:input.id,sessionID:input.sessionID,type:'user',payload:{text:input.text}};}
    }};
  return {adapter,calls,get current(){return current;},get promptCount(){return promptCount;},setBusy(v){busy=v;},setInbox(v){inbox=v;},newMessage(){latest='other-message';current.time.updated++;},onAgent(fn){onAgent=fn;},onModel(fn){onModel=fn;}};
}
test('selection schema is strict and legacy schedules follow current settings',()=>{
  assert.equal(normalizeSelection(null),null);assert.deepEqual(normalizeSelection(selection),selection);
  assert.throws(()=>normalizeSelection({...selection,accountId:'other'}),/Invalid/);
  assert.throws(()=>normalizeSelection({...selection,model:{...selection.model,headers:{authorization:'secret'}}}),/Invalid/);
  assert.throws(()=>normalizeSelection({...selection,policy:'force'}),/Invalid/);
  assert.deepEqual(validateSpec(spec,now-1).spec.selection,selection);
  assert.equal(validateSpec({...spec,selection:null},now-1).spec.selection,undefined);
});
test('catalog filters disabled/hidden/foreign choices and never exposes provider headers',()=>{
  const catalog=catalogOf([...agents,{id:'hidden',hidden:true,mode:'primary'},{id:'sub',hidden:false,mode:'subagent'}],
    [...models,{...model('secret'),enabled:true,providerID:'foreign',headers:{secret:'x'}},{...model('disabled'),enabled:false}], 'sub2api-plus');
  assert.deepEqual(catalog.agents.map(a=>a.id),['build','plan']);assert.deepEqual(catalog.models.map(m=>m.id),['base','advanced']);
  assert.ok(!JSON.stringify(catalog).includes('secret'));assert.throws(()=>targetFor({...selection,model:{id:'advanced',providerID:'foreign'}},{agent:'build',model:model()},catalog),e=>e.reason==='provider_change_forbidden');
  assert.throws(()=>targetFor({...selection,model:model('advanced','unsupported')},{agent:'build',model:model()},catalog),e=>e.reason==='model_or_variant_unavailable');
  const foreignAgent={...catalog,agents:[{id:'plan',model:{id:'x',providerID:'foreign'}}]};
  assert.throws(()=>targetFor(selection,{agent:'build',model:model()},foreignAgent),e=>e.reason==='agent_provider_change_forbidden');
});
test('apply sets Agent/model/variant on same session before one prompt and records resolved target',async()=>useStore(async s=>{
  const f=fake();s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();
  assert.deepEqual(f.calls.map(x=>x[0]),['agent','model','prompt']);
  assert.deepEqual(f.calls[1][1].model,selection.model);assert.equal(f.calls[2][1].sessionID,spec.sessionId);assert.equal(f.calls[2][1].delivery,'queue');assert.equal(f.calls[2][1].agent,undefined);
  const h=s.history()[0];assert.equal(h.status,'delivered');assert.equal(h.attempts,1);assert.deepEqual(h.selection,selection);assert.deepEqual(h.resolved_selection,{agent:'plan',model:selection.model});assert.deepEqual(h.configuration_events.map(e=>e.phase),['configuration_started','agent_requested','agent_verified','model_requested','model_verified','final_verified','configuration_confirmed']);
}));
test('same-provider default model from agent metadata is allowed only as a known transition',async()=>useStore(async s=>{
  const f=fake();f.adapter.client.agent.list=async()=>({data:[agents[0],{...agents[1],model:model('advanced','low')}]});
  f.onAgent(()=>{f.current.model=model('advanced','low');});s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();
  assert.equal(f.promptCount,1);assert.deepEqual(f.current.model,selection.model);
}));
test('unexpected agent-induced model change stops configuration, no automatic restore',async()=>useStore(async s=>{
  const f=fake();f.onAgent(()=>{f.current.model=model('unexpected');});s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();
  assert.equal(s.history()[0].status,'blocked_configuration');assert.deepEqual(f.calls.map(x=>x[0]),['agent']);assert.equal(f.current.model.id,'unexpected');
}));
test('match-only refuses differing config, no switch or prompt; matching settings are not mutated',async()=>useStore(async s=>{
  const f=fake();s.create({...spec,selection:{...selection,policy:'match'}},now,now-1);const engine=new Engine(s,f.adapter,{clock:()=>now});await engine.tick();
  assert.equal(s.history()[0].status,'blocked_configuration');assert.equal(f.calls.length,0);
  f.current.agent='plan';f.current.model=selection.model;s.resolve(s.history()[0].id,'retry',now);await engine.tick();
  assert.deepEqual(f.calls.map(x=>x[0]),['prompt'],JSON.stringify(s.history()));
}));
test('initial busy or queued inbox prevents all setting changes',async()=>useStore(async s=>{
  const f=fake();let time=now;f.setBusy(true);s.create(spec,now,now-1);const engine=new Engine(s,f.adapter,{clock:()=>time});await engine.tick();
  assert.equal(s.history()[0].status,'queued_busy');assert.equal(f.calls.length,0);
  time+=30000;f.setBusy(false);f.setInbox([{id:'user-queued'}]);await engine.tick();assert.equal(f.calls.length,0);
  time+=30000;f.setInbox([]);await engine.tick();assert.equal(f.promptCount,1);
}));
test('external user activity during agent switch blocks further model change and submission',async()=>useStore(async s=>{
  const f=fake();f.onAgent(()=>f.newMessage());s.create(spec,now,now-1);const engine=new Engine(s,f.adapter,{clock:()=>now});await engine.tick();
  assert.deepEqual(f.calls.map(x=>x[0]),['agent']);assert.equal(s.history()[0].status,'blocked_configuration');assert.equal(s.history()[0].attempts,0);await engine.tick();assert.equal(f.calls.length,1);
}));
test('pause during switch prevents prompt, no automatic retry after resume',async()=>useStore(async s=>{
  const f=fake();const a=s.create(spec,now,now-1);f.onAgent(()=>s.setEnabled(a.id,1,false,now));const engine=new Engine(s,f.adapter,{clock:()=>now});await engine.tick();
  assert.equal(s.history()[0].status,'blocked_configuration');assert.equal(f.promptCount,0);s.setEnabled(a.id,2,true,now);await engine.tick();assert.equal(f.promptCount,0);
}));
test('delete during switch preserves review evidence and holds subsequent schedules until abandon',async()=>useStore(async s=>{
  const f=fake();const a=s.create(spec,now,now-1);f.onAgent(()=>s.remove(a.id,1,now));const engine=new Engine(s,f.adapter,{clock:()=>now});await engine.tick();
  const prior=s.history()[0];assert.equal(prior.status,'blocked_configuration');assert.equal(f.promptCount,0);
  s.create({...spec,selection:null},now,now-1);s.materialize(now);assert.equal(s.candidates(now).length,0);
  s.resolve(prior.id,'abandon',now);assert.equal(s.candidates(now).length,1);
}));
test('configuration crash is manual review, not delivery_unknown or automatic retry',async()=>useStore(async s=>{
  s.create(spec,now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now);
  assert.ok(s.beginConfiguration(o.id,o.claim_revision,{agent:'plan',model:selection.model},now));s.recover(now+100);
  assert.equal(s.history()[0].status,'blocked_configuration');assert.equal(s.history()[0].attempts,0);assert.equal(s.candidates(now+100).length,0);
}));
test('pending explicit delivery blocks later setting changes on same Session, but not different sessions',async()=>useStore(async s=>{
  s.create(spec,now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now);
  const sending=s.promote(o.id,o.claim_revision,'sub2api-plus',now,{agent:'plan',model:selection.model});s.finish(o.id,'delivered',now,{remoteId:sending.request_id});
  s.create({...spec,message:'next'},now,now-1);s.create({...spec,sessionId:'ses_other'},now,now-1);s.materialize(now);
  assert.deepEqual(s.candidates(now).map(x=>x.session),['ses_other']);
  s.noteExecution(o.id,{status:'configuration_mismatch',observed:{agent:'build',model:model()},mismatch:true},now);
  assert.deepEqual(s.candidates(now).map(x=>x.session),['ses_other']);
  s.resolve(o.id,'ack_configuration',now);assert.ok(s.candidates(now).some(x=>x.session===spec.sessionId));
  assert.equal(s.getOccurrence(o.id).status,'delivered');assert.equal(s.getOccurrence(o.id).configuration_mismatch,1);assert.equal(s.getOccurrence(o.id).configuration_review_required,0);
}));
test('execution observation reports mismatched actual agent/variant, does not claim success or lose rate limit',async()=>{
  const o={id:'b'.repeat(64),session:'ses_x',project:'project-a',body:'text',request_id:'msg_stable',resolved_selection:JSON.stringify({agent:'plan',model:selection.model}),updated:now};
  let error;
  const adapter={verify:async()=>{},opts:()=>({}),client:{message:{list:async()=>({data:[{type:'idle',outcome:error?'failed':'succeeded',error},{type:'assistant',agent:'build',model:model('advanced','low')},{type:'user',id:'msg_stable',text:'text'}],cursor:{}})}}};
  const r=await Adapter.prototype.execution.call(adapter,o,now);assert.equal(r.status,'configuration_mismatch');assert.equal(r.mismatch,true);assert.equal(r.observed.agent,'build');
  error={type:'RateLimitError',status:429,retryAfterMs:60000};const limited=await Adapter.prototype.execution.call(adapter,o,now);assert.equal(limited.status,'blocked_usage_limit');assert.equal(limited.mismatch,true);
});
test('v2 database migrates in place to v3 without changing existing occurrence ID or request ID',()=>{
  const d=mkdtempSync(join(tmpdir(),'scheduler-v2-')),file=join(d,'state.sqlite');let s;
  try{s=new Store(file,'account-a');s.create({...spec,selection:null},now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now),sent=s.promote(o.id,o.claim_revision,'sub2api-plus',now);
    s.db.exec("ALTER TABLE occurrences DROP COLUMN selection; ALTER TABLE occurrences DROP COLUMN resolved_selection; ALTER TABLE occurrences DROP COLUMN observed_selection; ALTER TABLE occurrences DROP COLUMN configuration_mismatch; ALTER TABLE occurrences DROP COLUMN configuration_review_required; ALTER TABLE occurrences DROP COLUMN configuration_reviewed_at; DROP TABLE configuration_events; UPDATE meta SET value='2' WHERE key='schemaVersion';");s.close();
    s=new Store(file,'account-a');s.recover(now+1);assert.equal(s.getOccurrence(o.id).request_id,sent.request_id);assert.equal(s.getOccurrence(o.id).status,'delivery_unknown');assert.equal(s.getOccurrence(o.id).selection,null);
  }finally{s?.close();rmSync(d,{recursive:true,force:true});}
});
test('installed SDK serializes real switchAgent and switchModel endpoints including variant',async()=>{
  const requests=[];const client=OpenCode.make({baseUrl:'http://127.0.0.1:49374',fetch:async(input,init)=>{const req=new Request(input,init);requests.push({path:new URL(req.url).pathname,method:req.method,body:await req.json()});return new Response(null,{status:204});}});
  await client.session.switchAgent({sessionID:'ses_x',agent:'plan'});
  await client.session.switchModel({sessionID:'ses_x',model:selection.model});
  assert.equal(requests.length,2);assert.ok(requests.every(r=>r.path.includes('/api/session/ses_x/')));
  assert.equal(requests[0].body.agent,'plan');assert.deepEqual(requests[1].body.model,selection.model);
});
test('unverified explicit execution holds subsequent Session schedules pending explicit review',async()=>useStore(async s=>{
  s.create(spec,now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now),sending=s.promote(o.id,o.claim_revision,'sub2api-plus',now,{agent:'plan',model:selection.model});
  s.finish(o.id,'delivered',now,{remoteId:sending.request_id});s.noteExecution(o.id,{status:'unknown',reason:'history_page_budget_exhausted'},now);
  s.create({...spec,message:'next'},now,now-1);s.materialize(now);assert.equal(s.candidates(now).length,0);assert.equal(s.getOccurrence(o.id).configuration_mismatch,0);
  assert.equal(s.getOccurrence(o.id).configuration_review_required,1);s.resolve(o.id,'ack_configuration',now);assert.equal(s.candidates(now).length,1);assert.equal(s.getOccurrence(o.id).execution_status,'unknown');
}));
test('catalog change and activity between selection snapshots block all mutations',async()=>useStore(async s=>{
  const f=fake();const original=f.adapter.catalog.bind(f.adapter);f.adapter.catalog=async(...args)=>{const c=await original(...args);f.newMessage();return c;};
  s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();assert.equal(f.calls.length,0);assert.equal(s.history()[0].status,'blocked_configuration');
}));
test('a removed model or variant is revalidated at dispatch and not substituted',async()=>useStore(async s=>{
  const f=fake();f.adapter.client.model.list=async()=>({data:[models[0]]});
  s.create(spec,now,now-1);await new Engine(s,f.adapter,{clock:()=>now}).tick();
  assert.equal(s.history()[0].reason,'model_or_variant_unavailable');assert.equal(f.calls.length,0);
}));
test('execution observation unavailable beyond deadline is review-required rather than permanently pending',async()=>useStore(async s=>{
  s.create(spec,now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now),sending=s.promote(o.id,o.claim_revision,'sub2api-plus',now,{agent:'plan',model:selection.model});s.finish(o.id,'delivered',now,{remoteId:sending.request_id});
  const engine=new Engine(s,{execution:async()=>{throw new Error('offline');}},{clock:()=>now+60000,executionDeadlineMs:1000});await engine.inspect();
  assert.equal(s.getOccurrence(o.id).execution_status,'unknown');assert.equal(s.getOccurrence(o.id).configuration_review_required,1);
}));
test('a later assistant configuration change in the same attributable turn triggers review',async()=>{
  const o={id:'a'.repeat(64),session:'ses_x',project:'project-a',body:'text',request_id:'msg_stable',resolved_selection:JSON.stringify({agent:'plan',model:selection.model}),updated:now};
  const adapter={verify:async()=>{},opts:()=>({}),client:{message:{list:async()=>({data:[{type:'idle',outcome:'succeeded'},{type:'assistant',agent:'build',model:model('advanced','low')},{type:'assistant',agent:'plan',model:selection.model},{type:'user',id:'msg_stable',text:'text'}],cursor:{}})}}};
  const r=await Adapter.prototype.execution.call(adapter,o,now);assert.equal(r.status,'configuration_mismatch');assert.equal(r.observed.agent,'build');
});
test('guarded delivery with terminal failure and no assistant configuration must be reviewed',async()=>useStore(async s=>{
  s.create(spec,now,now-1);s.materialize(now);const o=s.claim(s.history()[0].id,now),sent=s.promote(o.id,o.claim_revision,'sub2api-plus',now,{agent:'plan',model:selection.model});
  s.finish(o.id,'delivered',now,{remoteId:sent.request_id});s.noteExecution(o.id,{status:'failed',reason:'failed'},now);
  assert.equal(s.getOccurrence(o.id).configuration_review_required,1);
}));
