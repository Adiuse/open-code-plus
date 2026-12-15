import { readFile, readdir, realpath } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OpenCode } from '@opencode/client';
import { loadConfig } from '../src/config.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const messageId = o => o.request_id || 'msg_' + o.id; // preserve v1 and reconciled IDs
export class DestinationError extends Error { constructor() { super('Destination is not registered, is ambiguous, or no longer belongs to this project'); this.name = 'DestinationError'; } }
const codeOf = e => e?.status ?? e?.statusCode ?? e?.response?.status;
const tagOf = e => e?._tag ?? e?.name;
export function reasonFor(error) {
  const code = codeOf(error), tag = tagOf(error), m = String(error?.message ?? '');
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
  constructor(account,password, { timeoutMs = 10000, maxListPages = 100, maxHistoryPages = 20, executionDeadlineMs = 24 * 3600000 } = {}) {
    if (!password || password.length < 16) throw new Error('Missing account credential');
    this.account = account; this.timeoutMs = timeoutMs; this.maxListPages = maxListPages;
    this.maxHistoryPages = maxHistoryPages; this.executionDeadlineMs = executionDeadlineMs;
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
            if (typeof s.id==='string' && p.dirs.includes(d) && !s.time?.archived) sessions.set(s.id,{id:s.id,title:s.title||s.id,provider:providerOf(s)});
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
    let provider=o.provider||null;
    for(const m of after.reverse()) {
      if(m.type==='user')return {status:'unknown',reason:'another_user_message'};
      if(m.type==='assistant')provider=providerOf(m)||provider;
      if(m.type==='idle'){
        const err=m.error;
        const classified=executionError(err);
        if(classified==='blocked_usage_limit') {
          const delay=err.retryAfterMs;
          return {status:'blocked_usage_limit',reason:'provider_limit',provider,retryUntil:typeof delay==='number'&&Number.isFinite(delay)&&delay>0?Math.max(now,(m.time?.created??now)+delay):null};
        }
        if(classified)return {status:classified,reason:'provider_'+classified,provider};
        return {status:m.outcome==='succeeded'?'succeeded':m.outcome==='interrupted'?'interrupted':m.outcome==='failed'?'failed':'unknown',reason:m.outcome||'unrecognized_idle',provider};
      }
    }
    return now-(o.updated??o.created??now)>(this.executionDeadlineMs??86400000)?{status:'unknown',reason:'execution_observation_timeout',provider}:{status:'pending',provider};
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
