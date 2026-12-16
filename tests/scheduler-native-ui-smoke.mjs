// Run separately after building; JSDOM is a test-only package and not shipped with the plugin.
// JSDOM_MODULE=/absolute/path/to/jsdom/lib/api.js node --conditions=browser tests/scheduler-native-ui-smoke.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {runInThisContext} from 'node:vm';
const rootRequire=createRequire(import.meta.url);
const {JSDOM}=rootRequire(process.env.JSDOM_MODULE??'jsdom');
const dom=new JSDOM('<!doctype html><div id="mount"></div>',{url:'https://desktop.test'});
globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.Node=dom.window.Node;globalThis.HTMLElement=dom.window.HTMLElement;
const require=createRequire(resolve('scheduler/plugin/package.json'));
const {render}=require('solid-js/web');
const sdk=require('./node_modules/@opencode/plugin/dist/gui/index.js');
const module={exports:{}};
runInThisContext('(function(require,exports,module){'+readFileSync('scheduler/plugin/dist/gui-experimental.cjs','utf8')+'\n})')(id=>id==='@opencode/plugin/gui'?sdk:require(id),module.exports,module);
const definition=module.exports.default;
assert.equal(typeof definition.main,'function');assert.equal(typeof definition.setup,'function');
const registrations=new Map(),calls=[],accounts=['aa','bb','cc'].map(id=>({id,name:'Account '+id,local:id==='aa'})),records=Object.fromEntries(accounts.map(a=>[a.id,[]]));
const success=value=>({ok:true,value}),failure=(kind,message)=>({ok:false,error:{kind,message}});
const summary=id=>({total:records[id].length,active:records[id].filter(r=>r.enabled).length,pending:0,nextDue:records[id].find(r=>r.enabled)?.next_due??null});
const state=(id,input)=>{const ordered=[...records[id]].sort((a,b)=>b.created-a.created||b.id.localeCompare(a.id));const index=input.scheduleCursor?ordered.findIndex(r=>r.id===input.scheduleCursor.id)+1:0,rows=ordered.slice(index,index+5),more=index+5<ordered.length;return {account:{id,name:'Account '+id},schedules:structuredClone(rows),summary:summary(id),limits:{maxMessageBytes:65536},nextScheduleCursor:more?{created:rows.at(-1).created,id:rows.at(-1).id}:null,moreSchedules:more};};
let offline='',loseSave=false,creationId,invitationFailure=false,clipboard='',linkedIds=['aa'];
const api={
  accounts:async()=>success(accounts.filter(a=>linkedIds.includes(a.id))),
  rpc:async v=>{calls.push(v);const {account:id,op,input}=v;assert.ok(linkedIds.includes(id),'UI requested an account without a grant');if(offline===id)return failure('connection','Scheduler service unavailable');
    switch(op){
    case 'state':return success(state(id,input));
    case 'overview':return success({account:{id,name:'Account '+id},summary:summary(id)});
    case 'history':return success({account:{id,name:'Account '+id},history:[{id:'a'.repeat(64),accountId:id,project:'proj',session:'ses_shared',status:'delivery_unknown',due:Date.now(),attempts:1}],more:false});
    case 'sessions':return success({projects:[{id:'proj',name:'Project '+id,sessions:[{id:'ses_shared',title:'Worker status response'},{id:'ses_second',title:'Review changes'}]}],warnings:[],serverUrl:'http://127.0.0.1:'+({aa:49374,bb:49375,cc:49376}[id])});
    case 'options':return success({agents:[{id:'build',name:'Build'},{id:'plan',name:'Plan'},{id:'foreign',name:'Foreign provider',model:{providerID:'other',id:'other'}}],models:[{providerID:'sub2api-plus',id:'gpt',name:'GPT-6.2 Astra',variants:['high'],variantEfforts:[{id:'high',effort:'high'}],defaultAllowed:false}],current:{agent:'build',model:{providerID:'sub2api-plus',id:'gpt'}},gateway:{mode:'manifest'}});
    case 'create':{let r=records[id].find(x=>x.id===input.creationId);if(!r){r={id:input.creationId,accountId:id,revision:1,enabled:true,spec:structuredClone(input.spec),next_due:Date.now()+10000,pending_count:0,created:Date.now()};records[id].push(r);}if(loseSave){loseSave=false;creationId=input.creationId;return failure('connection','Reply lost');}return success(structuredClone(r));}
    case 'setEnabled':{const r=records[id].find(x=>x.id===input.id);assert.equal(r.revision,input.revision);r.enabled=input.enabled;r.revision++;return success(structuredClone(r));}
    case 'replace':{const r=records[id].find(x=>x.id===input.id);assert.equal(r.revision,input.revision);r.spec=structuredClone(input.spec);r.revision++;return success(structuredClone(r));}
    case 'remove':records[id]=records[id].filter(x=>x.id!==input.id);return success({ok:true});
    case 'resolve':assert.equal(input.action,'abandon');return success({ok:true});
    default:throw Error('Unexpected '+op);
  }},
  owner:async()=>invitationFailure?failure('connection','Owner unavailable'):success({links:[]}),connect:async code=>{const target=accounts.find(a=>!a.local&&code==='mock-invite-'+a.id&&!linkedIds.includes(a.id));if(!target)return failure('connection','Invalid invitation');linkedIds.push(target.id);return success(target);},disconnect:async({account})=>{linkedIds=linkedIds.filter(id=>id!==account);return success({ok:true});}
};
const session={id:'ses_shared',server:{id:'sidecar',url:'http://127.0.0.1:49374'},key:'sidecar\nses_shared'};
let target,settings,ipcId;
definition.setup({id:'opencode-session-scheduler',options:{},main(token){ipcId=token.id;return api;},add(registry,item){registrations.set(registry,[...(registrations.get(registry)??[]),typeof item==='function'?item():item]);},system:{copy:async v=>{clipboard=v;}},sessions:{current:()=>session},layout:{open:(key,s,opts)=>{target={key,s,opts};},settings:id=>{settings=id;}}});
assert.equal(ipcId,'opencode-session-scheduler.native');
assert.ok(registrations.has(sdk.Panel));assert.ok(registrations.has(sdk.SettingsPage));assert.ok(registrations.has(sdk.ComposerPill));
registrations.get(sdk.ComposerPill)[0].show({session}).run();assert.equal(target.key,'opencode-session-scheduler:scheduler');
registrations.get(sdk.Command)[1].run();assert.equal(settings,'opencode-session-scheduler');
const pane=registrations.get(sdk.Panel)[0];
assert.equal(pane.list({open:[],session})[0].id,'scheduler');
assert.equal(pane.list({open:[],session})[0],pane.list({open:['scheduler'],session})[0]);
assert.match(registrations.get(sdk.Style)[0],/width:100%; min-width:0; max-width:1100px; flex:1 1 auto/);
const dispose=render(()=>pane.render({session}),document.getElementById('mount'));
const tick=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,0));};
const find=(selector,predicate)=>{const e=[...document.querySelectorAll(selector)].find(predicate);assert.ok(e,'Missing '+selector+' '+document.body.textContent.slice(0,800));return e;};
const button=label=>find('button',e=>e.textContent.trim()===label);
const field=label=>{const el=find('label',e=>e.firstChild?.textContent?.trim()===label);return el.querySelector('input,textarea,select');};
async function click(label){button(label).click();await tick();}
async function choose(label,value){const el=field(label);el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();}
async function enter(label,value){const el=field(label);el.value=value;el.dispatchEvent(new dom.window.Event('input',{bubbles:true}));await tick();}
function snapshot(name){
  if(!process.env.UI_SNAPSHOT_DIR)return;
  // Serialize the *actual* mounted Solid UI and registered style for narrow/wide Chromium screenshots.
  const source=document.querySelector('.ocs-native'),node=source.cloneNode(true);
  for(const [i,el] of [...source.querySelectorAll('input,select,textarea')].entries()){const copy=node.querySelectorAll('input,select,textarea')[i];if(el.tagName==='TEXTAREA')copy.textContent=el.value;else if(el.tagName==='SELECT'){[...copy.options].forEach((opt,n)=>opt.toggleAttribute('selected',el.options[n].selected));}else copy.setAttribute('value',el.value);}
  mkdirSync(process.env.UI_SNAPSHOT_DIR,{recursive:true});
  writeFileSync(resolve(process.env.UI_SNAPSHOT_DIR,name+'.html'),'<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:#1f2023;color:#e5e5e5;font:13px system-ui}body{--background-base:#1f2023;--surface-base:#282a2d;--surface-raised-base:#34363a;--text-base:#e5e5e5;--text-weak:#b0b0b4;--surface-interactive-base:#416da9;--text-on-interactive-base:white;--border-weak-base:#43454a}'+registrations.get(sdk.Style)[0]+'</style>'+node.outerHTML);
}
try{
  await tick();assert.match(document.body.textContent,/Account aa/);assert.equal(field('Destination account').value,'aa','Initial account auto-selection must be visible');
  assert.deepEqual([...field('Destination account').options].map(o=>o.value),['','aa']);
  // A second SDK server cannot be managed until its owner enrolls the Scheduler.
  // Exercise explicit one-time linkage from the native UI, not pre-seeded accounts.
  for(const id of ['bb','cc']){
    await click('+ Connect account');await enter('One-time invitation','mock-invite-'+id);await click('Connect account');
    assert.equal(field('Destination account').value,id);assert.ok([...field('Destination account').options].some(o=>o.value===id));
    assert.ok(calls.some(v=>v.account===id&&v.op==='sessions'));
  }
  await choose('Destination account','aa');assert.equal(field('Destination account').value,'aa');
  await click('Refresh');assert.equal(field('Destination account').value,'aa','Refresh replaces option objects but keeps the account');
  await click('+ Add schedule');
  // Composer prefill must match both account-owned server URL and the unique registered Session.
  assert.equal(field('Project').value,'proj');assert.equal(field('Session').value,'ses_shared');
  assert.match(document.body.textContent,/Sub2API Plus verified Gateway options/);
  assert.ok(![...field('Agent / mode').options].some(o=>o.value==='foreign'));
  await choose('Agent / mode','plan');await choose('Model',JSON.stringify(['sub2api-plus','gpt']));
  assert.ok(button('Save schedule').disabled);
  await choose('Reasoning variant','high');assert.equal(field('Agent / mode').value,'plan');assert.equal(field('Model').value,JSON.stringify(['sub2api-plus','gpt']));assert.equal(field('Reasoning variant').value,'high');await enter('Message','Continue aa');
  snapshot('editor');
  // Same-looking Session ID in another account cannot be prefilled.
  await choose('Destination account','bb');assert.equal(field('Destination account').value,'bb','Async refresh must not visually reset account selection');assert.equal(document.querySelectorAll('textarea').length,0);
  await click('+ Add schedule');assert.equal(field('Session').value,'');await choose('Project','proj');await choose('Session','ses_shared');await enter('Message','Continue bb');
  await click('Save schedule');assert.equal(records.bb.length,1);assert.equal(records.aa.length,0);
  await choose('Destination account','aa');assert.equal(field('Destination account').value,'aa');assert.equal(field('Message').value,'Continue aa');await click('Load live options');
  // The actual mutation commits, but the reply is lost. No duplicate or disappearing draft.
  loseSave=true;await click('Save schedule');assert.equal(records.aa.length,1);assert.equal(document.querySelectorAll('textarea').length,0);
  await click('Reconnect / refresh');assert.equal(field('Message').value,'Continue aa');assert.ok(field('Message').closest('fieldset').disabled);assert.match(document.body.textContent,/previous save may already have succeeded/);
  await click('Retry unchanged save');assert.equal(records.aa.length,1);assert.equal(records.aa[0].id,creationId);assert.equal(records.aa[0].spec.selection.agent,'plan');assert.equal(records.aa[0].spec.selection.model.variant,'high');
  const creates=calls.filter(v=>v.account==='aa'&&v.op==='create');assert.equal(creates.length,2);assert.equal(creates[0].input.creationId,creates[1].input.creationId);
  await click('Pause');assert.equal(records.aa[0].enabled,false);assert.equal(records.bb[0].enabled,true);
  await click('Edit');await enter('Message','Edited aa');await click('Save schedule');assert.equal(records.aa[0].spec.message,'Edited aa');
  await click('Copy settings');assert.equal(field('Message').value,'Edited aa');await choose('Session','ses_second');assert.equal(field('Agent / mode').value,'');assert.equal(field('Model').value,'');
  // A failure in a different account does not discard the current account's draft.
  await click('Accounts');offline='cc';await click('Refresh all accounts');assert.ok(calls.some(v=>v.account==='cc'&&v.op==='overview'));assert.match(document.body.textContent,/Connection unavailable/);
  snapshot('accounts');await click('Schedules');assert.equal(field('Message').value,'Edited aa');
  await click('Discard draft');assert.ok(document.querySelector('[role=alertdialog]'));await click('Cancel');assert.equal(document.querySelectorAll('textarea').length,1);await click('Discard draft');await click('Confirm');assert.equal(document.querySelectorAll('textarea').length,0);
  offline='';for(let i=0;i<7;i++)records.aa.push({...structuredClone(records.aa[0]),id:crypto.randomUUID(),enabled:true,revision:1,spec:{...records.aa[0].spec,message:'Continue task '+i},created:Date.now()+i});
  await click('Refresh');assert.match(document.body.textContent,/Loaded 5 of 8/);await click('Load more');assert.match(document.body.textContent,/Loaded 8 of 8/);await enter('Search loaded schedules','task 6');assert.equal(document.querySelectorAll('.sc-preview').length,1);
  snapshot('schedules');
  await click('Export settings');await click('Confirm');assert.equal(JSON.parse(clipboard).schedules.length,8);
  await click('History');assert.match(document.body.textContent,/Delivery uncertain/);assert.ok(![...document.querySelectorAll('button')].some(b=>b.textContent.includes('retry unsent')));await click('Abandon occurrence (no resend)');await click('Confirm');
  snapshot('history');
  assert.ok(!document.querySelector('iframe'));assert.ok(!document.querySelector('a[target="_blank"]'));
  console.log('PASS: native registration, controlled selection, explicit multi-account linking, exact server prefill, cross-account isolation, uncertain-save retry, CRUD, copy/reset, unrelated account failure, keyset paging/filter/export, history and confirmation');
}finally{dispose();}
// The other native contribution (Settings) must also render, independent of the
// session route. Exercise a render error and recovery on the actual compiled bundle.
const settingsPage=registrations.get(sdk.SettingsPage)[0];
const NativeAbort=globalThis.AbortController;
let disposeSettings;
try{
  globalThis.AbortController=class {constructor(){throw new ReferenceError('AbortController is not defined');}};
  disposeSettings=render(()=>settingsPage.render({}),document.getElementById('mount'));
  await tick();assert.match(document.body.textContent,/Scheduler interface could not render/);
  assert.match(document.body.textContent,/ReferenceError: AbortController is not defined/);
  globalThis.AbortController=NativeAbort;
  await click('Retry view');assert.match(document.body.textContent,/Account aa/);
  await click('+ Add schedule');assert.equal(field('Session').value,'');
  console.log('PASS: native Settings contribution, visible renderer error boundary and retry');
}finally{globalThis.AbortController=NativeAbort;disposeSettings?.();dom.window.close();}

