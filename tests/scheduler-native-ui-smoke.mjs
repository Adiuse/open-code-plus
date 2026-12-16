// Run separately after building; JSDOM is a test-only package and not shipped with the plugin.
// JSDOM_MODULE=/absolute/path/to/jsdom/lib/api.js node --conditions=browser tests/scheduler-native-ui-smoke.mjs
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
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
const state=id=>({account:{id,name:'Account '+id},schedules:records[id],history:[]});
const api={
  accounts:async()=>accounts,
  rpc:async v=>{calls.push(v);const {account:id,op,input}=v;assert.ok(accounts.some(a=>a.id===id));switch(op){
    case 'state':return state(id);
    case 'overview':return state(id);
    case 'sessions':return {projects:[{id:'proj',name:'Project '+id,sessions:[{id:'ses_shared',title:'Shared-looking '+id}]}],warnings:[]};
    case 'options':return {agents:[{id:'build',name:'Build'},{id:'plan',name:'Plan'}],models:[{providerID:'sub2api-plus',id:'gpt',name:'GPT',variants:['high'],variantEfforts:[{id:'high',effort:'high'}],defaultAllowed:false}],current:{agent:'build',model:{providerID:'sub2api-plus',id:'gpt'}},gateway:{mode:'manifest'}};
    case 'create':{const r={id:input.creationId,accountId:id,revision:1,enabled:true,spec:input.spec,next_due:Date.now()+10000,pending_count:0};records[id].push(r);return r;}
    case 'setEnabled':{const r=records[id].find(x=>x.id===input.id);assert.equal(r.revision,input.revision);r.enabled=input.enabled;r.revision++;return r;}
    default:throw Error('Unexpected '+op);
  }},
  owner:async()=>({links:[]}),connect:async()=>{throw Error('Not used');},disconnect:async()=>({ok:true})
};
const session={id:'ses_shared',server:{id:'sidecar'},key:'sidecar\nses_shared'};
let target,settings,ipcId;
definition.setup({id:'opencode-session-scheduler',options:{},main(token){ipcId=token.id;return api;},add(registry,item){registrations.set(registry,[...(registrations.get(registry)??[]),typeof item==='function'?item():item]);},system:{copy:async()=>{}},sessions:{current:()=>session},layout:{open:(key,s,opts)=>{target={key,s,opts};},settings:id=>{settings=id;}}});
assert.equal(ipcId,'opencode-session-scheduler.native');
assert.ok(registrations.has(sdk.Panel));assert.ok(registrations.has(sdk.SettingsPage));assert.ok(registrations.has(sdk.ComposerPill));
registrations.get(sdk.ComposerPill)[0].show({session}).run();assert.equal(target.key,'opencode-session-scheduler:scheduler');
registrations.get(sdk.Command)[1].run();assert.equal(settings,'opencode-session-scheduler');
const pane=registrations.get(sdk.Panel)[0];
assert.equal(pane.list({open:[],session})[0].id,'scheduler');
const dispose=render(()=>pane.render({session}),document.getElementById('mount'));
const tick=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setTimeout(r,0));};
const find=(selector,predicate)=>{const e=[...document.querySelectorAll(selector)].find(predicate);assert.ok(e,'Missing '+selector+' '+document.body.textContent.slice(0,400));return e;};
const button=label=>find('button',e=>e.textContent.trim()===label);
const field=label=>{const el=find('label',e=>e.firstChild?.textContent?.trim()===label);return el.querySelector('input,textarea,select');};
async function click(label){button(label).click();await tick();}
async function choose(label,value){const el=field(label);el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();}
async function enter(label,value){const el=field(label);el.value=value;el.dispatchEvent(new dom.window.Event('input',{bubbles:true}));await tick();}
try{
  await tick();assert.match(document.body.textContent,/Account aa/);
  await click('+ Add schedule');
  await choose('Project','proj');await choose('Session','ses_shared');
  assert.match(document.body.textContent,/Sub2API Plus verified Gateway options/);
  await choose('Agent / mode','plan');await choose('Model',JSON.stringify(['sub2api-plus','gpt']));
  assert.ok(button('Save schedule').disabled);
  await choose('Reasoning variant','high');await enter('Message','Continue aa');
  // Keep the draft in aa, then switch to an identical Session ID on bb.
  await choose('Destination account','bb');assert.equal(document.querySelectorAll('textarea').length,0);
  await click('+ Add schedule');await choose('Project','proj');await choose('Session','ses_shared');await enter('Message','Continue bb');
  await click('Save schedule');assert.equal(records.bb.length,1);assert.equal(records.aa.length,0);
  await choose('Destination account','aa');assert.equal(field('Message').value,'Continue aa');await click('Load live options');
  await click('Save schedule');assert.equal(records.aa.length,1);assert.equal(records.aa[0].spec.selection.agent,'plan');assert.equal(records.aa[0].spec.selection.model.variant,'high');
  await click('Pause');assert.equal(records.aa[0].enabled,false);assert.equal(records.bb[0].enabled,true);
  await click('Refresh all accounts');assert.ok(calls.some(v=>v.account==='cc'&&v.op==='overview'));
  assert.ok(!document.querySelector('iframe'));assert.ok(!document.querySelector('a[target="_blank"]'));
  console.log('PASS: native registration, renderer, three-account overview, account-scoped draft, live Agent/model/variant, save and pause');
}finally{dispose();dom.window.close();}
