import {createSignal,createMemo,For,Show,onMount,onCleanup, type JSX} from 'solid-js';
export {css} from './panel-style';

type Account={id:string;name:string;local:boolean;online?:boolean;port?:number};
type Model={providerID:string;id:string;variant?:string};
type Selection={agent:string|null;model:Model|null;policy:'match'|'apply';gatewayEffort?:string};
type Spec={projectId:string;sessionId:string;date:string;time:string;timezone:string;message:string;repeat:string;intervalMinutes:number|null;missedPolicy:string;graceMinutes:number;selection?:Selection|null};
type Schedule={id:string;accountId:string;revision:number;enabled:boolean;spec:Spec;next_due:number|null;pending_count:number;latest_status:string;created:number};
type Occurrence={id:string;schedule_id:string;session:string;project:string;accountId:string;due:number;status:string;reason?:string;attempts:number;failures?:number;execution_status?:string;execution_reason?:string;quota_hold_until?:number;retry_until?:number;request_id?:string;remote_id?:string;selection?:Selection;resolved_selection?:Selection;observed_selection?:Selection;configuration_review_required?:boolean;configuration_reviewed_at?:number;configuration_events?:unknown[]};
type Summary={total:number;active:number;pending:number;nextDue:number|null};
type Cursor={created:number;id:string};
type State={moreSchedules?:boolean;nextScheduleCursor?:Cursor|null;account:{id:string;name:string};schedules:Schedule[];summary:Summary;limits?:{maxMessageBytes:number}};
type History={account:{id:string;name:string};history:Occurrence[];more:boolean};
type Project={id:string;name:string;sessions:{id:string;title:string;provider?:string}[]};
type Catalog={agents:{id:string;name:string;model?:Model|null}[];models:(Model&{name:string;variants:string[];defaultAllowed?:boolean;variantEfforts?:{id:string;effort:string}[]})[];current:{agent?:string;model?:Model};gateway?:{mode:string}};
type Draft={key:string;spec:Spec;revision?:number;uncertain?:boolean};
type Api={accounts:(options?:{signal:AbortSignal})=>Promise<unknown>;rpc:(value:{account:string;op:string;input:unknown},options?:{signal:AbortSignal})=>Promise<unknown>;owner:(value:{op:string;input:unknown},options?:{signal:AbortSignal})=>Promise<unknown>;connect:(code:string,options?:{signal:AbortSignal})=>Promise<unknown>;disconnect:(value:{account:string;forget:boolean},options?:{signal:AbortSignal})=>Promise<unknown>};
type Reply<T>={ok:true;value:T}|{ok:false;error:{kind:string;message:string}};
type Tab='schedules'|'history'|'accounts';
class PanelError extends Error{constructor(readonly kind:string,message:string){super(message);}}
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const modelKey=(m?:Model|null)=>m?JSON.stringify([m.providerID,m.id]):'';
const when=(ms:number|null|undefined,zone?:string)=>{if(ms==null)return '—';try{return new Date(ms).toLocaleString(undefined,{timeZone:zone,dateStyle:'medium',timeStyle:'short'});}catch{return 'Invalid time';}};
const status=(s?:string)=>({delivered:'Delivered',delivery_unknown:'Delivery uncertain',queued_busy:'Waiting for Session',blocked_usage_limit:'Rate limited',blocked_configuration:'Configuration review',blocked_authentication:'Authentication blocked',blocked_destination:'Destination unavailable',blocked_unavailable:'Service unavailable',checking:'Checking Session',configuring:'Configuring',dispatching:'Sending',scheduled:'Scheduled',cancelled:'Cancelled',missed:'Missed',failed:'Failed'} as Record<string,string>)[s??'']??(s?.replaceAll('_',' ')??'Not started');
const tone=(s?:string)=>s==='delivered'||s==='active'?'good':s?.startsWith('blocked')||s==='delivery_unknown'||s==='queued_busy'||s==='missed'?'warn':s==='failed'||s==='revoked'?'bad':'neutral';
const pretty=(s?:Selection|null)=>s?[s.agent??'Current agent',s.model?.id??'Current model',s.model?.variant??'',s.gatewayEffort?'effort '+s.gatewayEffort:''].filter(Boolean).join(' · '):'Current Session settings';
const choice=(s:Spec):Selection=>s.selection??{agent:null,model:null,policy:'match'};
const defaults=(timezone=Intl.DateTimeFormat().resolvedOptions().timeZone):Spec=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(Date.now()+3600000)).map(x=>[x.type,x.value]));return {projectId:'',sessionId:'',date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,timezone,message:'',repeat:'once',intervalMinutes:300,missedPolicy:'catchup',graceMinutes:15};};
const origin=(url?:string|null)=>{try{const u=new URL(url??'');if(u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash)return u.origin;}catch{}return null;};
const option=(value:string,label=value)=>({value,label});
const recurrence=(s:Spec)=>s.repeat==='interval'?'Every '+s.intervalMinutes+' min':({once:'One time',daily:'Daily',weekly:'Weekly'} as Record<string,string>)[s.repeat]??s.repeat;
function Field(p:{label:string;children:JSX.Element;wide?:boolean}){return <label class={p.wide?'sc-wide':''}>{p.label}{p.children}</label>;}
function Select(p:{value:string;options:{value:string;label:string}[];change:(v:string)=>void;disabled?:boolean}){
  const options=createMemo(()=>p.options.some(o=>o.value===p.value)?p.options:[...p.options,{value:p.value,label:p.value+' (unavailable)'}]);
  // Solid may write the select value before async options mount or are replaced.
  // Mark the matching option as selected too so list refresh cannot reset the native widget.
  return <select value={p.value} disabled={p.disabled} onChange={e=>p.change(e.currentTarget.value)}><For each={options()}>{o=><option value={o.value} selected={o.value===p.value}>{o.label}</option>}</For></select>;
}
function Chip(p:{label:string;tone?:string}){return <span class={'sc-chip sc-'+(p.tone??'neutral')}><span class="sc-dot" aria-hidden="true"/>{p.label}</span>;}
function Empty(p:{title:string;message:string;children?:JSX.Element}){return <div class="sc-empty"><h3>{p.title}</h3><p class="sc-muted">{p.message}</p>{p.children}</div>;}
function Metrics(p:{summary:Summary}){return <div class="sc-metrics"><div class="sc-metric"><span class="sc-muted">Active</span><strong>{p.summary.active}</strong></div><div class="sc-metric"><span class="sc-muted">Pending</span><strong>{p.summary.pending}</strong></div><div class="sc-metric"><span class="sc-muted">Saved</span><strong>{p.summary.total}</strong></div></div>;}
export function SchedulerPanel(p:{api:Api;copy:(text:string)=>Promise<void>;currentSession?:()=>{id:string;url:string}|undefined}){
  const controller=new AbortController(),opts={signal:controller.signal};
  const [accounts,setAccounts]=createSignal<Account[]>([]),[active,setActive]=createSignal(''),[state,setState]=createSignal<State|null>(null);
  const [projects,setProjects]=createSignal<Project[]>([]),[serverUrl,setServerUrl]=createSignal<string|null>(null),[drafts,setDrafts]=createSignal<Draft[]>([]),[catalogs,setCatalogs]=createSignal<Record<string,Catalog>>({});
  const [busy,setBusy]=createSignal(false),[notice,setNotice]=createSignal<{message:string;success?:boolean}|null>(null),[tab,setTab]=createSignal<Tab>('schedules');
  const [history,setHistory]=createSignal<History|null>(null),[offset,setOffset]=createSignal(0),[overview,setOverview]=createSignal<Record<string,{summary?:Summary;error?:string;checked:number}>>({});
  const [invitation,setInvitation]=createSignal<{code:string;expires:number}|null>(null),[code,setCode]=createSignal(''),[links,setLinks]=createSignal<{id:string;created:number}[]>([]);
  const [confirm,setConfirm]=createSignal<{label:string;run:()=>Promise<void>;scope:string|null}|null>(null),[filter,setFilter]=createSignal(''),[query,setQuery]=createSignal(''),[checked,setChecked]=createSignal<number|null>(null);
  const saved=new Map<string,Draft[]>();let live=true,epoch=0,polling=false,inviteTimer:ReturnType<typeof setTimeout>|undefined;
  const call=async<T,>(promise:Promise<unknown>):Promise<T>=>{let reply:Reply<T>;try{reply=await promise as Reply<T>;}catch{throw new PanelError('connection','Scheduler IPC unavailable. Check the service and reload Desktop if necessary.');}if(reply?.ok===true)return reply.value;if(reply?.ok===false)throw new PanelError(reply.error.kind,reply.error.message);throw new PanelError('connection','Invalid Scheduler IPC response');};
  const rpc=<T,>(id:string,op:string,input:unknown={})=>call<T>(p.api.rpc({account:id,op,input},opts));
  const owner=<T,>(op:string,input:unknown={})=>call<T>(p.api.owner({op,input},opts));
  const warn=(message:string)=>setNotice({message});const success=(message:string)=>setNotice({message,success:true});
  const clearInvite=()=>{clearTimeout(inviteTimer);setInvitation(null);};
  onCleanup(()=>{live=false;++epoch;controller.abort();clearTimeout(inviteTimer);saved.clear();});
  function clearSnapshot(){setState(null);setHistory(null);setProjects([]);setServerUrl(null);setCatalogs({});setChecked(null);}
  function forgetDrafts(id:string){saved.delete(id);if(active()===id)setDrafts([]);}
  function fail(e:unknown,id?:string){
    if(!live)return;const kind=e instanceof PanelError?e.kind:'validation';warn(e instanceof Error?e.message:'Scheduler operation failed');
    if(id&&(kind==='connection'||kind==='authorization')){
      setOverview(v=>({...v,[id]:{error:kind==='authorization'?'Access revoked':'Connection unavailable',checked:Date.now()}}));
      if(kind==='authorization')forgetDrafts(id);
      // Transport failures are not proof of revocation or of a failed mutation. Keep drafts quarantined.
      if(active()===id)clearSnapshot();
    }
  }
  async function exclusive(fn:()=>Promise<void>,id?:string){if(busy()||!live)return;++epoch;setBusy(true);setNotice(null);setConfirm(null);
    try{await fn();}catch(e){fail(e,id);}finally{if(live)setBusy(false);}}
  const run=(fn:()=>Promise<void>)=>void exclusive(fn,active()||undefined);
  const requireConfirm=(label:string,run:()=>Promise<void>,scope:string|null=active())=>{++epoch;setConfirm({label,run,scope});};
  function validAccountResponse(id:string,r:{account:{id:string}}){if(r?.account?.id!==id)throw new PanelError('connection','Invalid account response');}
  function validateState(id:string,r:State){validAccountResponse(id,r);if(!Array.isArray(r.schedules)||r.schedules.some(s=>s.accountId!==id)||!r.summary)throw new PanelError('connection','Invalid account data');}
  function markOnline(id:string,name:string,summary:Summary){
    setOverview(v=>({...v,[id]:{summary,checked:Date.now()}}));setAccounts(v=>v.map(a=>a.id===id?{...a,name,online:true}:a));
  }
  async function fetchState(id:string,after?:Cursor|null){const r=await rpc<State>(id,'state',{scheduleLimit:5,includeHistory:false,newestFirst:true,...(after?{scheduleCursor:after}:{})});validateState(id,r);return r;}
  function applyState(id:string,r:State,append=false){if(!live||active()!==id)return;setState(old=>{const previous=new Map((old?.schedules??[]).map(s=>[s.id,s]));const merged=r.schedules.map(s=>{const prior=previous.get(s.id);return prior&&JSON.stringify(prior)===JSON.stringify(s)?prior:s;});return {...r,schedules:append&&old?[...old.schedules,...merged.filter(s=>!previous.has(s.id))]:merged};});markOnline(id,r.account.name,r.summary);setChecked(Date.now());}
  async function loadProjects(id:string){setProjects([]);setServerUrl(null);setCatalogs({});try{const r=await rpc<{projects:Project[];warnings:string[];serverUrl:string|null}>(id,'sessions');if(live&&active()===id){setProjects(r.projects);setServerUrl(r.serverUrl);if(r.warnings?.length)warn(r.warnings.join(' · '));}}catch(e){if(e instanceof PanelError&&(e.kind==='connection'||e.kind==='authorization'))throw e;warn('Session discovery failed. Refresh after checking the project and server.');}}
  async function refresh(id=active(),sessions=true){if(!id)return;const r=await fetchState(id);applyState(id,r);if(sessions)await loadProjects(id);if(tab()==='history')await loadHistory(id);}
  async function loadHistory(id=active(),page=offset()){const r=await rpc<History>(id,'history',{offset:page});validAccountResponse(id,r);if(!Array.isArray(r.history)||r.history.some(o=>o.accountId!==id))throw new PanelError('connection','Invalid account history');if(live&&active()===id){setHistory(r);setOffset(page);}}
  async function switchTo(id:string){
    if(active())saved.set(active(),clone(drafts()));setActive(id);clearSnapshot();setDrafts(clone(saved.get(id)??[]));setOffset(0);setConfirm(null);setFilter('');setQuery('');
    if(id)try{await refresh(id);}catch(e){fail(e,id);}
  }
  async function listAccounts(){const a=await call<Account[]>(p.api.accounts(opts));if(!live)return;setAccounts(a);const old=active();if(!old||!a.some(x=>x.id===old)){if(old)forgetDrafts(old);await switchTo(a.find(x=>x.local)?.id??a[0]?.id??'');return true;}return false;}
  async function allOverview(){
    const list=accounts();for(let i=0;i<list.length;i+=3){await Promise.all(list.slice(i,i+3).map(async a=>{try{const v=await rpc<{account:{id:string;name:string};summary:Summary}>(a.id,'overview',{summaryOnly:true});validAccountResponse(a.id,v);if(live)markOnline(a.id,v.account.name,v.summary);}catch(e){if(live){const revoked=e instanceof PanelError&&e.kind==='authorization';setOverview(v=>({...v,[a.id]:{error:revoked?'Access revoked':'Connection unavailable',checked:Date.now()}}));if(revoked)forgetDrafts(a.id);if(active()===a.id)clearSnapshot();}}}));}
  }
  onMount(()=>void exclusive(async()=>{await listAccounts();}));
  // Read-only polling must never disable the Composer or the editor, and stale responses cannot overwrite a user action.
  const poll=setInterval(async()=>{
    const id=active(),stamp=epoch;if(!live||polling||busy()||confirm()||!id)return;polling=true;
    const valid=()=>live&&stamp===epoch&&active()===id&&!busy()&&!confirm();
    try{
      const snapshot=state();
      if(snapshot&&tab()==='schedules'&&!drafts().length&&snapshot.schedules.length<=5){const r=await fetchState(id);if(valid()&&!drafts().length&&tab()==='schedules')applyState(id,r);}
      else{const r=await rpc<{account:{id:string;name:string};summary:Summary}>(id,'overview',{summaryOnly:true});validAccountResponse(id,r);if(valid()){markOnline(id,r.account.name,r.summary);setState(old=>old?{...old,summary:r.summary}:old);}}
    }catch(e){if(valid())fail(e,id);}finally{polling=false;}
  },20000);onCleanup(()=>clearInterval(poll));
  const currentTarget=createMemo(()=>{const remote=origin(serverUrl());if(!remote)return null;const s=p.currentSession?.();if(!s||origin(s.url)!==remote)return null;const matches=projects().filter(x=>x.sessions.some(v=>v.id===s.id));if(matches.length!==1)return null;return {projectId:matches[0].id,sessionId:s.id};});
  const sessionTitle=(project:string,session:string)=>projects().find(x=>x.id===project)?.sessions.find(x=>x.id===session)?.title??session;
  function add(spec?:Spec){
    ++epoch;let next=defaults(spec?.timezone);if(spec)next={...clone(spec),date:next.date,time:next.time};else if(currentTarget())next={...next,...currentTarget()!};
    const key='new-'+crypto.randomUUID();setDrafts(v=>[{key,spec:next},...v]);setTab('schedules');
    if(next.projectId&&next.sessionId)run(()=>loadCatalog(active(),next));
  }
  function edit(row:Schedule){++epoch;setDrafts(v=>[{key:row.id,spec:clone(row.spec),revision:row.revision},...v.filter(d=>d.key!==row.id)]);run(()=>loadCatalog(active(),row.spec));}
  function patch(key:string,spec:Spec){++epoch;setDrafts(v=>v.map(d=>d.key===key?{...d,spec}:d));}
  function discard(key:string){++epoch;setDrafts(v=>v.filter(d=>d.key!==key));}
  async function loadCatalog(id:string,spec:Spec){
    const key=JSON.stringify([spec.projectId,spec.sessionId]);if(!spec.projectId||!spec.sessionId)return;
    setCatalogs(v=>{const next={...v};delete next[key];return next;});const result=await rpc<Catalog>(id,'options',{project:spec.projectId,session:spec.sessionId});
    if(live&&active()===id)setCatalogs(v=>({...v,[key]:result}));
  }
  async function save(d:Draft){
    const id=active();
    try{await rpc(id,d.revision?'replace':'create',d.revision?{id:d.key,revision:d.revision,spec:d.spec}:{spec:d.spec,creationId:d.key.slice(4)});}
    catch(e){if(e instanceof PanelError&&e.kind==='connection'){setDrafts(v=>v.map(x=>x.key===d.key?{...x,uncertain:true}:x));throw new PanelError('connection','Save outcome unknown. Refresh the same account and retry this unchanged draft or check the saved schedule. Do not create a replacement.');}throw e;}
    discard(d.key);success('Schedule saved.');await refresh(id,false);
  }
  async function action(op:string,input:unknown){const id=active();await rpc(id,op,input);success('Schedule updated.');await refresh(id,false);}
  async function disconnect(id:string,forget:boolean){
    await call(p.api.disconnect({account:id,forget},opts));forgetDrafts(id);setOverview(v=>{const n={...v};delete n[id];return n;});if(active()===id){setActive('');setDrafts([]);clearSnapshot();}await listAccounts();success(forget?'Local connection forgotten.':'Connection revoked. Stored schedules continue.');
  }
  const visibleSchedules=createMemo(()=>{const text=query().trim().toLowerCase();return (state()?.schedules??[]).filter(s=>(!filter()||(filter()==='active'?s.enabled:!s.enabled))&&(!text||[s.spec.projectId,s.spec.sessionId,sessionTitle(s.spec.projectId,s.spec.sessionId),s.spec.message,pretty(s.spec.selection)].some(v=>v.toLowerCase().includes(text))));});
  const editor=(d:()=>Draft)=><Editor draft={d()} projects={projects()} catalog={catalogs()[JSON.stringify([d().spec.projectId,d().spec.sessionId])]} maxMessageBytes={state()?.limits?.maxMessageBytes??65536} update={v=>patch(d().key,v)} load={spec=>run(()=>loadCatalog(active(),spec??d().spec))} save={()=>run(()=>save(clone(d())))} discard={()=>requireConfirm('Discard this unsaved draft?',async()=>{discard(d().key);})} busy={busy()}/>;
  const selectTab=(value:Tab)=>{++epoch;setTab(value);if(value==='history'&&state())run(()=>loadHistory());};
  return <div class="ocs-native">
    <header class="sc-header">
      <div class="sc-row sc-between"><h2>Session Scheduler</h2><Chip label={state()?'Connected':active()&&overview()[active()]?.summary?'Reachable · refresh':active()?'Not connected':'No account'} tone={state()?'good':'neutral'}/></div>
      <fieldset disabled={busy()||!!confirm()}><div class="sc-account"><Field label="Destination account"><Select value={active()} options={[option('','Choose account'),...accounts().map(a=>option(a.id,(a.name===a.id?a.id:a.name+' · '+a.id)+(a.local?' (local)':'')))]} change={id=>void exclusive(()=>switchTo(id))}/></Field></div></fieldset>
      <div class="sc-row sc-between"><span class="sc-muted">{accounts().length} {accounts().length===1?'account':'accounts'} available</span><button class="sc-link" disabled={busy()||!!confirm()} onClick={()=>selectTab('accounts')}>+ Connect account</button></div>
      <div class="sc-row sc-between"><p class="sc-progress" role="status">{busy()?'Communicating with Scheduler…':checked()?'Updated '+when(checked()):' '}</p><button class="sc-link" disabled={busy()||!!confirm()} onClick={()=>void exclusive(async()=>{const switched=await listAccounts();if(!switched)await refresh();},active()||undefined)}>Refresh</button></div>
      <nav class="sc-tabs" aria-label="Scheduler sections"><For each={['schedules','history','accounts'] as Tab[]}>{v=><button type="button" aria-pressed={tab()===v} disabled={busy()||!!confirm()} onClick={()=>selectTab(v)}>{v==='schedules'?'Schedules':v==='history'?'History':'Accounts'}</button>}</For></nav>
      <Show when={notice()}>{n=><div class={'sc-notice '+(n().success?'sc-success':'')} role={n().success?'status':'alert'}><div class="sc-row"><span class="sc-grow">{n().message}</span><button aria-label="Dismiss message" class="sc-link" onClick={()=>setNotice(null)}>×</button></div></div>}</Show>
      <Show when={confirm()}>{c=><div class="sc-confirm" role="alertdialog" aria-label="Confirm Scheduler action" onKeyDown={e=>{if(e.key==='Escape')setConfirm(null);}}><p>{c().label}</p><div class="sc-row"><button ref={el=>queueMicrotask(()=>el.focus())} onClick={()=>setConfirm(null)}>Cancel</button><button class="sc-primary" onClick={()=>void exclusive(c().run,c().scope??undefined)}>Confirm</button></div></div>}</Show>
    </header>
    <main class="sc-body"><fieldset disabled={busy()||!!confirm()}>
      <Show when={tab()==='accounts'}>
        <div class="sc-section-title"><h3>Connected account services</h3><button onClick={()=>void exclusive(allOverview)}>Refresh all accounts</button></div>
        <Show when={!accounts().length}><Empty title="No account discovered" message="Start the Scheduler as your Linux user and configure accountId once."/></Show>
        <For each={accounts()}>{a=><article class="sc-card"><div class="sc-row sc-between"><div class="sc-grow"><h3>{a.name}</h3><p class="sc-mono sc-muted">{a.id} · {a.local?'Local owner':'Linked account'}</p></div><Chip label={overview()[a.id]?.error??(overview()[a.id]?.summary?'Connected':a.online===false?'Unavailable':'Not checked')} tone={overview()[a.id]?.summary?'good':'neutral'}/></div>
          <Show when={overview()[a.id]?.summary}>{v=><><Metrics summary={v()}/><p class="sc-muted">Next: {when(v().nextDue)}</p></>}</Show>
          <div class="sc-row"><button class="sc-primary" onClick={()=>void exclusive(async()=>{setTab('schedules');await switchTo(a.id);})}>Manage schedules</button><Show when={!a.local}><button onClick={()=>requireConfirm('Revoke access and remove '+a.id+'? Its saved schedules continue.',()=>disconnect(a.id,false),a.id)}>Disconnect</button><button class="sc-danger" onClick={()=>requireConfirm('Forget the local key for '+a.id+' only? Revoke access separately in the owning account.',()=>disconnect(a.id,true),a.id)}>Forget key</button></Show></div>
        </article>}</For>
        <section class="sc-card"><h3>Connect another Linux account</h3><p class="sc-muted">Only the local owner and explicitly linked Scheduler accounts appear here. Get a private, one-use invitation from the other account’s Desktop, or run the owner CLI in that Linux account. No recurring token entry.</p><Field label="One-time invitation"><input type="password" maxlength="256" autocomplete="off" value={code()} onInput={e=>setCode(e.currentTarget.value)}/></Field>
          <button class="sc-primary" disabled={!code().trim()} onClick={()=>void exclusive(async()=>{const value=code();setCode('');try{const a=await call<Account>(p.api.connect(value,opts));await listAccounts();setTab('schedules');await switchTo(a.id);}catch(e){await listAccounts();throw e;}})}>Connect account</button></section>
        <Show when={accounts().some(a=>a.local)}><section class="sc-card"><h3>Authorize access to your local account</h3><p class="sc-muted">The invited Desktop can manage scheduling and read saved messages for this Linux account only.</p><div class="sc-row"><button onClick={()=>void exclusive(async()=>{clearInvite();const v=await owner<{code:string;expires:number}>('invite');if(!live)return;setInvitation(v);inviteTimer=setTimeout(clearInvite,Math.max(0,v.expires-Date.now()));})}>Create invitation</button><button onClick={()=>void exclusive(async()=>{await owner('cancelInvites');clearInvite();success('Unused invitations cancelled.');})}>Cancel unused invitations</button></div>
          <Show when={invitation()}>{v=><><Field label="Private one-use code (5 min)"><input readOnly value={v().code} onFocus={e=>e.currentTarget.select()}/></Field><div class="sc-row"><button onClick={()=>void exclusive(async()=>{await p.copy(v().code);success('Invitation copied. Share privately with the intended user.');})}>Copy one-time code</button><button onClick={clearInvite}>Hide code</button></div></>}</Show>
          <button onClick={()=>void exclusive(async()=>{setLinks((await owner<{links:{id:string;created:number}[]}>('links')).links);})}>Manage granted Desktop access</button>
          <For each={links()}>{l=><div class="sc-row sc-between"><span class="sc-mono">{l.id.slice(0,12)}… · {when(l.created)}</span><button class="sc-danger" onClick={()=>requireConfirm('Revoke this Desktop connection? Existing schedules continue.',async()=>{await owner('revoke',{id:l.id});setLinks((await owner<{links:{id:string;created:number}[]}>('links')).links);},null)}>Revoke</button></div>}</For></section></Show>
      </Show>
      <Show when={tab()!=='accounts'}>
        <Show when={state()} fallback={<Empty title={active()?'Account not connected':'Choose an account'} message={active()?'Check the Scheduler background service and refresh. Unsaved drafts are hidden until the account is verified again.':'Connect your Scheduler account in Accounts.'}><button class="sc-primary" onClick={()=>active()?run(()=>refresh()):selectTab('accounts')}>{active()?'Reconnect / refresh':'Manage accounts'}</button></Empty>}>{s=><>
          <Show when={tab()==='schedules'}>
            <Metrics summary={s().summary}/>
            <div class="sc-row sc-between"><p class="sc-muted">Next due: {when(s().summary.nextDue)}</p><button class="sc-primary" onClick={()=>add()}>+ Add schedule</button></div>
            <Show when={currentTarget()}><p class="sc-muted">New schedules start with the currently open Session on this verified server.</p></Show>
            <Show when={!projects().length}><p role="alert" class="sc-notice">No verified projects/sessions available. Register the existing project under this account and refresh; other accounts’ sessions are never substituted.</p></Show>
            <Show when={drafts().length}><div class="sc-section"><h3>Unsaved drafts ({drafts().length})</h3><For each={drafts().map(d=>d.key)}>{key=><Show when={drafts().find(d=>d.key===key)}>{d=><article class="sc-card sc-editor"><div class="sc-row sc-between"><h3>{d().revision?'Edit schedule':'New schedule'}</h3><Chip label={d().uncertain?'Save uncertain':'Draft'} tone="warn"/></div>{editor(d)}</article>}</Show>}</For><button class="sc-add" onClick={()=>add()}>+ Add schedule</button></div></Show>
            <div class="sc-section">
              <div class="sc-section-title"><h3>Saved schedules</h3><button class="sc-link" onClick={()=>requireConfirm('Copy all schedule settings from this account, including message text? No credentials are included.',async()=>{
                const id=active(),records:Schedule[]=[];let cursor:Cursor|null|undefined=null,bytes=0;const encoder=new TextEncoder(),limit=8*1024*1024;do{const page=await fetchState(id,cursor);bytes+=encoder.encode(JSON.stringify(page.schedules)).length;if(bytes>limit)throw new PanelError('validation','Export exceeds the 8 MiB clipboard safety budget.');records.push(...page.schedules);const next=page.nextScheduleCursor;if(next&&cursor&&(next.created>cursor.created||(next.created===cursor.created&&next.id>=cursor.id)))throw new PanelError('connection','Invalid schedule cursor');cursor=next;}while(cursor);const output=JSON.stringify({accountId:id,schedules:records.map(r=>({enabled:r.enabled,...r.spec}))},null,2);if(encoder.encode(output).length>limit)throw new PanelError('validation','Export exceeds the 8 MiB clipboard safety budget.');await p.copy(output);success('Account settings copied.');
              })}>Export settings</button></div>
              <Show when={s().schedules.length}><div class="sc-grid"><Field label="Search loaded schedules"><input placeholder="Session or message" value={query()} onInput={e=>{++epoch;setQuery(e.currentTarget.value);}}/></Field><Field label="Filter"><Select value={filter()} options={[option('','All'),option('active','Enabled'),option('paused','Paused')]} change={v=>{++epoch;setFilter(v);}}/></Field></div></Show>
              <Show when={!s().schedules.length}><Empty title="No saved schedules" message="Create a message, choose a Session, then set the delivery time."/></Show>
              <Show when={s().schedules.length>0&&!visibleSchedules().length}><Empty title="No matching schedules" message="Clear the filters or load the next page."/></Show>
              <For each={visibleSchedules()}>{row=><article class="sc-card"><div class="sc-row sc-between"><div class="sc-grow"><h3>{sessionTitle(row.spec.projectId,row.spec.sessionId)}</h3><p class="sc-mono sc-muted">{row.spec.projectId} / {row.spec.sessionId}</p></div><Chip label={row.enabled?'Enabled':'Paused'} tone={row.enabled?'good':'neutral'}/></div>
                <div class="sc-row"><Chip label={status(row.latest_status)} tone={tone(row.latest_status)}/><span class="sc-muted">{recurrence(row.spec)} · {row.pending_count} pending</span></div>
                <p><strong>{when(row.next_due,row.spec.timezone)}</strong><span class="sc-muted"> · {row.spec.timezone}</span></p><p class="sc-muted">{pretty(row.spec.selection)} · {row.spec.selection?.policy??'inherit'}</p>
                <div class="sc-preview">{row.spec.message}</div><details class="sc-details"><summary>Full message and schedule settings</summary><p class="sc-preview-full">{row.spec.message}</p><p class="sc-muted">{row.spec.date} {row.spec.time} · {row.spec.missedPolicy}</p></details>
                <div class="sc-row"><button onClick={()=>edit(row)} disabled={drafts().some(d=>d.key===row.id)}>Edit</button><button onClick={()=>run(()=>action('setEnabled',{id:row.id,revision:row.revision,enabled:!row.enabled}))}>{row.enabled?'Pause':'Enable'}</button><button onClick={()=>add(row.spec)}>Copy settings</button><span class="sc-grow"/><button class="sc-danger sc-quiet" onClick={()=>requireConfirm('Delete this schedule and cancel unsent occurrences? Changes to Session settings are not reverted.',async()=>{await action('remove',{id:row.id,revision:row.revision});discard(row.id);})}>Delete</button></div>
              </article>}</For>
              <Show when={s().schedules.length}><div class="sc-row sc-between"><p class="sc-muted">Loaded {s().schedules.length} of {s().summary.total} · newest first</p><Show when={s().nextScheduleCursor}><button onClick={()=>run(async()=>{const id=active(),next=await fetchState(id,s().nextScheduleCursor);applyState(id,next,true);})}>Load more</button></Show></div></Show>
            </div>
          </Show>
          <Show when={tab()==='history'}>
            <div class="sc-section-title"><h3>Delivery history</h3><button onClick={()=>run(()=>loadHistory())}>Refresh history</button></div>
            <Show when={history()} fallback={<p class="sc-muted">Loading history…</p>}>{h=><>
              <Show when={!h().history.length}><Empty title="No delivery history" message="Occurrences will appear as Scheduler processes them."/></Show>
              <For each={h().history}>{o=><HistoryCard occurrence={o} title={sessionTitle(o.project,o.session)} action={(actionName,label)=>requireConfirm(label+'? Delivered or uncertain messages will not be replayed.',()=>action('resolve',{id:o.id,action:actionName}))}/>}</For>
              <div class="sc-row sc-between"><button disabled={offset()===0} onClick={()=>run(()=>loadHistory(active(),Math.max(0,offset()-100)))}>Previous</button><p class="sc-muted">Page {offset()/100+1}</p><button disabled={!h().more} onClick={()=>run(()=>loadHistory(active(),offset()+100))}>Next</button></div>
            </>}</Show>
          </Show>
        </>}</Show>
      </Show>
    </fieldset></main>
  </div>;
}

