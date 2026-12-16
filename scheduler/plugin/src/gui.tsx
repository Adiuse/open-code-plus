import {Command, ComposerPill, Panel, SettingsPage, Style, Ipc, Plugin} from '@opencode/plugin/gui';
import {Schema} from 'effect';
import {ErrorBoundary, type JSX} from 'solid-js';
import {SchedulerPanel,css} from './panel';
// The Vite GUI bundle contains both setups; Node code is only called by main.
import {NativeClient,NativeError} from '../../native-client.mjs';

const contract=(id:string)=>Ipc.define({id:id+'.native',methods:{
  accounts:{output:Schema.Unknown},
  rpc:{input:Schema.Struct({account:Schema.String,op:Schema.String,input:Schema.Unknown}),output:Schema.Unknown},
  owner:{input:Schema.Struct({op:Schema.String,input:Schema.Unknown}),output:Schema.Unknown},
  connect:{input:Schema.String,output:Schema.Unknown},
  disconnect:{input:Schema.Struct({account:Schema.String,forget:Schema.Boolean}),output:Schema.Unknown}
}});
// Keep a visible, bounded diagnostic instead of letting the host silently
// remove a contribution when its view fails to mount. No RPC or prompt
// contents are included in this error surface.
function renderDiagnostic(error:unknown):string {
  const name=error instanceof Error&&/^(Error|TypeError|ReferenceError|RangeError|SyntaxError)$/.test(error.name)?error.name:'RenderError';
  const msg=error instanceof Error?error.message:'';
  const known=/^(?:[A-Za-z_$][\w.$]* is (?:not defined|not a function)|Cannot read properties of (?:undefined|null) \(reading '[A-Za-z_$][\w$]*'\))$/.test(msg);
  return known&&msg.length<=120?name+': '+msg:name;
}
function SchedulerView(props:{children:JSX.Element}){
  return <ErrorBoundary fallback={(error,reset)=>{
    const code=renderDiagnostic(error);console.error('[Scheduler] renderer failed:',code);
    return <div class="ocs-native"><header class="sc-header"><h2>Session Scheduler</h2></header><main class="sc-body"><div role="alert" class="sc-notice"><h3>Scheduler interface could not render</h3><p>{code}</p><p>Background schedules are not changed. Retry the view, or report this diagnostic.</p></div><button class="sc-primary" onClick={reset}>Retry view</button></main></div>;
  }}>{props.children}</ErrorBoundary>;
}
export default Plugin.define({
  main(ctx){
    const client=new NativeClient({accountId:ctx.options.accountId as string|undefined});
    // Error messages crossing IPC are deliberately bounded; never include filesystem paths, keys or transport errors.
    const safe=async(work:()=>Promise<unknown>)=>{try{return {ok:true,value:await work()};}catch(e){const message=e instanceof Error?e.message:'';
      const kind=e instanceof NativeError?e.kind:'connection';
      return {ok:false,error:{kind,message:/^(Invalid|Choose|Use YYYY|Local time|Message must|Interval must|Schedule |Occurrence |Action not permitted|Destination is|Authorization expired|Connection rejected|Account already|Set the plugin|No local Scheduler|Unsafe or invalid|Request too large|Scheduler service timed out|Request could not)/.test(message)?message:'Scheduler unavailable or connection rejected. Check the service and account.'}};}};
    ctx.provide(contract(ctx.id),{
      accounts:(_,caller)=>safe(()=>client.accounts(caller.signal)),
      rpc:(v,caller)=>safe(()=>client.rpc(v.account,v.op,v.input,caller.signal)),
      owner:(v,caller)=>safe(()=>client.ownerAction(v.op,v.input,caller.signal)),
      connect:(v,caller)=>safe(()=>client.connect(v,caller.signal)),
      disconnect:(v,caller)=>safe(()=>client.disconnect(v.account,v.forget,caller.signal))
    });
  },
  setup(ctx){
    const api=ctx.main(contract(ctx.id));
    const copy=(value:string)=>ctx.system.copy(value);ctx.add(Style,css);
    const open=()=>{const session=ctx.sessions.current();if(session)ctx.layout.open(ctx.id+':scheduler',session,{tab:'select'});else ctx.layout.settings(ctx.id);};
    ctx.add(Command,()=>({id:'open-scheduler',title:'Open Session Scheduler',run:open}));
    ctx.add(Command,()=>({id:'open-scheduler-accounts',title:'Manage Scheduler Accounts',run:()=>ctx.layout.settings(ctx.id)}));
    ctx.add(ComposerPill,{id:'scheduler',show:props=>({label:'Scheduler',run:()=>ctx.layout.open(ctx.id+':scheduler',props.session,{tab:'select'})})});
    const schedulerTab={id:'scheduler',title:'Session Scheduler',closable:'compact' as const};
    ctx.add(Panel,{id:'scheduler',region:'side',width:520,list:()=>[schedulerTab],
      render:props=> <SchedulerView><SchedulerPanel api={api} copy={copy} currentSession={()=>{const s=props.session;return s?.id&&s.server?.url?{id:s.id,url:s.server.url}:undefined;}}/></SchedulerView>});
    ctx.add(SettingsPage,{id:ctx.id,title:'Session Scheduler',render:()=> <SchedulerView><SchedulerPanel api={api} copy={copy}/></SchedulerView>});
  }
});
