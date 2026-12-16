import {PortalRegistry} from './portal-client.mjs';

const $=id=>document.getElementById(id);
const portalMode=document.documentElement.dataset.mode==='portal';
const portal=portalMode?new PortalRegistry():null, contexts=new Map(),overview=new Map();
let active=null,state=null,projects=[],offset=0,drafts=new Map(),catalogs=new Map(),seq=0,busy=false;
const statusNames={scheduled:'در انتظار',queued_busy:'Session مشغول',blocked_usage_limit:'محدودیت مصرف',blocked_unavailable:'سرور در دسترس نیست',blocked_authentication:'نیاز به احراز هویت',blocked_destination:'مقصد نامعتبر',blocked_configuration:'نیاز به بازبینی تنظیمات Session',checking:'بررسی مقصد',configuring:'بررسی و اعمال تنظیمات',dispatching:'در حال ارسال',delivered:'تحویل به OpenCode',delivery_unknown:'تحویل نامشخص؛ ارسال مجدد ممنوع',failed:'ناموفق',missed:'موعد از دست رفته',cancelled:'لغوشده'};
const notice=(value='')=>{$('notice').textContent=value;};
const clone=x=>JSON.parse(JSON.stringify(x));
const selectionText=s=>s?[s.agent??'Agent فعلی',s.model?`${s.model.providerID}/${s.model.id}${s.model.variant?' · '+s.model.variant+(s.gatewayEffort?' ('+s.gatewayEffort+')':''):''}`:'مدل فعلی'].join(' | '):'تنظیمات فعلی Session';
const catalogKey=spec=>JSON.stringify([spec.projectId,spec.sessionId]);

function el(tag,props={},children=[]){
  const node=document.createElement(tag);
  for(const [k,v] of Object.entries(props)){
    if(k==='class')node.className=v;else if(k==='text')node.textContent=v;
    else if(k==='on')node.addEventListener('click',v);else if(k==='change')node.addEventListener('change',v);else if(k==='input')node.addEventListener('input',v);
    else if(k==='value')node.value=v;else if(k==='disabled')node.disabled=v;else if(k==='checked')node.checked=v;else node.setAttribute(k,v);
  }
  for(const c of children)node.append(c);return node;
}
function button(text,on,cl=''){return el('button',{text,on,class:cl,type:'button'});}
function select(value,options,change){const s=el('select',{change:e=>change(e.target.value)});for(const [v,label] of options)s.append(el('option',{value:v,text:label}));s.value=value;return s;}
function label(text,node,wide=false){return el('label',{class:wide?'wide':''},[el('span',{text}),node]);}
function input(type,value,change,extra={}){return el('input',{type,value,input:e=>change(e.target.value),...extra});}
function format(t,zone){if(!t)return '—';try{return new Intl.DateTimeFormat('fa-IR',{dateStyle:'short',timeStyle:'short',timeZone:zone||'UTC'}).format(new Date(t))+' '+(zone||'UTC');}catch{return new Date(t).toISOString();}}

