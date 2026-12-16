import {request} from 'node:http';
import {lstat,readdir,mkdir,open,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {random,validAccount,validKey,validPort,derive,seal,unseal,parseInvitation,MAX_WIRE} from './native-crypto.mjs';
const owner=()=>process.getuid();
export class NativeError extends Error{constructor(kind,message,status){super(message);this.kind=kind;this.status=status;}}
const bad=()=>new NativeError('connection','Unsafe or invalid Scheduler connection');
async function privateDir(path){const s=await lstat(path);if(!s.isDirectory()||s.uid!==owner()||(s.mode&0o077)!==0)throw bad();}
async function readPrivate(path){
  let f;try{f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}catch(e){if(e.code==='ELOOP')throw bad();throw e;}
  try{const s=await f.stat();if(!s.isFile()||s.uid!==owner()||(s.mode&0o077)!==0||s.size>8192)throw bad();return JSON.parse(await f.readFile('utf8'));}finally{await f.close();}
}
function post(target,path,data,signal){
  return new Promise((resolve,reject)=>{
    const payload=JSON.stringify(data);if(Buffer.byteLength(payload)>MAX_WIRE)return reject(new Error('Request too large'));
    const req=request({...target,path,method:'POST',agent:false,signal,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload)}},res=>{
      const chunks=[];let n=0;res.on('data',c=>{n+=c.length;if(n>MAX_WIRE)req.destroy(new Error('Response too large'));else chunks.push(c);});
      res.on('error',reject);res.on('end',()=>{try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(res.statusCode!==200){const e=new NativeError('connection',res.statusCode===401?'Connection rejected or revoked':'Scheduler connection could not be verified',res.statusCode);throw e;}resolve(value);}catch(e){reject(e);}});
    });
    const timer=setTimeout(()=>req.destroy(new Error('Scheduler service timed out')),90000);timer.unref?.();req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end(payload);
  });
}
const rpcPath='/api/native/rpc';
const remote=port=>({hostname:'127.0.0.1',port});
const ops=new Set(['state','overview','history','sessions','options','create','replace','setEnabled','remove','resolve']);
export class NativeClient {
  /** @param {{home?:string,accountId?:string}} [options] */
  constructor({home=homedir(),accountId}={}){
    if(accountId!==undefined&&!validAccount(accountId))throw new Error('Invalid configured accountId');
    this.root=join(home,'.local/state/opencode-orchestrator');this.configured=accountId;this.links=join(this.root,'.desktop-links');this.enrolling=new Set();this.names=new Map();
  }
  async localId(){
    if(this.configured)return this.configured;
    let entries;try{entries=await readdir(this.root,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return null;throw e;}
    const ids=[];
    for(const entry of entries){if(!entry.isDirectory()||!validAccount(entry.name))continue;try{await privateDir(join(this.root,entry.name,'scheduler'));ids.push(entry.name);}catch(e){if(e.code!=='ENOENT')throw e;}}
    if(ids.length>1)throw new Error('Set the plugin accountId once; several local account directories exist');return ids[0]??null;
  }
  async ownerCredential(id){
    if(!validAccount(id)||id!==await this.localId())throw bad();
    const dir=join(this.root,id,'scheduler');await privateDir(dir);
    const v=await readPrivate(join(dir,'native-owner.json'));
    if(v.account!==id||!validPort(v.port)||!validKey(v.id)||!validKey(v.key))throw bad();return v;
  }
  async local(id,op,input,signal){return this.encrypted(await this.ownerCredential(id),op,input,signal,true);}
  async linkIds(){
    try{await privateDir(this.links);return (await readdir(this.links)).filter(f=>f.endsWith('.json')&&validAccount(f.slice(0,-5))).map(f=>f.slice(0,-5));}catch(e){if(e.code==='ENOENT')return [];throw e;}
  }
  async link(id){
    if(!validAccount(id)||id===await this.localId())throw bad();await privateDir(this.links);
    const v=await readPrivate(join(this.links,id+'.json'));
    if(v.account!==id||!validPort(v.port)||!validKey(v.id)||!validKey(v.key)||typeof v.name!=='string')throw bad();return v;
  }
  async encrypted(link,op,input,signal,owner=false){
    const requestId=random(),box=seal(link.key,owner?'owner-request':'request',link.account,link.id,{request:requestId,at:Date.now(),op,input});
    const r=await post(remote(link.port),owner?'/api/native/owner':rpcPath,{account:link.account,id:link.id,box},signal);
    const decoded=unseal(link.key,owner?'owner-response':'response',link.account,link.id,r.box);
    if(decoded.account?.id!==link.account||decoded.request!==requestId)throw bad();
    if(decoded.error){throw new NativeError(decoded.status===401?'authorization':'validation',decoded.error,decoded.status);}return decoded.value;
  }
  async rpc(account,op,input={},signal){
    if(!validAccount(account)||!ops.has(op))throw bad();
    if(account===await this.localId())return this.local(account,op,input,signal);
    return this.encrypted(await this.link(account),op,input,signal);
  }
  async accounts(signal){
    const list=[],id=await this.localId();
    if(id){try{const r=await this.local(id,'identity',{},signal);list.push({...r.account,local:true,port:r.port,online:true});}catch{list.push({id,name:id,local:true,online:false});}}
    for(const account of await this.linkIds()){if(account===id)continue;try{const l=await this.link(account);list.push({id:account,name:this.names.get(account)??l.name,port:l.port,local:false});}catch{list.push({id:account,name:account,local:false,online:false});}}
    return list;
  }
  async ownerAction(op,input,signal){
    if(!['invite','links','revoke','cancelInvites'].includes(op))throw bad();const id=await this.localId();if(!id)throw new Error('No local Scheduler account configured');return this.local(id,op,input,signal);
  }
  async connect(code,signal){
    const {account,port,id,secret}=parseInvitation(code);
    if(account===await this.localId()||this.enrolling.has(account))throw new Error('Account already configured');
    this.enrolling.add(account);
    try{
      await mkdir(this.links,{recursive:true,mode:0o700});await privateDir(this.links);
      if((await this.linkIds()).includes(account))throw new Error('Account already connected; disconnect or forget it first');
      // Reserve file before consuming the one-time invitation. Never replace another window's link.
      const path=join(this.links,account+'.json'),f=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      const link=random(),key=derive(secret,account,link);let saved=false;
      try{
        await f.writeFile(JSON.stringify({account,port,id:link,key,name:account}));await f.sync();
        const dir=await open(this.links,constants.O_RDONLY|constants.O_DIRECTORY);try{await dir.sync();}finally{await dir.close();}saved=true;
        const r=await post(remote(port),'/api/native/enroll',{account,id,box:seal(secret,'enroll',account,id,{link})},signal);
        const v=unseal(key,'enrolled',account,link,r.box);
        if(v.account?.id!==account||v.link!==link||typeof v.account.name!=='string')throw bad();
        // Never replace a link file after enrollment: another Desktop process may have forgotten it.
        // Authenticated display names can be refreshed without mutating persistent credentials.
        this.names.set(account,v.account.name);
        return {id:account,name:v.account.name,local:false,port};
      }catch(e){if(saved){throw new NativeError('connection','Connection rejected or outcome unknown; refresh accounts, then verify or forget the saved connection.')}throw e;}
      finally{await f.close();if(!saved)await unlink(path);}
    }finally{this.enrolling.delete(account);}
  }
  async disconnect(account,forget,signal){
    if(!validAccount(account)||account===await this.localId()||this.enrolling.has(account))throw bad();
    this.enrolling.add(account);try{await privateDir(this.links);const path=join(this.links,account+'.json');
      if(!forget){const credential=await this.link(account);await this.encrypted(credential,'disconnect',{},signal);
        const current=await this.link(account);if(current.id!==credential.id)throw new NativeError('connection','Connection changed; refresh accounts before removing it.');}
      await unlink(path);this.names.delete(account);return {ok:true};}finally{this.enrolling.delete(account);}
  }
}