function Editor(p:{draft:Draft;projects:Project[];catalog?:Catalog;maxMessageBytes:number;update:(s:Spec)=>void;load:(spec?:Spec)=>void;save:()=>void;discard:()=>void;busy:boolean}){
  const spec=()=>p.draft.spec,c=()=>p.catalog,m=()=>c()?.models.find(m=>modelKey(m)===modelKey(choice(spec()).model));
  const patch=(value:Partial<Spec>)=>{if(!p.draft.uncertain)p.update({...spec(),...value});};
  const select=(value:Partial<Selection>,resetEffort=false)=>{const s={...choice(spec()),...value};if(resetEffort)delete s.gatewayEffort;patch({selection:s});};
  const sessions=()=>p.projects.find(project=>project.id===spec().projectId)?.sessions??[];
  const valid=()=>p.projects.some(project=>project.id===spec().projectId)&&sessions().some(s=>s.id===spec().sessionId);
  const agents=()=>c()?.agents.filter(a=>a.id===c()?.current.agent||!a.model||a.model.providerID===c()?.current.model?.providerID)??[];
  const explicitValid=()=>{const q=choice(spec());return (!q.agent&&!q.model)||!!c()&&(!q.agent||agents().some(a=>a.id===q.agent))&&(!q.model||!!m()&&(q.model.variant?m()!.variants.includes(q.model.variant):m()!.defaultAllowed!==false));};
  const length=()=>new TextEncoder().encode(spec().message).length;
  const timezoneValid=()=>{try{new Intl.DateTimeFormat('en',{timeZone:spec().timezone});return !!spec().timezone;}catch{return false;}};
  const inputValid=()=>!!spec().date&&!!spec().time&&timezoneValid()&&spec().message.trim().length>0&&length()<=p.maxMessageBytes&&(spec().repeat!=='interval'||Number.isInteger(spec().intervalMinutes)&&spec().intervalMinutes!>=5&&spec().intervalMinutes!<=525600)&&Number.isInteger(spec().graceMinutes)&&spec().graceMinutes>=1&&spec().graceMinutes<=1440;
  const changeDestination=(projectId:string,sessionId:string)=>{patch({projectId,sessionId,selection:null});if(projectId&&sessionId)p.load({...spec(),projectId,sessionId,selection:null});};
  return <div class="sc-stack">
    <Show when={p.draft.uncertain}><p role="alert" class="sc-notice">The previous save may already have succeeded. Changes are locked to preserve the same request identity. Retry unchanged; discard only after reviewing the account's saved schedules.</p></Show>
    <fieldset disabled={!!p.draft.uncertain}>
      <div class="sc-grid"><Field label="Project" wide><Select value={spec().projectId} options={[option('','Choose project'),...p.projects.map(x=>option(x.id,x.name))]} change={v=>changeDestination(v,'')}/></Field>
        <Field label="Session" wide><Select value={spec().sessionId} disabled={!spec().projectId} options={[option('','Choose Session'),...sessions().map(s=>option(s.id,s.title+' · '+s.id))]} change={v=>changeDestination(spec().projectId,v)}/></Field>
        <Field label="Date"><input type="date" value={spec().date} onInput={e=>patch({date:e.currentTarget.value})}/></Field>
        <Field label="Time"><input type="time" value={spec().time} onInput={e=>patch({time:e.currentTarget.value})}/></Field>
        <Field label="Timezone (IANA)"><input aria-invalid={!timezoneValid()} value={spec().timezone} onInput={e=>patch({timezone:e.currentTarget.value})}/></Field>
        <Field label="Recurrence"><Select value={spec().repeat} options={[option('once','Once'),option('interval','Interval'),option('daily','Daily'),option('weekly','Weekly')]} change={v=>patch({repeat:v})}/></Field>
        <Show when={spec().repeat==='interval'}><Field label="Interval minutes" wide><input type="number" min="5" max="525600" value={spec().intervalMinutes??300} onInput={e=>patch({intervalMinutes:Number(e.currentTarget.value)})}/></Field></Show>
        <Field label="Message" wide><textarea placeholder="Message to send to this Session…" value={spec().message} onInput={e=>patch({message:e.currentTarget.value})}/><span class={'sc-small '+(length()>p.maxMessageBytes?'sc-bad':'sc-muted')}>{length().toLocaleString()} / {p.maxMessageBytes.toLocaleString()} bytes</span></Field>
      </div>
      <div class="sc-section sc-divider"><div class="sc-section-title"><h3>Execution settings</h3><button disabled={!valid()||p.busy} onClick={()=>p.load()}>Load live options</button></div>
        <p class="sc-muted">{c()?.gateway?.mode==='manifest'?'Sub2API Plus verified Gateway options':c()?'OpenCode options; Gateway verification not enabled':'Select a Session to load available options.'}</p>
        <div class="sc-grid">
          <Field label="Agent / mode"><Select disabled={!c()} value={choice(spec()).agent??''} options={[option('','Current'+(c()?.current.agent?' · '+c()?.current.agent:'')),...agents().map(a=>option(a.id,a.name))]} change={v=>select({agent:v||null})}/></Field>
          <Field label="Model"><Select disabled={!c()} value={modelKey(choice(spec()).model)} options={[option('','Current'+(c()?.current.model?' · '+c()?.current.model?.id:'')),...(c()?.models??[]).map(a=>option(modelKey(a),a.name))]} change={v=>{const model=c()?.models.find(a=>modelKey(a)===v);select({model:model?{providerID:model.providerID,id:model.id}:null},true);}}/></Field>
          <Field label="Reasoning variant"><Select disabled={!m()} value={choice(spec()).model?.variant??''} options={[option('',m()?.defaultAllowed===false?'Choose verified variant':'Model default'),...(m()?.variants??[]).map(v=>option(v,v+(m()?.variantEfforts?.find(e=>e.id===v)?' · '+m()?.variantEfforts?.find(e=>e.id===v)?.effort:'')))]} change={v=>{const model=choice(spec()).model;if(model)select({model:{providerID:model.providerID,id:model.id,...(v?{variant:v}:{})}},true);}}/></Field>
          <Field label="Activity policy"><Select value={choice(spec()).policy} options={[option('match','Require settings to match'),option('apply','Apply only when idle')]} change={v=>select({policy:v as Selection['policy']})}/></Field>
        </div>
        <Show when={choice(spec()).policy==='apply'}><p class="sc-notice">May change Session settings while idle. Concurrent user activity blocks dispatch where detected; applied settings are not automatically reverted.</p></Show>
      </div>
      <details class="sc-details"><summary>Missed occurrence policy</summary><div class="sc-grid"><Field label="Missed occurrence"><Select value={spec().missedPolicy} options={[option('skip','Skip'),option('catchup','Catch up latest')]} change={v=>patch({missedPolicy:v})}/></Field><Show when={spec().missedPolicy==='catchup'}><Field label="Grace minutes"><input type="number" min="1" max="1440" value={spec().graceMinutes} onInput={e=>patch({graceMinutes:Number(e.currentTarget.value)})}/></Field></Show></div></details>
    </fieldset>
    <div class="sc-row sc-between sc-divider"><button onClick={p.discard}>Discard draft</button><button class="sc-primary" disabled={!p.draft.uncertain&&(!valid()||!inputValid()||!explicitValid())} onClick={p.save}>{p.draft.uncertain?'Retry unchanged save':'Save schedule'}</button></div>
  </div>;
}