async function api(path,method='GET',data){
  if(portalMode){if(!active)throw new Error('ابتدا حساب مقصد را متصل کنید.');return portal.request(active,path,method,data);}
  const r=await fetch(path,{method,headers:data!==undefined?{'Content-Type':'application/json'}:{},body:data===undefined?undefined:JSON.stringify(data),credentials:'same-origin',redirect:'error'});
  let j;try{j=await r.json();}catch{throw new Error('سرویس پاسخ معتبر نداد.');}if(!r.ok){const e=new Error(j.error||'خطا');e.status=r.status;throw e;}return j;
}
function saveContext(){if(portalMode&&active)contexts.set(active,{drafts,offset,projects,catalogs});}
function switchContext(id){
  saveContext();active=id;state=null;const ctx=contexts.get(id);
  drafts=ctx?.drafts??new Map();offset=ctx?.offset??0;projects=ctx?.projects??[];catalogs=ctx?.catalogs??new Map();
  $('cards').replaceChildren();$('history').replaceChildren();
}
function accountOverview(account,schedules){
  overview.set(account,{checkedAt:Date.now(),schedules:schedules.map(s=>({id:s.id,sessionId:s.sessionId??s.spec?.sessionId,projectId:s.projectId??s.spec?.projectId,timezone:s.timezone??s.spec?.timezone,enabled:s.enabled,next_due:s.next_due,pending_count:s.pending_count,latest_status:s.latest_status}))});
}
function openAccount(id){return exclusive(async()=>{notice();switchContext(id||null);showLogin();if(id&&portal.get(id)?.connected)await refreshCore();});}
function renderAccounts(){
  if(!portalMode)return;
  const list=portal.list(),selector=$('account-select');
  selector.replaceChildren(el('option',{value:'',text:'انتخاب یا اتصال حساب'}));
  for(const a of list)selector.append(el('option',{value:a.id,text:`${a.name} · ${a.id} · :${a.port} ${a.connected?'(متصل)':'(نیاز به ورود)'}`}));
  selector.value=active??'';selector.disabled=busy;$('account-add').disabled=busy;
  $('account-remove').hidden=!active;$('account-remove').disabled=busy;
  $('account-summary').textContent=`${list.filter(a=>a.connected).length} حساب متصل از ${list.length} حساب ثبت‌شده در این صفحه`;
  $('overview-refresh').disabled=busy||!list.some(a=>a.connected);
  const panel=$('account-overview');panel.replaceChildren();
  for(const a of list){
    const c=a.connected?overview.get(a.id):null;
    const open=button('مدیریت حساب',()=>openAccount(a.id));open.disabled=busy;
    const group=el('div',{class:'overview-group'},[el('div',{class:'row'},[el('strong',{text:a.name+' · '+a.id}),open])]);
    if(!a.connected)group.append(el('p',{text:'برای مشاهده دوباره وارد این حساب شوید.'}));
    else if(!c)group.append(el('p',{text:'اطلاعات هنوز دریافت نشده است.'}));
    else{
      group.append(el('p',{text:c.error?'خطا در به‌روزرسانی: '+c.error:'آخرین بررسی: '+format(c.checkedAt)}));
      for(const row of c.schedules)group.append(el('div',{class:'record'},[el('span',{text:row.sessionId+' · '+row.projectId}),el('span',{text:format(row.next_due,row.timezone)}),el('span',{text:row.enabled?(statusNames[row.latest_status]||'فعال'):'متوقف'})]));
      if(!c.schedules.length)group.append(el('p',{text:'هیچ زمان‌بندی ثبت‌شده‌ای نیست.'}));
    }
    panel.append(group);
  }
  if(!list.length)panel.append(el('p',{text:'برای مدیریت، ابتدا حساب‌های مجاز را جداگانه متصل کنید.'}));

}
let pairingTimer;
function clearPairing(){if(portalMode)return;clearTimeout(pairingTimer);$('pairing').hidden=true;$('pairing-code').value='';}
function showLogin(clear=false){
  clearPairing();if(!portalMode){$('portal-pair').hidden=true;$('portal-revoke').hidden=true;}
  state=null;projects=[];catalogs.clear();
  if(clear){drafts.clear();offset=0;}
  $('cards').replaceChildren();$('history').replaceChildren();
  $('login').hidden=false;$('dashboard').hidden=true;$('account').textContent=active?active:'مدیریت پیام‌های زمان‌بندی‌شدهٔ OpenCode';
  for(const x of ['add','refresh','logout','export'])$(x).hidden=true;
  if(portalMode&&active){const a=portal.get(active);if(a){$('login-form').elements.accountId.value=a.id;$('login-form').elements.port.value=a.port;}}
  saveContext();renderAccounts();
}
function handleError(e){if(e.status===401){if(portalMode&&active)overview.delete(active);showLogin(true);}notice(e.message||'خطای ارتباط با سرویس.');}
async function exclusive(fn){
  if(busy)return;
  busy=true;$('dashboard').inert=true;for(const b of $('login-form').querySelectorAll('button'))b.disabled=true;renderAccounts();
  try{return await fn();}catch(e){handleError(e);}
  finally{busy=false;$('dashboard').inert=false;for(const b of $('login-form').querySelectorAll('button'))b.disabled=false;saveContext();renderAccounts();}
}
async function refreshCore(loadSessions=true){
  state=await api('/api/state?offset='+offset);if(portalMode)accountOverview(active,state.schedules);
  if(loadSessions){
    try{const discovered=await api('/api/sessions');projects=discovered.projects;catalogs.clear();if(discovered.warnings?.length)notice(discovered.warnings.join('\n'));}
    catch(e){if(e.status===401)throw e;projects=[];catalogs.clear();notice('فهرست Session در دسترس نیست: '+e.message);}
  }
  render();
}
function refresh(loadSessions=true){return exclusive(()=>refreshCore(loadSessions));}
function act(fn){return exclusive(async()=>{notice();await fn();if(state)await refreshCore(false);});}
async function loadOptions(spec){
  if(!spec.projectId||!spec.sessionId)return;
  const key=catalogKey(spec);
  try{
    const c=await api('/api/options?project='+encodeURIComponent(spec.projectId)+'&session='+encodeURIComponent(spec.sessionId));
    if(!Array.isArray(c.agents)||!Array.isArray(c.models)||!c.current)throw new Error('فهرست تنظیمات معتبر نیست.');
    catalogs.set(key,c);
  }catch(e){catalogs.delete(key);if(e.status===401)throw e;notice('تنظیمات مقصد در دسترس نیست: '+e.message);}
  render();
}
function defaultSpec(){
  const now=new Date(Date.now()+3600000),zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
  const p0=projects[0];return {projectId:p0?.id||'',sessionId:p0?.sessions[0]?.id||'',date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`,timezone:zone,message:'',repeat:'once',intervalMinutes:300,missedPolicy:'catchup',graceMinutes:15};
}
function newDraft(){return exclusive(async()=>{const id='new-'+(++seq),spec=defaultSpec();drafts.set(id,spec);render();$('cards').lastElementChild?.scrollIntoView?.({block:'nearest'});await loadOptions(spec);});}
function selectionFields(spec,readOnly){
  const c=catalogs.get(catalogKey(spec)),choice=spec.selection??{agent:null,model:null,policy:'match'},current=c?.current;
  const agents=[['','Agent فعلی'+(current?.agent?' · '+current.agent:'')],...(c?.agents??[]).map(a=>[a.id,a.name+' · '+a.id])];
  if(choice.agent&&!agents.some(a=>a[0]===choice.agent))agents.push([choice.agent,choice.agent+' (تنظیم ذخیره‌شده)']);
  const modelKey=m=>m?JSON.stringify([m.providerID,m.id]):'';
  const models=[['','مدل فعلی'+(current?.model?' · '+current.model.id:'')],...(c?.models??[]).map(m=>[modelKey(m),m.name+' · '+m.id])];
  if(choice.model&&!models.some(m=>m[0]===modelKey(choice.model)))models.push([modelKey(choice.model),choice.model.id+' (تنظیم ذخیره‌شده)']);
  const model=c?.models.find(m=>modelKey(m)===modelKey(choice.model));
  const variants=[...(model?.defaultAllowed===false?[['','انتخاب سطح استدلال الزامی']]:[['','پیش‌فرض مدل']]),...(model?.variants??[]).map(v=>[v,model.variantEfforts?.find(e=>e.id===v)?v+' · '+model.variantEfforts.find(e=>e.id===v).effort:v])];
  if(choice.model?.variant&&!variants.some(v=>v[0]===choice.model.variant))variants.push([choice.model.variant,choice.model.variant+' (تنظیم ذخیره‌شده)']);
  const update=value=>{if(busy)return;spec.selection=value.agent||value.model?value:null;render();};
  const agent=select(choice.agent??'',agents,v=>update({...choice,agent:v||null}));
  const modelSelect=select(modelKey(choice.model),models,v=>{const selected=c?.models.find(m=>modelKey(m)===v);const {gatewayEffort:_,...rest}=choice;update({...rest,model:selected?{providerID:selected.providerID,id:selected.id}:null});});
  const variant=select(choice.model?.variant??'',variants,v=>{if(!choice.model)return;const {variant:_,...m}=choice.model;const {gatewayEffort:__,...rest}=choice;update({...rest,model:v?{...m,variant:v}:m});});
  const policy=select(choice.policy,[['match','فقط اگر تنظیمات Session مطابق باشند (بدون تغییر)'],['apply','اعمال تنظیمات در زمان اجرا، فقط در حالت آزاد']],v=>update({...choice,policy:v}));
  if(readOnly||!c){agent.disabled=true;modelSelect.disabled=true;variant.disabled=true;}else variant.disabled=!choice.model;
  policy.disabled=readOnly||!spec.selection;
  const grid=el('div',{class:'grid'},[label('Agent / Build یا Plan',agent),label('مدل (در Provider همین Session)',modelSelect),label('سطح استدلال (Variant مدل)',variant),label('سیاست تغییر تنظیمات',policy)]);
  const sec=el('section',{class:'selection-fields'},[el('h3',{text:'تنظیمات اجرا'}),grid]);
  if(c)sec.append(el('p',{class:'muted',text:c.gateway?.mode==='manifest'?'گزینه‌ها با فهرست اعلام‌شدهٔ Gateway همین حساب تطبیق داده شده‌اند.':'گزینه‌ها فقط از OpenCode دریافت شده‌اند؛ پشتیبانی Gateway تأیید نشده است.'}));
  if(!readOnly){sec.append(button('به‌روزرسانی گزینه‌های مقصد',()=>exclusive(()=>loadOptions(spec))));if(choice.policy==='apply'&&spec.selection)sec.append(el('p',{class:'choice-warning',text:'این گزینه اجازهٔ تغییر تنظیمات خود Session را می‌دهد. در صورت تشخیص تداخل، ارسال متوقف می‌شود؛ تغییر انجام‌شده خودکار به حالت قبل بازگردانده نمی‌شود.'}));}
  return sec;
}
function card(row,id,draft,index){
  const existing=!!row,spec=draft||row.spec,readOnly=!draft;
  let projectsFor=[['','انتخاب پروژه'],...projects.map(p=>[p.id,p.name])];
  if(spec.projectId&&!projects.some(p=>p.id===spec.projectId))projectsFor.push([spec.projectId,spec.projectId+' (در دسترس نیست)']);
  const sessions=projects.find(p=>p.id===spec.projectId)?.sessions||[];
  const opts=[['','انتخاب Session'],...sessions.map(s=>[s.id,`${s.title} · ${s.provider||'provider فعلی'} · ${s.id}`])];
  if(spec.sessionId&&!sessions.some(s=>s.id===spec.sessionId))opts.push([spec.sessionId,spec.sessionId+' (در دسترس نیست)']);
  const update=(k,v)=>{spec[k]=v;};
  const controls=el('div',{class:'actions'});
  if(existing){
    controls.append(button(row.enabled?'توقف':'فعال‌سازی',()=>act(()=>api('/api/schedules/'+id,'PUT',{revision:row.revision,enabled:!row.enabled}))),
      button('حذف',()=>{if(confirm('زمان‌بندی و موعدهای ارسال‌نشده حذف شوند؟ تنظیمات اعمال‌شده روی Session خودکار بازگردانده نمی‌شوند.'))act(async()=>{await api('/api/schedules/'+id,'DELETE',{revision:row.revision});drafts.delete(id);});},'danger'));
  }
  if(readOnly)controls.append(button('ویرایش',()=>exclusive(async()=>{const next={...clone(row.spec),revision:row.revision};drafts.set(id,next);render();await loadOptions(next);})));
  else controls.append(button('لغو ویرایش',()=>{if(busy)return;drafts.delete(id);render();}));
  const head=el('div',{class:'row'},[el('h2',{text:`زمان‌بندی ${index+1}`}),el('span',{class:'account-label',text:'حساب: '+state.account.id}),el('span',{class:'badge',text:existing?(row.enabled?(row.next_due!==null||row.pending_count>0?'فعال':'پایان‌یافته'):'متوقف'):'پیش‌نویس'}),controls]);
  const grid=el('div',{class:'grid'});
  function changeDestination(projectId,sessionId){if(busy)return;spec.projectId=projectId;spec.sessionId=sessionId;if(spec.selection){spec.selection=null;notice('تنظیمات اجرای مقصد قبلی پاک شد؛ تنظیمات مقصد جدید را انتخاب کنید.');}render();void exclusive(()=>loadOptions(spec));}
  const project=select(spec.projectId,projectsFor,v=>changeDestination(v,projects.find(p=>p.id===v)?.sessions[0]?.id||''));
  const session=select(spec.sessionId,opts,v=>changeDestination(spec.projectId,v));
  const recurrence=select(spec.repeat,[['once','فقط یک‌بار'],['interval','فاصلهٔ زمانی'],['daily','روزانه'],['weekly','هفتگی']],v=>{update('repeat',v);render();});
  const msg=el('textarea',{input:e=>update('message',e.target.value),placeholder:'متن پیام یا دستورالعمل'});msg.value=spec.message;
  grid.append(label('پروژه',project),label('Session مقصد',session),label('تاریخ',input('date',spec.date,v=>update('date',v))),label('ساعت',input('time',spec.time,v=>update('time',v))),label('منطقهٔ زمانی IANA',input('text',spec.timezone,v=>update('timezone',v),{dir:'ltr'})),label('تکرار',recurrence));
  if(spec.repeat==='interval')grid.append(label('فاصله برحسب دقیقه (۳۰۰ = ۵ ساعت)',input('number',spec.intervalMinutes??300,v=>update('intervalMinutes',Number(v)),{min:'5',max:'525600'})));
  grid.append(label('موعد دیررس',select(spec.missedPolicy,[['skip','رد کردن موعد از دست رفته'],['catchup','ارسال جبرانی محدود']],v=>{update('missedPolicy',v);render();})));
  if(spec.missedPolicy==='catchup')grid.append(label('بازهٔ ارفاقی (دقیقه)',input('number',spec.graceMinutes,v=>update('graceMinutes',Number(v)),{min:'1',max:'1440'})));
  grid.append(label('متن پیام',msg,true));if(readOnly)for(const e of grid.querySelectorAll('input,select,textarea'))e.disabled=true;
  const node=el('article',{},[head,grid,selectionFields(spec,readOnly)]);
  if(existing)node.append(el('p',{text:'موعد آتی: '+format(row.next_due,row.spec.timezone)+' | آخرین وضعیت: '+(statusNames[row.latest_status]||'هنوز موعدی ثبت نشده')}));
  if(!readOnly){const save=button('ذخیرهٔ زمان‌بندی',()=>act(async()=>{save.disabled=true;try{await api(existing?'/api/schedules/'+id:'/api/schedules',existing?'PUT':'POST',clone(spec));drafts.delete(id);}finally{save.disabled=false;}}),'primary');node.append(save);}
  return node;
}
function render(){
  if(!state)return;
  $('login').hidden=true;$('dashboard').hidden=false;for(const x of ['add','refresh','logout','export'])$(x).hidden=false;
  $('account').textContent=state.account.name+' · '+state.account.id;
  if(!portalMode){$('portal-pair').hidden=!state.portal?.enabled;$('portal-revoke').hidden=!state.portal?.enabled;}
  $('count').textContent=state.schedules.filter(s=>s.enabled&&(s.next_due!==null||s.pending_count>0)).length+' زمان‌بندی فعال در این حساب';
  const cards=$('cards');cards.replaceChildren();let index=0;
  for(const row of state.schedules)cards.append(card(row,row.id,drafts.get(row.id),index++));
  for(const [id,d] of drafts)if(id.startsWith('new-'))cards.append(card(null,id,d,index++));
  if(!index)cards.append(el('p',{text:'هنوز زمان‌بندی ثبت نشده است.'}));
  const history=$('history');history.replaceChildren();
  for(const o of state.history){
    const name=state.schedules.find(s=>s.id===o.schedule_id);
    const row=el('div',{class:'record'},[el('span',{text:format(o.due,name?.spec.timezone)}),el('span',{text:o.session}),el('strong',{text:statusNames[o.status]||o.status}),el('span',{class:'muted',text:[o.reason,o.execution_status?'اجرای مدل: '+o.execution_status:'',o.execution_reason,o.retry_until&&'بازبینی محدودیت: '+format(o.retry_until,name?.spec.timezone)].filter(Boolean).join(' · ')})]);
    const details=el('details',{class:'audit-details'},[el('summary',{text:'جزئیات تحویل'}),el('p',{text:'پروژه: '+o.project+' | حساب: '+o.accountId+' | تلاش ارسال: '+o.attempts+' | بررسی ناموفق: '+(o.failures??0)}),el('p',{text:'شناسهٔ موعد: '+o.id}),el('p',{text:'شناسهٔ درخواست: '+(o.request_id||'—')+' | شناسهٔ پیام: '+(o.remote_id||'—')}),el('p',{text:'تنظیم درخواستی: '+selectionText(o.selection)}),el('p',{text:'تنظیم تأییدشده برای تحویل: '+(o.resolved_selection?selectionText(o.resolved_selection):'—')}),el('p',{text:'تنظیم مشاهده‌شده در پاسخ مدل: '+(o.observed_selection?selectionText(o.observed_selection):'—')}),el('p',{text:'آخرین تغییر: '+format(o.updated,name?.spec.timezone)+' | بازبینی بعدی: '+(o.next_attempt>=Number.MAX_SAFE_INTEGER?'اقدام دستی':format(o.next_attempt,name?.spec.timezone))})]);
    if(o.configuration_events?.length){const list=el('ul',{},o.configuration_events.map(event=>el('li',{text:format(event.created,name?.spec.timezone)+' · '+event.phase+(event.detail?' · '+JSON.stringify(event.detail):'')})));details.append(el('p',{text:'رویدادهای آماده‌سازی تنظیمات (آخرین ۲۰ رویداد)'}),list);}
    if(o.configuration_reviewed_at)details.append(el('p',{text:'بازبینی تنظیمات: '+format(o.configuration_reviewed_at,name?.spec.timezone)}));
    row.append(details);
    if(o.configuration_review_required&&o.execution_status!=='pending')row.append(button('تأیید بازبینی شواهد تنظیمات',()=>{if(confirm('تنظیمات مشاهده‌شده یا نامشخص اجرای قبلی را بررسی کرده‌اید؟ پیام قبلی دوباره ارسال نمی‌شود.'))act(()=>api('/api/occurrences/'+o.id,'POST',{action:'ack_configuration'}));},'danger'));
    if((o.status==='delivered'&&o.execution_status==='blocked_usage_limit')||(o.quota_hold_until&&o.quota_hold_until>Date.now()))row.append(button('تأیید رفع محدودیت (بدون ارسال مجدد)',()=>{if(confirm('رفع محدودیت را تأیید می‌کنید؟ پیام قبلی دوباره ارسال نمی‌شود.'))act(()=>api('/api/occurrences/'+o.id,'POST',{action:'release'}));}));
    if(['blocked_authentication','blocked_destination','blocked_unavailable','blocked_usage_limit','blocked_configuration'].includes(o.status))row.append(button('بازبینی مجدد',()=>{if(o.status==='blocked_configuration'&&!confirm('تنظیمات واقعی Session را بررسی کرده‌اید؟ بازبینی از ابتدا انجام خواهد شد.'))return;act(()=>api('/api/occurrences/'+o.id,'POST',{action:'retry'}));}));
    if(['delivery_unknown','blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','blocked_configuration','queued_busy','scheduled','checking'].includes(o.status))row.append(button('لغو موعد',()=>{if(confirm('این موعد بدون ارسال مجدد لغو شود؟'))act(()=>api('/api/occurrences/'+o.id,'POST',{action:'abandon'}));},'danger'));
    history.append(row);
  }
  if(!state.history.length)history.append(el('p',{text:'هنوز تحویلی ثبت نشده است.'}));
  $('prev').disabled=offset===0;$('next').disabled=state.history.length<100;renderAccounts();
}
$('login-form').addEventListener('submit',e=>{
  e.preventDefault();if(busy)return;const data=new FormData(e.target),token=data.get('token');e.target.elements.token.value='';
  void exclusive(async()=>{
    notice();
    if(portalMode){const id=String(data.get('accountId')).trim(),port=data.get('port');await portal.connect(id,port,token);switchContext(id);}
    else await api('/api/login','POST',{token});
    await refreshCore();
  });
});
if(!portalMode){
  $('portal-pair').onclick=()=>exclusive(async()=>{
    clearPairing();const pair=await api('/api/portal/pair','POST',{});
    if(pair.account?.id!==state.account.id)throw new Error('شناسهٔ حساب کد اتصال معتبر نیست.');
    $('pairing-code').value=pair.code;
    $('pairing-info').textContent='حساب: '+pair.account.id+' | پورت سرویس: '+pair.port+' | پورت داشبورد مرکزی: '+pair.portalPort+' | اعتبار: ۵ دقیقه و فقط یک بار';
    $('pairing').hidden=false;pairingTimer=setTimeout(clearPairing,Math.max(0,Math.min(300000,pair.expires-Date.now())));
  });
  $('pairing-copy').onclick=async()=>{try{await navigator.clipboard.writeText($('pairing-code').value);notice('کد یک‌بارمصرف کپی شد.');}catch{notice('کد را از فیلد به‌صورت دستی کپی کنید.');}};
  $('pairing-close').onclick=clearPairing;
  $('portal-revoke').onclick=()=>{if(confirm('تمام دسترسی‌های مرکزی این حساب و کدهای استفاده‌نشده لغو شوند؟ زمان‌بندی‌ها متوقف نمی‌شوند.'))void exclusive(async()=>{await api('/api/portal/revoke','POST',{});clearPairing();notice('اتصال‌های مرکزی لغو شدند.');});};
}
if(portalMode){
  $('account-select').onchange=e=>{const id=e.target.value;if(busy){renderAccounts();return;}void openAccount(id);};
  $('overview-refresh').onclick=()=>exclusive(async()=>{
    notice();const list=portal.list().filter(a=>a.connected);
    for(let i=0;i<list.length;i+=3)await Promise.all(list.slice(i,i+3).map(async a=>{
      try{const data=await portal.request(a.id,'/api/overview');accountOverview(a.id,data.schedules);}
      catch(e){overview.set(a.id,{checkedAt:Date.now(),schedules:[],error:e.message});if(e.status===401){contexts.delete(a.id);if(active===a.id)showLogin(true);}}
    }));
    renderAccounts();
  });
  $('account-add').onclick=()=>exclusive(async()=>{notice();switchContext(null);$('login-form').reset();showLogin();});
  $('account-remove').onclick=()=>{if(!active||!confirm('فقط اتصال این حساب به داشبورد حذف شود؟ زمان‌بندی‌های ذخیره‌شده در سرویس حساب ادامه می‌یابند.'))return;void exclusive(async()=>{const id=active;try{await portal.remove(id);}finally{switchContext(null);contexts.delete(id);overview.delete(id);$('login-form').reset();showLogin();}});};
}
$('export').onclick=()=>exclusive(async()=>{
  if(!state||!confirm('تنظیمات این حساب شامل متن برنامه‌هاست، بدون اعتبارنامه. کپی شود؟'))return;
  try{const data=JSON.stringify({accountId:state.account.id,schedules:state.schedules.map(s=>({enabled:s.enabled,...s.spec}))},null,2);await navigator.clipboard.writeText(data);notice('تنظیمات در حافظهٔ موقت کپی شد.');}catch{notice('دسترسی به کلیپ‌بورد موجود نیست؛ تنظیمات کپی نشد.');}
});
$('add').onclick=newDraft;$('add-bottom').onclick=newDraft;$('refresh').onclick=()=>refresh();
$('logout').onclick=()=>exclusive(async()=>{try{if(portalMode){await portal.logout(active);overview.delete(active);}else await api('/api/logout','POST',{});}finally{showLogin(true);}});
$('prev').onclick=()=>exclusive(async()=>{offset=Math.max(0,offset-100);await refreshCore(false);});
$('next').onclick=()=>exclusive(async()=>{offset+=100;await refreshCore(false);});
setInterval(()=>{if(state&&!drafts.size&&!busy)void refresh(false);},10000);
if(portalMode){showLogin();renderAccounts();}else await refresh();
