import {lstat,open,rename,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {createSchedulerApi,AuthorizationError,only,readJsonBody,safeMessage} from './api.mjs';
import {random,validKey,validAccount,validPort,derive,seal,unseal,WINDOW} from './native-crypto.mjs';
const respond=(res,status,value)=>{if(!res.destroyed&&!res.headersSent){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));}};
const reject=()=>new AuthorizationError();
export function createNativeService({store,adapter,account,port,maxMessageBytes,clock=Date.now}){
  if(!validAccount(account.id)||!validPort(port))throw new Error('Invalid native service identity');
  const maxRequest=(maxMessageBytes??65536)*9+32768;
  const dispatch=createSchedulerApi({store,adapter,account,maxMessageBytes,clock}),db=store.db,invitations=new Map();
  // Fresh owner key for each service lifetime; never reused as browser token.
  const ownerId=random(),ownerKey=random();let ownerPath,started=false;
  db.exec(`CREATE TABLE IF NOT EXISTS native_links(id TEXT PRIMARY KEY,key TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS native_replays(link TEXT NOT NULL,request TEXT NOT NULL,expires INTEGER NOT NULL,PRIMARY KEY(link,request));
    CREATE INDEX IF NOT EXISTS native_replays_expiry ON native_replays(expires);`);
  const identity=()=>({id:account.id,name:account.name});
  const get=id=>db.prepare('SELECT * FROM native_links WHERE id=?').get(id);
  const revoke=id=>{db.prepare('DELETE FROM native_links WHERE id=?').run(id);db.prepare('DELETE FROM native_replays WHERE link=?').run(id);};
  function prune(){const now=clock();for(const [id,i] of invitations)if(i.expires<=now)invitations.delete(id);}
  function guard(req){if(req.method!=='POST'||req.headers.origin!==undefined||req.headers.cookie!==undefined||req.headers.authorization!==undefined||req.headers['sec-fetch-site']!==undefined||req.headers.host!==`127.0.0.1:${port}`)throw reject();}
  function replay(id,request,at){const now=clock();if(!validKey(request)||!Number.isSafeInteger(at)||Math.abs(at-now)>WINDOW)throw reject();
    const high=Math.max(now,Number(db.prepare("SELECT value FROM meta WHERE key='nativeReplayClock'").get()?.value??0));
    if(at<high-WINDOW)throw reject();
    db.prepare("INSERT INTO meta(key,value) VALUES('nativeReplayClock',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(high));
    db.prepare('DELETE FROM native_replays WHERE expires<=?').run(high);
    if(db.prepare('SELECT count(*) AS n FROM native_replays WHERE link=?').get(id).n>=4096)throw reject();
    if(!db.prepare('INSERT OR IGNORE INTO native_replays VALUES(?,?,?)').run(id,request,now+2*WINDOW+1000).changes)throw reject();
  }
  async function ownerDispatch(op,input,authorized){
    authorized();
    if(op==='identity'){only(input,[]);return {account:identity(),port};}
    if(op==='invite'){only(input,[]);prune();if(invitations.size>=16)throw new Error('Invalid: too many pending invitations');const id=random(),secret=random(),expires=clock()+300000;invitations.set(id,{secret,expires});return {code:`ocs1.${account.id}.${port}.${id}.${secret}`,expires};}
    if(op==='links'){only(input,[]);return {links:db.prepare('SELECT id,created FROM native_links ORDER BY created').all()};}
    if(op==='revoke'){only(input,['id']);if(!validKey(input.id))throw reject();revoke(input.id);return {ok:true};}
    if(op==='cancelInvites'){only(input,[]);invitations.clear();return {ok:true};}
    return dispatch(op,input,authorized);
  }
  async function handle(req,res){
    try{
      guard(req);if(!started||!['/api/native/enroll','/api/native/rpc','/api/native/owner'].includes(req.url))throw reject();
      const body=await readJsonBody(req,maxRequest);only(body,['account','id','box']);
      if(body.account!==account.id||!validKey(body.id))throw reject();
      const id=body.id;
      if(req.url==='/api/native/enroll'){
        prune();const invite=invitations.get(id);if(!invite)throw reject();
        const data=unseal(invite.secret,'enroll',account.id,id,body.box);only(data,['link']);
        if(!validKey(data.link)||data.link===ownerId||get(data.link)||db.prepare('SELECT count(*) AS n FROM native_links').get().n>=128)throw reject();
        const key=derive(invite.secret,account.id,data.link);
        db.prepare('INSERT INTO native_links VALUES(?,?,?)').run(data.link,key,clock());invitations.delete(id);
        respond(res,200,{box:seal(key,'enrolled',account.id,data.link,{account:identity(),link:data.link})});return;
      }
      const owner=req.url==='/api/native/owner';
      const link=owner?(id===ownerId?{key:ownerKey}:null):get(id);if(!link)throw reject();
      const data=unseal(link.key,owner?'owner-request':'request',account.id,id,body.box);only(data,['request','at','op','input']);replay(id,data.request,data.at);
      const authorized=()=>{if(!started||(!owner&&get(id)?.key!==link.key))throw reject();};
      let result;
      try{
        if(!owner&&data.op==='disconnect'){only(data.input,[]);authorized();revoke(id);result={value:{ok:true}};}
        else{const value=await (owner?ownerDispatch(data.op,data.input,authorized):dispatch(data.op,data.input,authorized));authorized();result={value};}
      }catch(e){result={error:safeMessage(e),status:e instanceof AuthorizationError?401:400};}
      respond(res,200,{box:seal(link.key,owner?'owner-response':'response',account.id,id,{account:identity(),request:data.request,...result})});
    }catch{respond(res,401,{error:'Native connection rejected'});}
  }
  async function start(dir){
    const info=await lstat(dir);if(!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o077)!==0)throw new Error('Unsafe native owner directory');
    const path=join(dir,'native-owner.json');
    try{const old=await lstat(path);if(!old.isFile()||old.uid!==process.getuid()||(old.mode&0o077)!==0)throw new Error('Unsafe native owner file');}catch(e){if(e.code!=='ENOENT')throw e;}
    const tmp=join(dir,'.native-owner-'+random()),f=await open(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{await f.writeFile(JSON.stringify({account:account.id,port,id:ownerId,key:ownerKey}));await f.sync();await f.close();await rename(tmp,path);ownerPath=path;started=true;}
    catch(e){await f.close().catch(()=>{});await unlink(tmp).catch(()=>{});throw e;}
  }
  async function close(){started=false;invitations.clear();if(ownerPath){try{await unlink(ownerPath);}catch(e){if(e.code!=='ENOENT')throw e;}}}
  return {handle,start,close};
}
