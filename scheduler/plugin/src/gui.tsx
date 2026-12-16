import {Command, ComposerPill, Plugin} from '@opencode/plugin/gui';
function loopback(value:unknown){
  if(typeof value!=='string')return;
  let url:URL;try{url=new URL(value);}catch{return;}
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash)return;
  return url.href;
}
export default Plugin.define({
  i18n:{en:{open:'Open Session Scheduler',accounts:'Open Multi-account Scheduler'},fa:{open:'مدیریت زمان‌بندی پیام‌ها',accounts:'مدیریت زمان‌بندی چند حساب'}},
  setup(ctx){
    const local=loopback(ctx.options.url),portal=loopback(ctx.options.portalUrl);
    if(local)ctx.add(Command,()=>({id:'open-scheduler',title:ctx.t('open'),run:()=>ctx.system.openExternal(local)}));
    if(portal)ctx.add(Command,()=>({id:'open-scheduler-accounts',title:ctx.t('accounts'),run:()=>ctx.system.openExternal(portal)}));
    const url=portal??local;
    if(url)ctx.add(ComposerPill,{id:'scheduler',show:()=>({label:ctx.t(portal?'accounts':'open'),run:()=>ctx.system.openExternal(url)})});
  }
});
