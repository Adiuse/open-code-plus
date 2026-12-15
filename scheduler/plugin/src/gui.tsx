import {Command, ComposerPill, Plugin} from '@opencode/plugin/gui';
export default Plugin.define({
  i18n:{en:{open:'Open Session Scheduler'},fa:{open:'مدیریت زمان‌بندی پیام‌ها'}},
  setup(ctx){
    const value=ctx.options.url;
    if(typeof value!=='string')return;
    let url:URL;try{url=new URL(value);}catch{return;}
    if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash)return;
    const open=()=>ctx.system.openExternal(url.href);
    ctx.add(Command,()=>({id:'open-scheduler',title:ctx.t('open'),run:open}));
    ctx.add(ComposerPill,{id:'scheduler',show:()=>({label:ctx.t('open'),run:open})});
  }
});
