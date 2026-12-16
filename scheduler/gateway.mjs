// Optional account-local Sub2API Plus discovery. The portal never receives the
// Gateway key, upstream response, account route settings, or provider headers.
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {ConfigurationError} from './selection.mjs';

const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const valid=x=>typeof x==='string'&&x.length>0&&x.length<=200&&x.trim()===x&&!/[\x00-\x1f\x7f]/.test(x);
const fail=reason=>{throw new ConfigurationError(reason);};
function endpoint(value){
  let u;try{u=new URL(value);}catch{fail('gateway_endpoint_invalid');}
  // Never send a credential across an unencrypted network or a redirect.
  if(!(u.protocol==='https:'||u.protocol==='http:'&&u.hostname==='127.0.0.1')||u.username||u.password||u.search||u.hash||!['/v1','/backend-api/codex'].includes(u.pathname.replace(/\/$/,'')))fail('gateway_endpoint_invalid');
  return u.origin+u.pathname.replace(/\/$/,'');
}
export function normalizeGatewayConfig(value,accountId){
  if(!object(value)||Object.keys(value).some(k=>!['schemaVersion','accountId','providerID','baseUrl','apiKey'].includes(k))||value.schemaVersion!==1||value.accountId!==accountId||!valid(value.providerID)||typeof value.apiKey!=='string'||value.apiKey.length<16||value.apiKey.length>4096||!/^[!-~]+$/.test(value.apiKey))fail('gateway_config_invalid');
  return {providerID:value.providerID,baseUrl:endpoint(value.baseUrl),apiKey:value.apiKey};
}
export async function readGatewayConfig(path,accountId,required=false){
  let file;try{file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);}
  catch(e){if(e.code==='ENOENT'&&!required)return null;fail('gateway_config_unavailable');}
  try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)!==0||stat.size>8192)fail('gateway_config_permissions');
    let value;try{value=JSON.parse(await file.readFile('utf8'));}catch{fail('gateway_config_invalid');}
    return normalizeGatewayConfig(value,accountId);
  }finally{await file.close();}
}
// A Gateway manifest declares the public model slug and supported efforts for
// the API-key group. Do not equate arbitrary Variant IDs with reasoning effort.
export function manifestOf(value){
  if(!object(value)||!Array.isArray(value.models)||value.models.length>10000)fail('gateway_manifest_invalid');
  const models=new Map();
  for(const entry of value.models){
    if(!valid(entry?.slug)||models.has(entry.slug))fail('gateway_manifest_invalid');
    const levels=entry.supported_reasoning_levels;
    if(!Array.isArray(levels)||levels.some(x=>!valid(x?.effort)))fail('gateway_manifest_invalid');
    models.set(entry.slug,{available:entry.supported_in_api===true&&entry.visibility==='list',efforts:new Set(levels.map(x=>x.effort)),defaultEffort:valid(entry.default_reasoning_level)?entry.default_reasoning_level:null});
  }
  return models;
}
const routeSettings=new Set(['baseurl','url','endpoint','apikey','token','authorization','headers','model','modelid','provider','providerid','identity','fetch']);
function overridesRoute(x){
  return Object.keys(x?.settings??{}).some(k=>routeSettings.has(k.toLowerCase().replace(/[_-]/g,'')))||
    Object.keys(x?.headers??{}).length>0||Object.keys(x?.body??{}).some(k=>['model','provider','account','account_id','api_key'].includes(k.toLowerCase()));
}
function effortOf(...overlays){
  // Apply precedence only within the same field. Different wire formats
  // with conflicting values remain ambiguous and are never guessed.
  const effective=new Map();
  for(const x of overlays){
    const fields=[['settings.reasoningEffort',x?.settings?.reasoningEffort],['settings.reasoning_effort',x?.settings?.reasoning_effort],['settings.reasoning.effort',x?.settings?.reasoning?.effort],['body.reasoning_effort',x?.body?.reasoning_effort],['body.reasoning.effort',x?.body?.reasoning?.effort]];
    for(const [field,value] of fields)if(value!==undefined)effective.set(field,value);
  }
  const values=[...effective.values()];
  if(values.some(v=>!valid(v))||new Set(values).size>1)return {known:false,effort:null};
  return {known:true,effort:values[0]??null};
}
export function restrictCatalog(rawModels,catalog,manifest,provider){
  const models=[];
  for(const model of catalog.models){
    const matches=rawModels.filter(m=>m.id===model.id&&m.providerID===model.providerID);
    if(matches.length!==1)continue;
    const raw=matches[0],entry=manifest.get(raw.modelID);
    if(!entry?.available||overridesRoute(raw)||raw.package&&raw.package!==provider.package)continue;
    const base=effortOf(provider,raw);
    // Model defaults may be implicit; if explicit, require a declared level.
    const defaultAllowed=base.known&&(base.effort?entry.efforts.has(base.effort):entry.defaultEffort!==null&&entry.efforts.has(entry.defaultEffort));
    const variantEfforts=[];
    const variants=model.variants.filter(id=>{
      const choices=raw.variants.filter(v=>v.id===id);
      if(choices.length!==1||overridesRoute(choices[0]))return false;
      const chosen=effortOf(choices[0]);
      // Variant must explicitly configure an effort, not merely have a name.
      // Provider/model and Variant may intentionally override each other; reject
      // conflicts across wire formats rather than guessing overlay precedence.
      const validChoice=chosen.known&&!!chosen.effort&&entry.efforts.has(chosen.effort)&&effortOf(provider,raw,choices[0]).known;
      if(validChoice)variantEfforts.push({id,effort:chosen.effort});return validChoice;
    });
    if(defaultAllowed||variants.length)models.push({...model,variants,variantEfforts,defaultAllowed,defaultEffort:defaultAllowed?(base.effort??entry.defaultEffort):null});
  }
  return {...catalog,models,gateway:{mode:'manifest',verified:'advertised_group_capabilities'}};
}
export class GatewayDiscovery{
  #config;#fetch;
  constructor(config,{fetcher=globalThis.fetch,timeoutMs=10000}={}){this.#config=config;this.#fetch=fetcher;this.timeoutMs=timeoutMs;}
  get providerID(){return this.#config.providerID;}
  verifyProvider(provider){
    const c=this.#config,s=provider?.settings??{};
    if(provider?.id!==c.providerID||provider.activation==='disabled'||provider.experimental?.identity)fail('gateway_provider_binding_mismatch');
    const urls=[s.baseURL,s.baseUrl].filter(x=>x!==undefined);
    if(Object.keys(s).some(k=>routeSettings.has(k.toLowerCase().replace(/[_-]/g,''))&&!['baseURL','baseUrl','apiKey','api_key'].includes(k)))fail('gateway_provider_binding_mismatch');
    if(!urls.length||urls.some(x=>endpoint(x)!==c.baseUrl))fail('gateway_provider_binding_mismatch');
    // Never use a second key to infer the capabilities of an unverified
    // OpenCode Provider. Missing/redacted keys are not proof of identity.
    const keys=[s.apiKey,s.api_key].filter(x=>x!==undefined);
    let matchingKey=keys.length>0&&keys.every(k=>k===c.apiKey);
    if(keys.some(k=>k!==c.apiKey))fail('gateway_provider_binding_mismatch');
    for(const [name,value] of Object.entries(provider.headers??{})){
      const n=name.toLowerCase();
      if(n==='authorization'&&value==='Bearer '+c.apiKey||n==='x-api-key'&&value===c.apiKey){matchingKey=true;continue;}
      // Do not guess what a custom account-routing header means.
      fail('gateway_provider_binding_mismatch');
    }
    if(!matchingKey)fail('gateway_provider_credential_unverified');
    if(Object.keys(provider.body??{}).some(k=>['model','provider','account','account_id','api_key'].includes(k.toLowerCase())))fail('gateway_provider_binding_mismatch');
  }
  async catalog(provider,rawModels,catalog){
    this.verifyProvider(provider);
    const c=this.#config;
    const url=new URL('/backend-api/codex/models',c.baseUrl);
    const signal=AbortSignal.timeout(this.timeoutMs);
    let response,reader;
    try{
      response=await this.#fetch(url.href,{method:'GET',headers:{Authorization:'Bearer '+c.apiKey,Accept:'application/json'},redirect:'error',cache:'no-store',signal});
      if(!response.ok||!response.body||!response.headers.get('content-type')?.toLowerCase().includes('application/json'))fail('gateway_manifest_unavailable');
      reader=response.body.getReader();const chunks=[];let size=0;
      while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4*1024*1024)fail('gateway_manifest_invalid');chunks.push(Buffer.from(value));}
      return restrictCatalog(rawModels,catalog,manifestOf(JSON.parse(Buffer.concat(chunks).toString('utf8'))),provider);
    }catch(e){if(e instanceof ConfigurationError)throw e;fail('gateway_manifest_unavailable');}
    finally{if(reader)try{await reader.cancel();}catch{}}
  }
}
