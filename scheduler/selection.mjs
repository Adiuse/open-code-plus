// Explicit scheduling preferences are independent of account credentials.
// Null means the legacy behavior: follow that session's current settings.
const validId = x => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/[\x00-\x1f\x7f]/.test(x) && x.trim() === x;
const object = x => x && typeof x === 'object' && !Array.isArray(x);
const only = (x,keys) => Object.keys(x).every(k=>keys.includes(k));
export class ConfigurationError extends Error {
  constructor(reason='configuration_conflict') {super('Invalid or changed Session configuration; review before sending');this.name='ConfigurationError';this.reason=reason;}
}
export function normalizeModel(x) {
  if(!object(x)||!validId(x.providerID)||!validId(x.id)||!(x.variant===undefined||validId(x.variant)))return null;
  return {providerID:x.providerID,id:x.id,...(x.variant===undefined?{}:{variant:x.variant})};
}
export function normalizeSelection(x) {
  if(x===undefined||x===null)return null;
  if(!object(x)||!only(x,['agent','model','policy'])||!['match','apply'].includes(x.policy))throw new Error('Invalid execution selection');
  const agent=x.agent??null, model=x.model??null;
  if(agent!==null&&!validId(agent))throw new Error('Invalid agent');
  if(model!==null&&(!object(model)||!only(model,['providerID','id','variant'])||!normalizeModel(model)))throw new Error('Invalid model or reasoning variant');
  return agent===null&&model===null?null:{agent,model:normalizeModel(model),policy:x.policy};
}
export const parseSelection = x => normalizeSelection(typeof x==='string'?JSON.parse(x):x);
export const sameModel = (a,b) => a===null&&b===null || !!a&&!!b&&a.id===b.id&&a.providerID===b.providerID&&(a.variant??null)===(b.variant??null);
export const sameConfiguration = (a,b) => a.agent===b.agent && sameModel(a.model,b.model);
export const configOf = info => ({agent:validId(info?.agent)?info.agent:null,model:normalizeModel(info?.model)});
export function catalogOf(agents,models,provider) {
  if(!Array.isArray(agents)||!Array.isArray(models))throw new ConfigurationError('catalog_unavailable');
  const safeAgents=agents.filter(a=>validId(a?.id)&&a.hidden===false&&['primary','all'].includes(a.mode)).map(a=>({id:a.id,name:String(a.name??a.id).slice(0,200),model:normalizeModel(a.model)}));
  const safeModels=models.filter(m=>validId(m?.id)&&m.providerID===provider&&m.enabled===true&&(!m.type||m.type==='chat')).map(m=>({id:m.id,providerID:m.providerID,name:String(m.name??m.id).slice(0,200),variants:Array.isArray(m.variants)?[...new Set(m.variants.map(v=>v?.id).filter(validId))]:[]}));
  return {agents:safeAgents,models:safeModels};
}
export function targetFor(selection,current,catalog) {
  if(!current.agent||!current.model)throw new ConfigurationError('current_selection_unknown');
  if(selection.agent&&!catalog.agents.some(a=>a.id===selection.agent))throw new ConfigurationError('agent_unavailable');
  const agentDefault=catalog.agents.find(a=>a.id===selection.agent)?.model;
  if(selection.agent!==current.agent&&agentDefault&&agentDefault.providerID!==current.model.providerID)throw new ConfigurationError('agent_provider_change_forbidden');
  if(selection.model){
    if(selection.model.providerID!==current.model.providerID)throw new ConfigurationError('provider_change_forbidden');
    const candidate=catalog.models.find(m=>m.id===selection.model.id&&m.providerID===selection.model.providerID);
    if(!candidate||selection.model.variant&&!candidate.variants.includes(selection.model.variant))throw new ConfigurationError('model_or_variant_unavailable');
  }
  return {agent:selection.agent??current.agent,model:selection.model??current.model};
}