// Exercise the compiled main registration against the real encrypted local HTTP service,
// with a temporary account home and a simulated SDK IPC caller (not Electron).
const {mkdtemp,mkdir,rm}=await import('node:fs/promises');
const {join}=await import('node:path');
const {createServer}=await import('node:net');
const {Store}=await import('../scheduler/store.mjs');
const {createHttp}=await import('../scheduler/http.mjs');
const {createNativeService}=await import('../scheduler/native-service.mjs');
await mkdir(resolve('.test-tmp'),{recursive:true});
const home=await mkdtemp(resolve('.test-tmp','main-host-')),oldHome=process.env.HOME;
let service,http,store;
try{
  process.env.HOME=home;
  const dir=join(home,'.local/state/opencode-orchestrator/aa/scheduler');
  await mkdir(dir,{recursive:true,mode:0o700});
  const socket=createServer();
  await new Promise((ok,fail)=>{socket.once('error',fail);socket.listen(0,'127.0.0.1',ok);});
  const port=socket.address().port;await new Promise(ok=>socket.close(ok));
  const account={id:'aa',name:'Main integration',baseUrl:'http://127.0.0.1:49374'};
  const adapter={list:async()=>[],verify:async()=>{}};
  store=new Store(join(dir,'scheduler.sqlite'),'aa');
  service=createNativeService({store,adapter,account,port});
  http=createHttp({store,adapter,account,port,token:'a'.repeat(64),native:service,legacyEnabled:false});
  await new Promise((ok,fail)=>{http.once('error',fail);http.listen(port,'127.0.0.1',ok);});
  await service.start(dir);
  let impl;
  definition.main({id:'opencode-session-scheduler',options:{accountId:'aa'},provide(token,methods){assert.equal(token.id,ipcId);impl=methods;}});
  const caller={signal:new AbortController().signal};
  const known=await impl.accounts(undefined,caller);assert.equal(known.ok,true);assert.equal(known.value[0].id,'aa');
  const real=await impl.rpc({account:'aa',op:'state',input:{scheduleLimit:5}},caller);
  assert.equal(real.ok,true);assert.equal(real.value.account.id,'aa');assert.equal(real.value.summary.total,0);
  assert.equal((await impl.rpc({account:'aa',op:'state',input:{scheduleLimit:0}},caller)).error.kind,'validation');
  assert.equal((await impl.rpc({account:'bb',op:'state',input:{}},caller)).error.kind,'connection');
  const granted=await impl.owner({op:'invite',input:{}},caller);assert.equal(granted.ok,true);assert.equal(typeof granted.value.code,'string');
  console.log('PASS: compiled main registration with encrypted native service, private owner discovery, validation and account rejection');
}finally{
  if(http)await new Promise(ok=>http.close(ok));
  if(service)await service.close();
  if(store)store.close();
  if(oldHome===undefined)delete process.env.HOME;else process.env.HOME=oldHome;
  await rm(home,{recursive:true,force:true});
}
