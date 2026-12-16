import { readFile, readdir, realpath } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpenCode } from '@opencode/client';
import { loadConfig } from '../src/config.ts';
import { ConfigurationError,parseSelection,configOf,catalogOf,targetFor,gatewayEffortFor,sameModel,sameConfiguration } from './selection.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const messageId = o => o.request_id || 'msg_' + o.id; // preserve v1 and reconciled IDs
export class DestinationError extends Error { constructor() { super('Destination is not registered, is ambiguous, or no longer belongs to this project'); this.name = 'DestinationError'; } }
const codeOf = e => e?.status ?? e?.statusCode ?? e?.response?.status;
const tagOf = e => e?._tag ?? e?.name;
export function reasonFor(error) {
  const code = codeOf(error), tag = tagOf(error), m = String(error?.message ?? '');
  if (error instanceof ConfigurationError) return 'blocked_configuration';
  if (error instanceof DestinationError || code === 404 || ['SessionNotFoundError','LocationNotFoundError'].includes(tag)) return 'blocked_destination';
  if ([401,403].includes(code) || ['UnauthorizedError','ForbiddenError'].includes(tag) || /\b(?:401|403)\b/.test(m)) return 'blocked_authentication';
  if (code === 429 || tag === 'RateLimitError' || /\b429\b|rate.limit|usage limit|quota exceeded/i.test(m)) return 'blocked_usage_limit';
  if (code === 409 || ['SessionBusyError','ConflictError'].includes(tag)) return 'queued_busy';
  return 'blocked_unavailable';
}
// After POST, a generic conflict, text resembling a status, timeout or unknown response is ambiguous.
// A direct explicit rejection or known typed pre-admission rejection can be handled without replaying ambiguity.
export function confirmedRejection(error) {
  const code = codeOf(error), tag = tagOf(error);
  if ([401,403,404,429].includes(code) || ['UnauthorizedError','ForbiddenError','SessionNotFoundError','LocationNotFoundError','RateLimitError'].includes(tag)) return reasonFor(error);
  return null;
}
// SDK structured relative delay or an actual Retry-After header; no reset guess.
export function reportedRetryUntil(error, now) {
  const ms=error?.retryAfterMs;
  if(typeof ms==='number'&&Number.isFinite(ms)&&ms>0&&ms<=365*86400000)return now+ms;
  const h=error?.response?.headers?.get?.('retry-after')??error?.headers?.get?.('retry-after');
  if(typeof h!=='string')return null;
  const until=/^\d+$/.test(h)?now+Number(h)*1000:Date.parse(h);
  return Number.isFinite(until)&&until>now&&until-now<=365*86400000?until:null;
}
function inside(a,b) { const r = relative(a,b); return r === '' || (!r.startsWith('..'+sep) && r !== '..' && !isAbsolute(r)); }
export function unambiguousScopes(scopes) {
  return scopes.filter(s => !scopes.some(t => s.id !== t.id && s.dirs.some(d => t.dirs.some(e => inside(d,e) || inside(e,d)))));
}
export async function readAccount() {
  const a = JSON.parse(await readFile(resolve(root,'account.json'),'utf8')), u = new URL(a.baseUrl);
  if (a.schemaVersion!==1 || typeof a.id!=='string' || !/^[a-z0-9][a-z0-9_-]{1,62}$/.test(a.id) || typeof a.name!=='string' || u.protocol!=='http:' || u.hostname!=='127.0.0.1' || !u.port || u.username || u.password || u.pathname!=='/' || u.search || u.hash) throw new Error('Invalid local account.json');
  return a;
}
function validForScope(info, directory, scope, sessionId) {
  return info?.id === sessionId && scope.dirs.includes(directory) && !info.time?.archived;
}
const sameActivity=(a,b)=>a.lastMessage===b.lastMessage&&a.busy===b.busy&&a.idle===b.idle;
const sameFence=(a,b)=>sameConfiguration(a,b)&&sameActivity(a,b)&&a.updated===b.updated;
const providerOf = info => typeof info?.model?.providerID === 'string' && info.model.providerID.length <= 200 ? info.model.providerID : null;
function matchInbox(x, o, id) { return x?.id === id && x.sessionID === o.session && x.type === 'user' && x.payload?.text === o.body; }
function executionError(err) {
  if(!err)return null;
  const type=String(err.type??'').toLowerCase(), message=String(err.message??'');
  // Match structured SDK errors, not arbitrary assistant text. Never store raw error bodies.
  if(err.status===429||/rate.limit|usage limit|quota exceeded/i.test(type+' '+message))return 'blocked_usage_limit';
  if([401,403].includes(err.status)||/authenticat|unauthorized|forbidden|credential/.test(type))return 'blocked_authentication';
  if(/browser[_ -]?(binding|profile)|account[_ -]?binding/.test(type))return 'blocked_destination';
  if([502,503,504].includes(err.status)||/unavailable|timeout|connection/.test(type))return 'blocked_unavailable';
  return null;
}

