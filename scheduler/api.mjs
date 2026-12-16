import {validateSpec} from './time.mjs';
import {ConfigurationError} from './selection.mjs';

export class AuthorizationError extends Error {}
export const OPERATIONS=Object.freeze(['state','overview','sessions','options','create','replace','setEnabled','remove','resolve']);
export const isObject=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
export function only(value,allowed){if(!isObject(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw new Error('Invalid field');}
export function revision(value){if(!Number.isSafeInteger(value)||value<1)throw new Error('Invalid revision');return value;}
export function safeMessage(e){
  return e instanceof AuthorizationError?'Authorization expired or revoked':
    e instanceof ConfigurationError?e.message+' ('+e.reason+')':
    typeof e?.message==='string'&&/^(Invalid|Choose|Use YYYY|Local time|Message must|Interval must|Schedule |Occurrence |Action not permitted|Expected JSON|Request too large|Destination is)/.test(e.message)?e.message:
    'Request could not be completed; check local server and project settings.';
}
const scheduleId=id=>{if(typeof id!=='string'||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(id))throw new Error('Invalid schedule ID');return id;};
const occurrenceId=id=>{if(typeof id!=='string'||!(/^[0-9a-f]{64}$/.test(id)))throw new Error('Invalid occurrence ID');return id;};
const projectId=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9_-]{1,62}$/.test(value);
const sessionId=value=>typeof value==='string'&&/^ses_[A-Za-z0-9_-]{1,196}$/.test(value);
export async function readJsonBody(req,maxBody=16384){
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new Error('Expected JSON');
  if(Number(req.headers['content-length']||0)>maxBody)throw new Error('Request too large');
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>maxBody)throw new Error('Request too large');chunks.push(chunk);}
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!isObject(value))throw new Error('Invalid JSON object');
  return value;
}
// Every surface uses the same validation, authorization fences and store transactions.
// Neither a browser route nor a Desktop IPC may bypass this account-local API.
export function createSchedulerApi({store,adapter,account,portalPort=0,maxMessageBytes=65536,clock=Date.now}){
  if(store.account!==account.id)throw new Error('Store belongs to another account');
  const identity=()=>({id:account.id,name:account.name});
  async function validateDestination(v,authorized){
    authorized();await adapter.verify(v.spec.projectId,v.spec.sessionId);authorized();
    if(v.spec.selection||adapter.gateway){
      const selection=await adapter.validateSelection(v.spec.projectId,v.spec.sessionId,v.spec.selection);
      authorized();if(selection)v.spec.selection=selection;
    }
  }
  return async function dispatch(op,input,authorized){
    if(typeof authorized!=='function')throw new AuthorizationError();
    authorized();if(!OPERATIONS.includes(op)||!isObject(input))throw new Error('Invalid operation');
    switch(op){
      case 'state':{
        only(input,['offset','scheduleOffset','scheduleLimit','includeHistory']);const offset=input.offset??0;
        if(!Number.isSafeInteger(offset)||offset<0)throw new Error('Invalid history offset');
        const scheduleOffset=input.scheduleOffset??0,limit=input.scheduleLimit,includeHistory=input.includeHistory??true;
        if(!Number.isSafeInteger(scheduleOffset)||scheduleOffset<0||limit!==undefined&&(!Number.isSafeInteger(limit)||limit<1||limit>100)||typeof includeHistory!=='boolean')throw new Error('Invalid schedule page');
        const rows=store.list(limit===undefined?-1:limit+1,scheduleOffset);
        const result={account:identity(),portal:{enabled:!!portalPort,port:portalPort},schedules:limit===undefined?rows:rows.slice(0,limit),history:includeHistory?store.history(100,offset):[],...(limit===undefined?{}:{moreSchedules:rows.length>limit})};
        authorized();return result;
      }
      case 'overview':{
        only(input,[]);
        const schedules=store.list().map(s=>({id:s.id,accountId:s.accountId,sessionId:s.spec.sessionId,projectId:s.spec.projectId,timezone:s.spec.timezone,enabled:s.enabled,next_due:s.next_due,pending_count:s.pending_count,latest_status:s.latest_status}));
        authorized();return {account:identity(),schedules};
      }
      case 'sessions':{
        only(input,[]);const projects=await adapter.list();authorized();return {projects,warnings:Array.isArray(adapter.warnings)?adapter.warnings:[]};
      }
      case 'options':{
        only(input,['project','session']);if(!projectId(input.project)||!sessionId(input.session))throw new Error('Choose a project and session');
        const catalog=await adapter.catalog(input.project,input.session);authorized();return catalog;
      }
      case 'create':{
        only(input,['spec','creationId']);const id=input.creationId===undefined?undefined:scheduleId(input.creationId);const v=validateSpec(input.spec,clock(),maxMessageBytes);await validateDestination(v,authorized);authorized();
        return store.create(v.spec,v.first,clock(),id);
      }
      case 'replace':{
        only(input,['id','revision','spec']);const id=scheduleId(input.id),rev=revision(input.revision),v=validateSpec(input.spec,clock(),maxMessageBytes);
        await validateDestination(v,authorized);authorized();return store.replace(id,rev,v.spec,v.first,clock());
      }
      case 'setEnabled':{
        only(input,['id','revision','enabled']);if(typeof input.enabled!=='boolean')throw new Error('Invalid enabled flag');
        authorized();return store.setEnabled(scheduleId(input.id),revision(input.revision),input.enabled,clock());
      }
      case 'remove':{
        only(input,['id','revision']);authorized();store.remove(scheduleId(input.id),revision(input.revision),clock());return {ok:true};
      }
      case 'resolve':{
        only(input,['id','action']);if(!['retry','abandon','release','ack_configuration'].includes(input.action))throw new Error('Invalid occurrence action');
        authorized();store.resolve(occurrenceId(input.id),input.action,clock());return {ok:true};
      }
    }
  };
}
