import {Command, ComposerPill, Panel, SettingsPage, Style, Ipc, Plugin} from '@opencode/plugin/gui';
import {Schema} from 'effect';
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
    ctx.add(Panel,{id:'scheduler',region:'side',width:520,list:()=>[{id:'scheduler',title:'Session Scheduler',closable:'compact' as const}],
      render:props=> <SchedulerPanel api={api} copy={copy} currentSession={()=>({id:props.session.id,url:props.session.server.url})}/>});
    ctx.add(SettingsPage,{id:ctx.id,title:'Session Scheduler',render:()=> <SchedulerPanel api={api} copy={copy}/>});
  }
});