export class Adapter {
  constructor(account,password, { timeoutMs = 10000, maxListPages = 100, maxHistoryPages = 20, executionDeadlineMs = 24 * 3600000, selectionQuietMs=1000, gateway=null } = {}) {
    if (!password || password.length < 16) throw new Error('Missing account credential');
    this.account = account; this.timeoutMs = timeoutMs; this.maxListPages = maxListPages;
    this.maxHistoryPages = maxHistoryPages; this.executionDeadlineMs = executionDeadlineMs;this.selectionQuietMs=selectionQuietMs;this.gateway=gateway;
    this.client = OpenCode.make({ baseUrl:account.baseUrl, headers:{authorization:'Basic '+Buffer.from('opencode:'+password).toString('base64')} });
    this.warnings = [];
  }
  opts() { return {signal:AbortSignal.timeout(this.timeoutMs ?? 10000)}; }
  async scopes() {
    const current = await readAccount();
    if (current.id !== this.account.id || current.baseUrl !== this.account.baseUrl) throw new Error('Account changed; restart after review');
    const names = (await readdir(resolve(root,'projects'))).filter(x=>/^[a-z0-9][a-z0-9_-]{1,62}\.json$/.test(x));
    const scopes = [], warnings = [];
    for (const name of names) {
      try {
        const c = await loadConfig(name.slice(0,-5));
        if (c.account.id !== this.account.id || c.account.baseUrl !== this.account.baseUrl) { warnings.push(`Account mismatch: ${name}`); continue; }
        scopes.push({id:c.project.id,name:c.project.name,dirs:[c.projectDirectoryReal,...c.workerDirectoriesReal.values()]});
      } catch { warnings.push(`Invalid or unavailable project: ${name}`); }
    }
    const valid = unambiguousScopes(scopes);
    for (const s of scopes) if (!valid.includes(s)) warnings.push(`Overlapping project scope: ${s.id}`);
    this.warnings = warnings;
    return valid;
  }
  async verify(projectId,sessionId) {
    const scoped = (await this.scopes()).find(p=>p.id===projectId);
    if (!scoped) throw new DestinationError();
    let info;
    try { info = await this.client.session.get({sessionID:sessionId},this.opts()); }
    catch (e) { if (reasonFor(e)==='blocked_destination') throw new DestinationError(); throw e; }
    let d;
    try { d = await realpath(info.location.directory); } catch { throw new DestinationError(); }
    if (!validForScope(info, d, scoped, sessionId)) throw new DestinationError();
    return info;
  }
  async list() {
    const out=[];
    for (const p of await this.scopes()) {
      const sessions=new Map();
      for (const dir of p.dirs) {
        let cursor; const seen=new Set();
        for (let i=0;i<(this.maxListPages??100);i++) {
          const page=await this.client.session.list(cursor?{cursor,limit:100}:{directory:dir,limit:100,archived:false},this.opts());
          if (!Array.isArray(page.data)) throw new Error('Invalid session list');
          for (const s of page.data) {
            let d; try { d=await realpath(s.location.directory); } catch { continue; }
            if (typeof s.id==='string' && p.dirs.includes(d) && !s.time?.archived) sessions.set(s.id,{id:s.id,title:s.title||s.id,provider:providerOf(s),...configOf(s)});
          }
          cursor=page.cursor?.next;
          if(!cursor) break;
          if(seen.has(cursor)) { this.warnings.push(`Repeated session page: ${p.id}`); break; }
          seen.add(cursor);
          if(i+1===(this.maxListPages??100)) this.warnings.push(`Session discovery page budget reached: ${p.id}`);
        }
      }
      out.push({id:p.id,name:p.name,sessions:[...sessions.values()]});
    }
    return out;
  }
  // The SDK exposes separate switch endpoints, not an atomic switch-and-prompt.
  // Read only what is needed; never return model/provider headers or credentials.
  async catalog(project,session) {
    const info=await this.verify(project,session), current=configOf(info);
    const location={directory:info.location.directory};
    const [a,m]=await Promise.all([this.client.agent.list({location},this.opts()),this.client.model.list({location,types:['chat']},this.opts())]);
    let catalog={...catalogOf(a.data,m.data,current.model?.providerID),gateway:{mode:'opencode-only'}};
    if(this.gateway){
      if(current.model?.providerID!==this.gateway.providerID)throw new ConfigurationError('gateway_provider_binding_mismatch');
      const p=await this.client.provider.get({providerID:this.gateway.providerID,location},this.opts());
      catalog=await this.gateway.catalog(p.data,m.data,catalog);
    }
    const latest=await this.verify(project,session);
    if(!sameConfiguration(current,configOf(latest)))throw new ConfigurationError('catalog_selection_changed');
    return {current,...catalog};
  }
  async validateSelection(project,session,value) {
    const selection=parseSelection(value);if(!selection&&!this.gateway)return;
    const c=await this.catalog(project,session);
    targetFor(selection??{agent:null,model:null},c.current,c);
    if(selection?.model?.variant&&this.gateway)return {...selection,gatewayEffort:gatewayEffortFor(selection.model,c)};
    return selection;
  }
  async idleSnapshot(o) {
    const info=await this.verify(o.project,o.session);
    const first=configOf(info), time=info.time;
    if(!first.agent||!first.model||!Number.isFinite(time?.updated))throw new ConfigurationError('configuration_snapshot_unavailable');
    const page=await this.client.message.list({sessionID:o.session,limit:1,order:'desc'},this.opts());
    if(!Array.isArray(page.data)||page.data.some(m=>typeof m?.id!=='string'))throw new ConfigurationError('history_snapshot_unavailable');
    const active=await this.client.session.active(this.opts());
    if(!active||typeof active!=='object'||Array.isArray(active)||Object.values(active).some(x=>x?.type!=='running'))throw new ConfigurationError('activity_unknown');
    if(Object.hasOwn(active,o.session))return null;
    const inbox=await this.client.session.inbox.list({sessionID:o.session},this.opts());
    if(!Array.isArray(inbox))throw new ConfigurationError('inbox_unknown');
    if(inbox.length)return null;
    const last=await this.verify(o.project,o.session);
    if(!sameConfiguration(first,configOf(last))||last.time?.updated!==time.updated||last.time?.busy!==time.busy||last.time?.idle!==time.idle)throw new ConfigurationError('concurrent_session_change');
    return {...first,updated:time.updated,busy:time.busy??null,idle:time.idle??null,lastMessage:page.data[0]?.id??null};
  }
  async planSelection(o) {
    const selection=parseSelection(o.selection)??(this.gateway?{agent:null,model:null,policy:'match'}:null);
    if(!selection)throw new ConfigurationError('selection_missing');
    const snapshot=await this.idleSnapshot(o);
    if(!snapshot)return {status:'queued_busy'};
    const catalog=await this.catalog(o.project,o.session);
    if(this.gateway&&selection.model?.variant&&!selection.gatewayEffort)throw new ConfigurationError('gateway_reasoning_selection_requires_resave');
    const target=targetFor(selection,snapshot,catalog);
    const gatewayEffort=gatewayEffortFor(target.model,catalog);
    if(!sameConfiguration(snapshot,catalog.current))throw new ConfigurationError('concurrent_session_change');
    if(this.selectionQuietMs>0)await new Promise(r=>setTimeout(r,this.selectionQuietMs));
    const latest=await this.idleSnapshot(o);
    if(!latest)return {status:'queued_busy',provider:snapshot.model.providerID};
    if(!sameFence(snapshot,latest))throw new ConfigurationError('concurrent_session_change');
    if(selection.policy==='match'&&!sameConfiguration(snapshot,target))throw new ConfigurationError('selection_does_not_match');
    return {status:'ready',snapshot,target,gatewayEffort,agentDefault:catalog.agents.find(a=>a.id===target.agent)?.model??null,provider:target.model.providerID};
  }
  async applySelection(o,plan,allowed,record=()=>true) {
    const check=()=>{if(!allowed())throw new ConfigurationError('schedule_changed_during_configuration');};
    const log=(phase,detail)=>{if(!record(phase,detail))throw new ConfigurationError('schedule_changed_during_configuration');};
    let previous=plan.snapshot;
    const target=plan.target;
    const current=async()=>{
      check();const next=await this.idleSnapshot(o);check();
      if(!next)throw new ConfigurationError('session_busy_during_configuration');
      return next;
    };
    const before=async()=>{
      const next=await current();
      if(!sameFence(previous,next))throw new ConfigurationError('concurrent_session_change');
      return next;
    };
    const after=async(expected,alternateModel=null)=>{
      const next=await current();
      // Only the intended setting may change. Activity timestamps and latest message must not.
      if((!sameConfiguration(next,expected)&&!(alternateModel&&next.agent===expected.agent&&sameModel(next.model,alternateModel)))||!sameActivity(previous,next))throw new ConfigurationError('configuration_changed_or_user_activity');
      previous=next;
    };
    if(previous.agent!==target.agent){
      await before();check();log('agent_requested',{agent:target.agent});check();
      await this.client.session.switchAgent({sessionID:o.session,agent:target.agent},this.opts());
      await after({agent:target.agent,model:previous.model},plan.agentDefault?.providerID===previous.model.providerID?plan.agentDefault:null);log('agent_verified',configOf(previous));
    }
    if(!sameModel(previous.model,target.model)){
      await before();check();log('model_requested',target.model);check();
      await this.client.session.switchModel({sessionID:o.session,model:target.model},this.opts());
      await after({agent:previous.agent,model:target.model});log('model_verified',configOf(previous));
    }
    // Gateway may change its model manifest while switches are in flight.
    // Always re-read at the actual target before the final activity fence.
    if(this.gateway){
      check();const c=await this.catalog(o.project,o.session);check();
      if(!sameConfiguration(c.current,target))throw new ConfigurationError('concurrent_session_change');
      if(gatewayEffortFor(target.model,c)!==plan.gatewayEffort)throw new ConfigurationError('gateway_reasoning_effort_changed');
      log('gateway_verified',{model:target.model,effort:plan.gatewayEffort,source:'group_manifest'});
    }
    // Final activity/settings fence, even for match-only and no-op selections.
    await before();check();
    if(!sameConfiguration(previous,target))throw new ConfigurationError('selection_not_confirmed');
    log('final_verified',target);check();return target;
  }
  async preflight(o) {
    const info=await this.verify(o.project,o.session);
    const active=await this.client.session.active(this.opts());
    if(!active||typeof active!=='object'||Array.isArray(active)||Object.values(active).some(x=>x?.type!=='running'))throw new Error('Unrecognized active session response');
    if(Object.hasOwn(active,o.session))return {status:'queued_busy',provider:providerOf(info)};
    const inbox=await this.client.session.inbox.list({sessionID:o.session},this.opts());
    if(!Array.isArray(inbox))throw new Error('Unrecognized inbox response');
    if(inbox.length)return {status:'queued_busy',provider:providerOf(info)};
    // Re-check the actual destination after awaited active/inbox calls; never choose another session.
    const latest=await this.verify(o.project,o.session);
    return {status:'ready',provider:providerOf(latest)};
  }
  async submit(o) {
    const id=messageId(o);
    const result=await this.client.session.prompt({sessionID:o.session,id,text:o.body,delivery:'queue',metadata:{schedulerOccurrenceId:o.id},resume:true},this.opts());
    if(!matchInbox(result,o,id))throw new Error('Unconfirmed prompt acknowledgement');
    return result.id;
  }
  async execution(o,now) {
    await this.verify(o.project,o.session);
    let cursor; const seen=new Set(), after=[]; let found=false, exhausted=false;
    for(let i=0;i<(this.maxHistoryPages??20);i++) {
      const page=await this.client.message.list(cursor?{sessionID:o.session,cursor,limit:100,order:'desc'}:{sessionID:o.session,limit:100,order:'desc'},this.opts());
      if(!Array.isArray(page.data))return {status:'pending'};
      for(const m of page.data) {
        if(m.id===messageId(o)&&m.type==='user'){found=m.text===o.body; if(!found)return {status:'unknown',reason:'message_content_mismatch'};break;}
        after.push(m);
      }
      if(found)break;
      cursor=page.cursor?.next;
      if(!cursor){exhausted=true;break;}
      if(seen.has(cursor))break;
      seen.add(cursor);
    }
    if(!found){
      const inbox=await this.client.session.inbox.list({sessionID:o.session},this.opts());
      if(Array.isArray(inbox)&&inbox.some(x=>matchInbox(x,o,messageId(o)))) return {status:'pending'};
      return {status:'unknown',reason:exhausted?'delivered_message_not_in_history':'history_page_budget_exhausted'};
    }
    let provider=o.provider||null, observed=null, mismatch=false;
    const expected=o.resolved_selection?JSON.parse(o.resolved_selection):null;
    const withObserved=result=>({...result,...(observed?{observed,mismatch}:{})});
    for(const m of after.reverse()) {
      if(m.type==='user')return withObserved({status:'unknown',reason:'another_user_message'});
      if(m.type==='assistant'){
        provider=providerOf(m)||provider;
        if(expected){const actual=configOf(m);const different=!sameConfiguration(expected,actual);if(!observed||different&&!mismatch)observed=actual;mismatch=mismatch||different;}
      }
      if(m.type==='idle'){
        const err=m.error;
        const classified=executionError(err);
        if(classified==='blocked_usage_limit') {
          const delay=err.retryAfterMs;
          return withObserved({status:'blocked_usage_limit',reason:'provider_limit',provider,retryUntil:typeof delay==='number'&&Number.isFinite(delay)&&delay>0?Math.max(now,(m.time?.created??now)+delay):null});
        }
        if(classified)return withObserved({status:classified,reason:'provider_'+classified,provider});
        return withObserved({status:m.outcome==='succeeded'?(expected&&!observed?'unknown':mismatch?'configuration_mismatch':'succeeded'):m.outcome==='interrupted'?'interrupted':m.outcome==='failed'?'failed':'unknown',reason:expected&&!observed?'selection_execution_not_observed':mismatch?'execution_selection_mismatch':m.outcome||'unrecognized_idle',provider});
      }
    }
    return withObserved(now-(o.updated??o.created??now)>(this.executionDeadlineMs??86400000)?{status:'unknown',reason:'execution_observation_timeout',provider}:{status:'pending',provider});
  }
  async findDelivery(o) {
    await this.verify(o.project,o.session);
    const id=messageId(o),inbox=await this.client.session.inbox.list({sessionID:o.session},this.opts());
    if(Array.isArray(inbox)&&inbox.some(x=>matchInbox(x,o,id)))return id;
    try { const item=await this.client.session.message.get({sessionID:o.session,messageID:id},this.opts()); if(item?.id===id&&item?.type==='user'&&item.text===o.body)return id; }
    catch { /* Absence or failure is not proof of non-delivery. */ }
    return null;
  }
}