function HistoryCard(p:{occurrence:Occurrence;title:string;action:(action:string,label:string)=>void}){
  const o=p.occurrence;return <article class="sc-card"><div class="sc-row sc-between"><h3>{p.title}</h3><Chip label={status(o.status)} tone={tone(o.status)}/></div><p class="sc-muted">{when(o.due)} · {o.project}</p><Show when={o.execution_status}><div class="sc-row"><span class="sc-muted">Model outcome</span><Chip label={status(o.execution_status)} tone={tone(o.execution_status)}/></div></Show><Show when={o.reason||o.execution_reason}><p class="sc-muted">{[o.reason,o.execution_reason].filter(Boolean).join(' · ')}</p></Show>
    <details class="sc-details"><summary>Delivery evidence</summary><div class="sc-stack"><p>Account: {o.accountId} · Attempts: {o.attempts} · Failures: {o.failures??0}</p><p class="sc-mono">Occurrence: {o.id}</p><p class="sc-mono">Request: {o.request_id??'—'} · Message: {o.remote_id??'—'}</p><p>Quota review: {when(o.retry_until)} · Configuration reviewed: {when(o.configuration_reviewed_at)}</p><p>Requested: {pretty(o.selection)} · Resolved: {o.resolved_selection?pretty(o.resolved_selection):'—'} · Observed: {o.observed_selection?pretty(o.observed_selection):'—'}</p><Show when={o.configuration_events?.length}><pre>{JSON.stringify(o.configuration_events,null,2)}</pre></Show></div></details>
    <div class="sc-row"><For each={[
      {show:o.configuration_review_required&&o.execution_status!=='pending',action:'ack_configuration',label:'Acknowledge configuration review'},
      {show:(o.status==='delivered'&&o.execution_status==='blocked_usage_limit')||!!(o.quota_hold_until&&o.quota_hold_until>Date.now()),action:'release',label:'Confirm quota reset'},
      {show:['blocked_authentication','blocked_destination','blocked_unavailable','blocked_usage_limit','blocked_configuration'].includes(o.status),action:'retry',label:'Review and retry unsent occurrence'},
      {show:['delivery_unknown','blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','blocked_configuration','queued_busy','scheduled','checking'].includes(o.status),action:'abandon',label:'Abandon occurrence (no resend)'}
    ].filter(a=>a.show)}>{a=><button onClick={()=>p.action(a.action,a.label)}>{a.label}</button>}</For></div></article>;
}
