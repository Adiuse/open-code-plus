import {createSignal,createMemo,For,Show,onMount,onCleanup, type JSX} from 'solid-js';

type Account={id:string;name:string;local:boolean;online?:boolean;port?:number};
type Model={providerID:string;id:string;variant?:string};
type Selection={agent:string|null;model:Model|null;policy:'match'|'apply';gatewayEffort?:string};
type Spec={projectId:string;sessionId:string;date:string;time:string;timezone:string;message:string;repeat:string;intervalMinutes:number|null;missedPolicy:string;graceMinutes:number;selection?:Selection|null};
type Schedule={id:string;accountId:string;revision:number;enabled:boolean;spec:Spec;next_due:number|null;pending_count:number;latest_status:string};
type Occurrence={id:string;schedule_id:string;session:string;project:string;accountId:string;due:number;status:string;reason?:string;attempts:number;failures?:number;execution_status?:string;execution_reason?:string;quota_hold_until?:number;retry_until?:number;request_id?:string;remote_id?:string;selection?:Selection;resolved_selection?:Selection;observed_selection?:Selection;configuration_review_required?:boolean;configuration_reviewed_at?:number;configuration_events?:unknown[]};
type State={moreSchedules?:boolean;account:{id:string;name:string};schedules:Schedule[];history:Occurrence[]};
type Project={id:string;name:string;sessions:{id:string;title:string;provider?:string}[]};
type Catalog={agents:{id:string;name:string}[];models:(Model&{name:string;variants:string[];defaultAllowed?:boolean;variantEfforts?:{id:string;effort:string}[]})[];current:{agent?:string;model?:Model};gateway?:{mode:string}};
type Draft={key:string;spec:Spec;revision?:number};
type Api={accounts:(options?:{signal:AbortSignal})=>Promise<unknown>;rpc:(value:{account:string;op:string;input:unknown},options?:{signal:AbortSignal})=>Promise<unknown>;owner:(value:{op:string;input:unknown},options?:{signal:AbortSignal})=>Promise<unknown>;connect:(code:string,options?:{signal:AbortSignal})=>Promise<unknown>;disconnect:(value:{account:string;forget:boolean},options?:{signal:AbortSignal})=>Promise<unknown>};
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v));
const modelKey=(m?:Model|null)=>m?JSON.stringify([m.providerID,m.id]):'';
const when=(ms:number|null|undefined,zone?:string)=>ms==null?'—':new Date(ms).toLocaleString(undefined,{timeZone:zone,dateStyle:'medium',timeStyle:'short'});
const status=(s?:string)=>s?.replaceAll('_',' ')??'Not started';
const pretty=(s?:Selection)=>s?[s.agent??'Current agent',s.model?.id??'Current model',s.model?.variant??'',s.gatewayEffort??''].filter(Boolean).join(' · '):'Current Session settings';
const choice=(s:Spec):Selection=>s.selection??{agent:null,model:null,policy:'match'};
const defaults=():Spec=>{const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(Date.now()+3600000)).map(x=>[x.type,x.value]));return {projectId:'',sessionId:'',date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute,timezone,message:'',repeat:'once',intervalMinutes:300,missedPolicy:'catchup',graceMinutes:15};};
export const css=`
.ocs-native{font:inherit;color:inherit;max-width:920px;margin:auto;padding:16px;box-sizing:border-box;overflow:auto;height:100%;line-height:1.55}.ocs-native *{box-sizing:border-box}.ocs-native h2{font-size:18px;font-weight:650;margin:0}.ocs-native h3{font-size:14px;font-weight:650;margin:12px 0 6px}.ocs-native p{margin:6px 0;overflow-wrap:anywhere}.ocs-native section,.ocs-native article{border:1px solid var(--border-weak-base,#8885);border-radius:8px;padding:12px;margin:12px 0}.ocs-native .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ocs-native .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px}.ocs-native label{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:12px}.ocs-native button,.ocs-native input,.ocs-native textarea,.ocs-native select{font:inherit;color:inherit;background:var(--surface-base,#8881);border:1px solid var(--border-base,#8886);border-radius:6px;padding:6px 9px;min-width:0}.ocs-native select,.ocs-native textarea,.ocs-native input{width:100%;color-scheme:light dark}.ocs-native select option{background:var(--background-base,Canvas);color:var(--text-base,CanvasText)}.ocs-native button{cursor:pointer;white-space:normal}.ocs-native button:hover:not(:disabled){background:var(--surface-raised-base,#8883)}.ocs-native button:disabled,.ocs-native fieldset:disabled{opacity:.55;cursor:not-allowed}.ocs-native .primary{background:var(--surface-interactive-base,#587ac6);color:var(--text-on-interactive-base,white)}.ocs-native .danger{color:var(--text-critical-base,#e56b6b)}.ocs-native .muted{opacity:.75;font-size:12px}.ocs-native textarea{min-height:84px;resize:vertical}.ocs-native details{margin:8px 0}.ocs-native summary{cursor:pointer}.ocs-native fieldset{margin:0;padding:0;border:0;min-width:0}.ocs-native pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px}.ocs-native [role=alert]{border-left:3px solid #c79748;padding-left:8px}.ocs-native .wide{grid-column:1/-1}.ocs-native .spacer{flex:1}
`;
function Field(p:{label:string;children:JSX.Element;wide?:boolean}){return <label class={p.wide?'wide':''}>{p.label}{p.children}</label>;}
function Select(p:{value:string;options:{value:string;label:string}[];change:(v:string)=>void;disabled?:boolean}){
  const options=createMemo(()=>p.options.some(o=>o.value===p.value)?p.options:[...p.options,{value:p.value,label:p.value+' (saved; unavailable)'}]);
  return <select value={p.value} disabled={p.disabled} onChange={e=>p.change(e.currentTarget.value)}><For each={options()}>{o=><option value={o.value}>{o.label}</option>}</For></select>;
}
const option=(value:string,label=value)=>({value,label});
export function SchedulerPanel(p:{api:Api;copy:(text:string)=>Promise<void>}){
  const controller=new AbortController(), opts={signal:controller.signal};
  const [accounts,setAccounts]=createSignal<Account[]>([]),[active,setActive]=createSignal(''),[state,setState]=createSignal<State|null>(null),[projects,setProjects]=createSignal<Project[]>([]),[drafts,setDrafts]=createSignal<Draft[]>([]),[catalogs,setCatalogs]=createSignal<Record<string,Catalog>>({}),[busy,setBusy]=createSignal(false),[notice,setNotice]=createSignal(''),[offset,setOffset]=createSignal(0),[overview,setOverview]=createSignal<Record<string,{schedules?:any[];error?:string}>>({}),[invitation,setInvitation]=createSignal<{code:string;expires:number}|null>(null),[code,setCode]=createSignal(''),[links,setLinks]=createSignal<{id:string;created:number}[]>([]),[confirm,setConfirm]=createSignal<{label:string;run:()=>Promise<void>}|null>(null);
  const saved=new Map<string,Draft[]>();let live=true,inviteTimer:ReturnType<typeof setTimeout>|undefined;
  const rpc=async<T,>(id:string,op:string,input:unknown={})=>await p.api.rpc({account:id,op,input},opts) as T;
  const owner=async<T,>(op:string,input:unknown={})=>await p.api.owner({op,input},opts) as T;
  function clearInvite(){clearTimeout(inviteTimer);setInvitation(null);}
  onCleanup(()=>{live=false;controller.abort();clearTimeout(inviteTimer);saved.clear();});
  async function exclusive(fn:()=>Promise<void>){if(busy()||!live)return;setBusy(true);setNotice('');setConfirm(null);
    try{await fn();}catch(e){if(live){setNotice(e instanceof Error?e.message:'Scheduler operation failed');if(/revoked|Authorization expired|connection rejected|unavailable or connection/i.test(String(e))){saved.delete(active());setDrafts([]);setState(null);setProjects([]);setCatalogs({});setOverview({});}}}finally{if(live)setBusy(false);}}
  const requireConfirm=(label:string,run:()=>Promise<void>)=>setConfirm({label,run});
  async function refresh(id=active(),sessions=true){
    if(!id)return;let next:State;try{next=await rpc<State>(id,'state',{offset:offset(),scheduleOffset:0,scheduleLimit:5});
      // Bound the size of each transfer without limiting how many schedules a user can save.
      for(let n=5;next.moreSchedules;n+=5){const page=await rpc<State>(id,'state',{scheduleOffset:n,scheduleLimit:5,includeHistory:false});if(page.account.id!==id)throw new Error('Invalid account response');next.schedules.push(...page.schedules);next.moreSchedules=page.moreSchedules;}}catch(e){if(live&&active()===id){setState(null);setProjects([]);setCatalogs({});}throw e;}if(!live||active()!==id)return;
    if(next.account.id!==id||next.schedules.some(s=>s.accountId!==id)||next.history.some(o=>o.accountId!==id))throw new Error('Invalid account response');
    setState(next);setOverview(prev=>({...prev,[id]:{schedules:next.schedules.map(r=>({id:r.id,sessionId:r.spec.sessionId,projectId:r.spec.projectId,timezone:r.spec.timezone,next_due:r.next_due,latest_status:r.latest_status,enabled:r.enabled}))}}));
    if(sessions){setProjects([]);setCatalogs({});try{const r=await rpc<{projects:Project[];warnings:string[]}>(id,'sessions');if(live&&active()===id){setProjects(r.projects);if(r.warnings?.length)setNotice(r.warnings.join(' · '));}}catch(e){setNotice('Session discovery failed. Refresh after checking the project and server.');if(/revoked|Authorization expired|connection rejected/i.test(String(e)))throw e;}}
  }
  async function switchTo(id:string){
    if(active())saved.set(active(),clone(drafts()));setActive(id);setState(null);setProjects([]);setCatalogs({});setDrafts(clone(saved.get(id)??[]));setOffset(0);setConfirm(null);
    await refresh(id);
  }
  async function listAccounts(){const a=await p.api.accounts(opts) as Account[];if(!live)return;setAccounts(a);if(!active()||!a.some(x=>x.id===active()))await switchTo(a.find(x=>x.local)?.id??a[0]?.id??'');}
  async function allOverview(){const result:Record<string,{schedules?:any[];error?:string}>={};const list=accounts();for(let i=0;i<list.length;i+=3){await Promise.all(list.slice(i,i+3).map(async a=>{try{const v=await rpc<{account:{id:string};schedules:any[]}>(a.id,'overview');if(v.account.id!==a.id||v.schedules.some(s=>s.accountId!==a.id))throw new Error('Invalid account response');result[a.id]={schedules:v.schedules};}catch{result[a.id]={error:'Offline or connection revoked'};saved.delete(a.id);if(active()===a.id){setState(null);setProjects([]);setCatalogs({});setDrafts([]);}}}));}if(live)setOverview(result);}
  onMount(()=>{void exclusive(async()=>{await listAccounts();});});
  const poll=setInterval(()=>{if(live&&!busy()&&!confirm()&&!drafts().length&&!code()&&!invitation()&&active()&&state())void exclusive(()=>refresh(active(),false));},20000);onCleanup(()=>clearInterval(poll));
  function add(spec?:Spec){setDrafts(v=>[...v,{key:'new-'+crypto.randomUUID(),spec:spec?clone(spec):defaults()}]);}
  function edit(row:Schedule){setDrafts(v=>[...v.filter(d=>d.key!==row.id),{key:row.id,spec:clone(row.spec),revision:row.revision}]);}
  function patch(key:string,spec:Spec){setDrafts(v=>v.map(d=>d.key===key?{...d,spec}:d));}
  function discard(key:string){setDrafts(v=>v.filter(d=>d.key!==key));}
  async function loadCatalog(id:string,spec:Spec){
    const key=JSON.stringify([spec.projectId,spec.sessionId]);if(!spec.projectId||!spec.sessionId)return;
    setCatalogs(v=>{const next={...v};delete next[key];return next;});
    const result=await rpc<Catalog>(id,'options',{project:spec.projectId,session:spec.sessionId});
    if(live&&active()===id)setCatalogs(v=>({...v,[key]:result}));
  }
  async function save(d:Draft){const id=active();await rpc(id,d.revision?'replace':'create',d.revision?{id:d.key,revision:d.revision,spec:d.spec}:{spec:d.spec,creationId:d.key.slice(4)});discard(d.key);await refresh(id,false);}
  async function action(op:string,input:unknown){const id=active();await rpc(id,op,input);await refresh(id,false);}
  const editor=(d:()=>Draft)=><Editor draft={d()} projects={projects()} catalog={catalogs()[JSON.stringify([d().spec.projectId,d().spec.sessionId])]} update={v=>patch(d().key,v)} load={spec=>void exclusive(()=>loadCatalog(active(),spec??d().spec))} save={()=>void exclusive(()=>save(clone(d())))} discard={()=>discard(d().key)} busy={busy()}/>;
  return <div class="ocs-native">
    <div class="row"><h2>Session Scheduler</h2><span class="spacer"/><button disabled={busy()} onClick={()=>void exclusive(async()=>{await listAccounts();await refresh();})}>Refresh</button></div>
    <Show when={notice()}><p role="alert">{notice()}</p></Show>
    <fieldset disabled={busy()||!!confirm()}>
      <section><h3>Accounts</h3><Field label="Destination account"><Select value={active()} options={[option('','Choose account'),...accounts().map(a=>option(a.id,a.name+' · '+a.id+(a.local?' (this Linux user)':'')))]} change={id=>void exclusive(()=>switchTo(id))}/></Field>
        <Show when={!accounts().length}><p>No Scheduler account found. Start this user's Scheduler service and configure accountId once.</p></Show>
        <div class="row"><button onClick={()=>void exclusive(allOverview)}>Refresh all accounts</button></div>
        <For each={accounts()}>{a=><details><summary>{a.name} · {a.id} · {overview()[a.id]?.error??(overview()[a.id]?.schedules?.length!==undefined?overview()[a.id].schedules!.length+' schedules':'Not checked')}</summary><For each={overview()[a.id]?.schedules??[]}>{s=><p>{s.sessionId??s.spec?.sessionId} · {status(s.latest_status)} · {when(s.next_due,s.timezone??s.spec?.timezone)}</p>}</For><button onClick={()=>void exclusive(()=>switchTo(a.id))}>Manage</button></details>}</For>
        <details><summary>Connect or manage another Linux account</summary><p class="muted">Same-user service connects automatically. Other Linux accounts require one private invitation from their own Desktop, once.</p>
          <Field label="One-time invitation"><input type="password" autocomplete="off" value={code()} onInput={e=>setCode(e.currentTarget.value)}/></Field>
          <button disabled={!code().trim()} onClick={()=>void exclusive(async()=>{const value=code();setCode('');const a=await p.api.connect(value,opts) as Account;await listAccounts();await switchTo(a.id);})}>Connect account</button>
          <Show when={accounts().some(a=>a.local)}>
            <div class="row"><button onClick={()=>void exclusive(async()=>{clearInvite();const v=await owner<{code:string;expires:number}>('invite');if(!live)return;setInvitation(v);inviteTimer=setTimeout(clearInvite,Math.max(0,v.expires-Date.now()));})}>Create invitation for this account</button><button onClick={()=>void exclusive(async()=>{await owner('cancelInvites');clearInvite();})}>Cancel unused invitations</button></div>
            <Show when={invitation()}>{v=><><Field label="Private one-use code (5 min)"><input readOnly value={v().code} onFocus={e=>e.currentTarget.select()}/></Field><div class="row"><button onClick={()=>void exclusive(async()=>{await p.copy(v().code);setNotice('Invitation copied. Share only with the intended trusted Desktop user.');})}>Copy one-time code</button><button onClick={clearInvite}>Hide code</button></div></>}</Show>
            <button onClick={()=>void exclusive(async()=>{setLinks((await owner<{links:{id:string;created:number}[]}>('links')).links);})}>Manage granted Desktop access</button>
            <For each={links()}>{l=><div class="row"><span class="muted">{l.id.slice(0,12)}… · {when(l.created)}</span><button class="danger" onClick={()=>requireConfirm('Revoke this Desktop connection? Existing schedules continue.',async()=>{await owner('revoke',{id:l.id});setLinks((await owner<{links:{id:string;created:number}[]}>('links')).links);})}>Revoke</button></div>}</For>
          </Show>
          <Show when={accounts().some(a=>a.id===active()&&!a.local)}><div class="row"><button onClick={()=>requireConfirm('Revoke access and remove this account? Schedules continue.',async()=>{const id=active();await p.api.disconnect({account:id,forget:false},opts);saved.delete(id);setOverview(v=>{const n={...v};delete n[id];return n;});setActive('');setDrafts([]);await listAccounts();})}>Disconnect</button><button class="danger" onClick={()=>requireConfirm('Forget this local key only? Revoke access separately in the owning account.',async()=>{const id=active();await p.api.disconnect({account:id,forget:true},opts);saved.delete(id);setOverview(v=>{const n={...v};delete n[id];return n;});setActive('');setDrafts([]);await listAccounts();})}>Forget local connection</button></div></Show>
        </details>
      </section>
      <Show when={state()}>{s=><>
        <div class="row"><h3>{s().account.name} · {s().account.id}</h3><span class="spacer"/><button class="primary" onClick={()=>add()}>+ Add schedule</button></div>
        <button onClick={()=>requireConfirm('Copy this account’s schedule settings including message text to the clipboard? No credentials are included.',async()=>{await p.copy(JSON.stringify({accountId:s().account.id,schedules:s().schedules.map(r=>({enabled:r.enabled,...r.spec}))},null,2));setNotice('Schedule settings copied.');})}>Export account settings</button>
        <p class="muted">{s().schedules.filter(r=>r.enabled&&(r.next_due!==null||r.pending_count>0)).length} active · {s().schedules.length} saved</p>
        <Show when={!projects().length}><p role="alert">No verified projects/sessions available. Register this account's project and refresh.</p></Show>
        <For each={s().schedules.map(r=>r.id)}>{id=>{const row=()=>state()!.schedules.find(r=>r.id===id)!;const draft=()=>drafts().find(d=>d.key===id);return <article><div class="row"><strong>{row().enabled?'Enabled':'Paused'} · {status(row().latest_status)}</strong><span class="spacer"/><button onClick={()=>void exclusive(()=>action('setEnabled',{id,revision:row().revision,enabled:!row().enabled}))}>{row().enabled?'Pause':'Enable'}</button><button class="danger" onClick={()=>{const revision=row().revision;requireConfirm('Delete schedule and cancel unsent occurrences? Changes to Session settings are not reverted.',async()=>{await action('remove',{id,revision});discard(id);});}}>Delete</button></div>
          <Show when={draft()} fallback={<><p>{row().spec.projectId} / {row().spec.sessionId}</p><p>{row().spec.date} {row().spec.time} · {row().spec.timezone} · {row().spec.repeat}</p><p class="muted">{pretty(row().spec.selection??undefined)} · {row().spec.selection?.policy??'inherit'}</p><p style={{'white-space':'pre-wrap'}}>{row().spec.message}</p><p>Next: {when(row().next_due,row().spec.timezone)} · Pending: {row().pending_count}</p><div class="row"><button onClick={()=>{edit(row());void exclusive(()=>loadCatalog(active(),row().spec));}}>Edit</button><button onClick={()=>{add(row().spec);void exclusive(()=>loadCatalog(active(),row().spec));}}>Copy settings</button></div></>}>{d=>editor(d)}</Show>
        </article>;}}</For>
        <For each={drafts().filter(d=>d.key.startsWith('new-')).map(d=>d.key)}>{key=><article><h3>New schedule · {active()}</h3>{editor(()=>drafts().find(d=>d.key===key)!)}</article>}</For>
        <button onClick={()=>add()}>+ Add schedule</button>
        <section><h3>Delivery history</h3><For each={s().history}>{o=><article><strong>{status(o.status)}</strong><p>{o.session} · {when(o.due,s().schedules.find(r=>r.id===o.schedule_id)?.spec.timezone)}</p><p class="muted">{[o.reason,o.execution_status&&'Model: '+status(o.execution_status),o.execution_reason].filter(Boolean).join(' · ')}</p>
          <details><summary>Delivery evidence</summary><p>Account: {o.accountId} · Project: {o.project} · Attempts: {o.attempts} · Failures: {o.failures??0}</p><p>Occurrence: {o.id}</p><p>Quota review: {when(o.retry_until)} · Configuration reviewed: {when(o.configuration_reviewed_at)}</p><p>Request: {o.request_id??'—'} · Message: {o.remote_id??'—'}</p><p>Requested: {pretty(o.selection)} · Resolved: {o.resolved_selection?pretty(o.resolved_selection):'—'} · Observed: {o.observed_selection?pretty(o.observed_selection):'—'}</p><Show when={o.configuration_events?.length}><pre>{JSON.stringify(o.configuration_events,null,2)}</pre></Show></details>
          <div class="row"><For each={[
            {show:o.configuration_review_required&&o.execution_status!=='pending',action:'ack_configuration',label:'Acknowledge configuration review'},
            {show:(o.status==='delivered'&&o.execution_status==='blocked_usage_limit')||!!(o.quota_hold_until&&o.quota_hold_until>Date.now()),action:'release',label:'Confirm quota reset'},
            {show:['blocked_authentication','blocked_destination','blocked_unavailable','blocked_usage_limit','blocked_configuration'].includes(o.status),action:'retry',label:'Review and retry unsent occurrence'},
            {show:['delivery_unknown','blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','blocked_configuration','queued_busy','scheduled','checking'].includes(o.status),action:'abandon',label:'Abandon occurrence (no resend)'}
          ].filter(a=>a.show)}>{a=><button onClick={()=>requireConfirm(a.label+'? Delivered or uncertain messages will not be replayed.',()=>action('resolve',{id:o.id,action:a.action}))}>{a.label}</button>}</For></div>
        </article>}</For><Show when={!s().history.length}><p>No history yet.</p></Show><div class="row"><button disabled={offset()===0} onClick={()=>void exclusive(async()=>{setOffset(x=>Math.max(0,x-100));await refresh(active(),false);})}>Previous</button><button disabled={s().history.length<100} onClick={()=>void exclusive(async()=>{setOffset(x=>x+100);await refresh(active(),false);})}>Next</button><span>Page {offset()/100+1}</span></div></section>
      </>}</Show>
    </fieldset>
    <Show when={confirm()}>{c=><section role="alert"><p>{c().label}</p><div class="row"><button class="primary" onClick={()=>void exclusive(c().run)}>Confirm</button><button onClick={()=>setConfirm(null)}>Cancel</button></div></section>}</Show>
    <Show when={busy()}><p role="status">Communicating with Scheduler…</p></Show>
  </div>;
}
function Editor(p:{draft:Draft;projects:Project[];catalog?:Catalog;update:(s:Spec)=>void;load:(spec?:Spec)=>void;save:()=>void;discard:()=>void;busy:boolean}){
  const spec=()=>p.draft.spec,c=()=>p.catalog,m=()=>c()?.models.find(m=>modelKey(m)===modelKey(choice(spec()).model));
  const patch=(value:Partial<Spec>)=>p.update({...spec(),...value});
  const select=(value:Partial<Selection>,resetEffort=false)=>{const s={...choice(spec()),...value};if(resetEffort)delete s.gatewayEffort;patch({selection:s});};
  const sessions=()=>p.projects.find(project=>project.id===spec().projectId)?.sessions??[];
  const explicitValid=()=>{const q=choice(spec());return (!q.agent&&!q.model)||!!c()&&(!q.agent||c()!.agents.some(a=>a.id===q.agent))&&(!q.model||!!m()&&(q.model.variant?m()!.variants.includes(q.model.variant):m()!.defaultAllowed!==false));};
  const valid=()=>p.projects.some(project=>project.id===spec().projectId)&&sessions().some(s=>s.id===spec().sessionId);
  const changeDestination=(projectId:string,sessionId:string)=>{patch({projectId,sessionId,selection:null});if(projectId&&sessionId)p.load({...spec(),projectId,sessionId,selection:null});};
  return <div class="grid"><Field label="Project"><Select value={spec().projectId} options={[option('','Choose project'),...p.projects.map(x=>option(x.id,x.name))]} change={v=>changeDestination(v,'')}/></Field>
    <Field label="Session"><Select value={spec().sessionId} options={[option('','Choose Session'),...sessions().map(s=>option(s.id,s.title+' · '+s.id))]} change={v=>changeDestination(spec().projectId,v)}/></Field>
    <Field label="Date"><input type="date" value={spec().date} onInput={e=>patch({date:e.currentTarget.value})}/></Field>
    <Field label="Time"><input type="time" value={spec().time} onInput={e=>patch({time:e.currentTarget.value})}/></Field>
    <Field label="Timezone (IANA)"><input value={spec().timezone} onInput={e=>patch({timezone:e.currentTarget.value})}/></Field>
    <Field label="Recurrence"><Select value={spec().repeat} options={[option('once','Once'),option('interval','Interval'),option('daily','Daily'),option('weekly','Weekly')]} change={v=>patch({repeat:v})}/></Field>
    <Show when={spec().repeat==='interval'}><Field label="Interval minutes"><input type="number" min="5" max="525600" value={spec().intervalMinutes??300} onInput={e=>patch({intervalMinutes:Number(e.currentTarget.value)})}/></Field></Show>
    <Field label="Missed occurrence"><Select value={spec().missedPolicy} options={[option('skip','Skip'),option('catchup','Catch up latest')]} change={v=>patch({missedPolicy:v})}/></Field>
    <Show when={spec().missedPolicy==='catchup'}><Field label="Grace minutes"><input type="number" min="1" max="1440" value={spec().graceMinutes} onInput={e=>patch({graceMinutes:Number(e.currentTarget.value)})}/></Field></Show>
    <Field label="Message" wide><textarea value={spec().message} onInput={e=>patch({message:e.currentTarget.value})}/></Field>
    <div class="wide row"><h3>Execution settings</h3><button disabled={!valid()||p.busy} onClick={()=>p.load()}>Load live options</button></div>
    <Field label="Agent / mode"><Select disabled={!c()} value={choice(spec()).agent??''} options={[option('','Current'+(c()?.current.agent?' · '+c()?.current.agent:'')),...(c()?.agents??[]).map(a=>option(a.id,a.name+' · '+a.id))]} change={v=>select({agent:v||null})}/></Field>
    <Field label="Model"><Select disabled={!c()} value={modelKey(choice(spec()).model)} options={[option('','Current'+(c()?.current.model?' · '+c()?.current.model?.id:'')),...(c()?.models??[]).map(a=>option(modelKey(a),a.name+' · '+a.id))]} change={v=>{const model=c()?.models.find(a=>modelKey(a)===v);select({model:model?{providerID:model.providerID,id:model.id}:null},true);}}/></Field>
    <Field label="Reasoning variant"><Select disabled={!m()} value={choice(spec()).model?.variant??''} options={[option('',m()?.defaultAllowed===false?'Choose verified variant':'Model default'),...(m()?.variants??[]).map(v=>option(v,v+(m()?.variantEfforts?.find(e=>e.id===v)?' · '+m()?.variantEfforts?.find(e=>e.id===v)?.effort:'')))]} change={v=>{const model=choice(spec()).model;if(model)select({model:{providerID:model.providerID,id:model.id,...(v?{variant:v}:{})}},true);}}/></Field>
    <Field label="Activity policy"><Select value={choice(spec()).policy} options={[option('match','Require Session settings to match'),option('apply','Apply only when idle')]} change={v=>select({policy:v as Selection['policy']})}/></Field>
    <Show when={choice(spec()).policy==='apply'}><p class="wide" role="alert">May change Session settings while idle. Concurrent user activity blocks dispatch; applied settings are not automatically reverted.</p></Show>
    <p class="wide muted">{c()?.gateway?.mode==='manifest'?'Sub2API Plus verified Gateway options':c()?'OpenCode options; Gateway verification not enabled':'Load live options before choosing explicit settings.'}</p>
    <div class="wide row"><button class="primary" disabled={!valid()||!spec().message.trim()||!explicitValid()} onClick={p.save}>Save schedule</button><button onClick={p.discard}>Discard draft</button></div>
  </div>;
}
