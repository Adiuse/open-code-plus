import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createSchedulerApi,AuthorizationError,readJsonBody as body,only,revision,safeMessage } from './api.mjs';

const assets = {'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/portal-client.mjs':['portal-client.mjs','text/javascript; charset=utf-8']};
const SESSION_TTL = 8*3600000, SESSION_CAP = 128;
function equal(a,b) { return typeof a==='string' && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};

export function createHttp({store,adapter,account,token,port,portalPort=0,maxMessageBytes=65536,clock=Date.now,native=null,legacyEnabled=true}){
  const host=`127.0.0.1:${port}`,origin=`http://${host}`,cookie=`oc_sched_${port}`;
  const portalOrigin=portalPort?`http://127.0.0.1:${portalPort}`:null;
  let authFailures=0,authWindow=0; const sessions=new Map(),portalSessions=new Map(),pairingCodes=new Map();
  function prune(now){for(const map of [sessions,portalSessions,pairingCodes])for(const [id,expires] of map)if(expires<=now)map.delete(id);}
  function grant(map,now){while(map.size>=SESSION_CAP)map.delete(map.keys().next().value);const id=randomBytes(32).toString('hex');map.set(id,now+SESSION_TTL);return id;}
  function rateLimited(now){if(now-authWindow>=60000){authWindow=now;authFailures=0;}return authFailures>=10;}
  const dispatch=createSchedulerApi({store,adapter,account,portalPort,maxMessageBytes,clock});
  const server=createServer({requestTimeout:30000,headersTimeout:10000,keepAliveTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if(req.headers.host!==host){json(res,403,{error:'Invalid host'});return;}
    // Native IPC transport is separate from the legacy browser/portal.
    if(req.url?.startsWith('/api/native/')){if(!native){json(res,404,{error:'Not found'});return;}await native.handle(req,res);return;}
    if(!legacyEnabled){json(res,404,{error:'Browser companion disabled; use OpenCode Desktop'});return;}
    const isPortal=portalOrigin!==null&&req.headers.origin===portalOrigin;
    if(req.headers.origin&&req.headers.origin!==origin&&!isPortal){json(res,403,{error:'Invalid origin'});return;}
    res.setHeader('X-Scheduler-Account',account.id);
    if(isPortal){
      res.setHeader('Access-Control-Allow-Origin',portalOrigin);
      res.setHeader('Access-Control-Expose-Headers','X-Scheduler-Account');
      res.setHeader('Vary','Origin');
    }
    if(req.method==='OPTIONS'){
      const method=req.headers['access-control-request-method'];
      const headers=String(req.headers['access-control-request-headers']??'').toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
      if(!isPortal||!req.url?.startsWith('/api/')||!['GET','POST','PUT','DELETE'].includes(method)||headers.some(x=>!['authorization','content-type'].includes(x))){json(res,403,{error:'Invalid portal preflight'});return;}
      res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.writeHead(204);res.end();return;
    }
    if(!['GET','POST','PUT','DELETE'].includes(req.method)){json(res,405,{error:'Method not allowed'});return;}
    if(req.method!=='GET'&&req.headers.origin!==origin&&!isPortal){json(res,403,{error:'Invalid origin'});return;}
    try {
      if(!req.url?.startsWith('/')||req.url.startsWith('//')){json(res,400,{error:'Invalid request target'});return;}
      const u=new URL(req.url,origin),path=u.pathname;
      if(u.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
      if(!isPortal&&req.method==='GET'&&Object.hasOwn(assets,path)){
        const [name,type]=assets[path];const data=await readFile(new URL(`./public/${name}`,import.meta.url));res.writeHead(200,{'Content-Type':type});res.end(data);return;
      }
      const localSessionId=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
      const now=clock(); prune(now);
      const sessionId=isPortal?(/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1]):localSessionId;
      const authMap=isPortal?portalSessions:sessions;
      const requireAuth=()=>{if(!sessionId||(authMap.get(sessionId)??0)<=clock())throw new AuthorizationError();};
      if(path==='/api/portal/identity'&&req.method==='GET'){
        if(!isPortal){json(res,403,{error:'Portal not authorized'});return;}
        json(res,200,{account:{id:account.id,name:account.name}});return;
      }
      if(path==='/api/portal/login'&&req.method==='POST'){
        if(!isPortal){json(res,403,{error:'Portal not authorized'});return;}
        if(rateLimited(now)){json(res,429,{error:'Wait before trying again'});return;}
        const input=await body(req);only(input,['token','accountId']);const current=clock();prune(current);
        if(rateLimited(current)){json(res,429,{error:'Wait before trying again'});return;}
        if(input.accountId!==account.id||typeof input.token!=='string'||!pairingCodes.has(input.token)){authFailures++;json(res,401,{error:'Invalid account or one-time pairing code'});return;}
        pairingCodes.delete(input.token);authFailures=0;const access=grant(portalSessions,current);
        json(res,200,{account:{id:account.id,name:account.name},access});return;
      }
      if(path==='/api/login'&&req.method==='POST'){
        if(isPortal){json(res,403,{error:'Use portal login'});return;}
        if(rateLimited(now)){json(res,429,{error:'Wait before trying again'});return;}
        const input=await body(req);only(input,['token']);const current=clock();prune(current);
        if(rateLimited(current)){json(res,429,{error:'Wait before trying again'});return;}
        if(!equal(input.token,token)){authFailures++;json(res,401,{error:'Invalid local access token'});return;}
        authFailures=0;
        if(sessionId)sessions.delete(sessionId);
        const id=grant(sessions,current);
        // Never expose the persistent owner token as a browser cookie. Sessions expire server-side and are revoked at logout/restart.
        res.setHeader('Set-Cookie',`${cookie}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);json(res,200,{ok:true});return;
      }
      requireAuth();
      if(path==='/api/logout'&&req.method==='POST'){
        only(await body(req),[]);requireAuth();authMap.delete(sessionId);if(!isPortal)res.setHeader('Set-Cookie',`${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);json(res,200,{ok:true});return;
      }
      if(path==='/api/portal/pair'&&req.method==='POST'){
        if(!portalOrigin||isPortal){json(res,403,{error:'Pairing requires local account login and explicit portal opt-in'});return;}
        only(await body(req),[]);requireAuth();
        while(pairingCodes.size>=16)pairingCodes.delete(pairingCodes.keys().next().value);
        const code=randomBytes(32).toString('hex'),expires=clock()+5*60000;pairingCodes.set(code,expires);
        json(res,200,{account:{id:account.id,name:account.name},port,portalPort,code,expires});return;
      }
      if(path==='/api/portal/revoke'&&req.method==='POST'){
        if(isPortal){json(res,403,{error:'Revocation of all grants requires local account login'});return;}
        only(await body(req),[]);requireAuth();pairingCodes.clear();portalSessions.clear();json(res,200,{ok:true});return;
      }
      if(path==='/api/state'&&req.method==='GET'){
        const offset=u.searchParams.get('offset')??'0';if(!/^\d+$/.test(offset))throw new Error('Invalid history offset');
        json(res,200,await dispatch('state',{offset:Number(offset)},requireAuth));return;
      }
      if(path==='/api/overview'&&req.method==='GET'){json(res,200,await dispatch('overview',{},requireAuth));return;}
      if(path==='/api/sessions'&&req.method==='GET'){json(res,200,await dispatch('sessions',{},requireAuth));return;}
      if(path==='/api/options'&&req.method==='GET'){json(res,200,await dispatch('options',{project:u.searchParams.get('project'),session:u.searchParams.get('session')},requireAuth));return;}
      if(path==='/api/schedules'&&req.method==='POST'){
        const spec=await body(req,maxMessageBytes*6+8192);json(res,201,await dispatch('create',{spec},requireAuth));return;
      }
      const m=path.match(/^\/api\/schedules\/([0-9a-f-]{36})$/);
      if(m&&req.method==='PUT'){
        const input=await body(req,maxMessageBytes*6+8192), rev=revision(input.revision);requireAuth();
        if(Object.hasOwn(input,'enabled')){only(input,['revision','enabled']);json(res,200,await dispatch('setEnabled',{id:m[1],revision:rev,enabled:input.enabled},requireAuth));return;}
        const {revision:_,...spec}=input;json(res,200,await dispatch('replace',{id:m[1],revision:rev,spec},requireAuth));return;
      }
      if(m&&req.method==='DELETE'){const input=await body(req);only(input,['revision']);json(res,200,await dispatch('remove',{id:m[1],revision:input.revision},requireAuth));return;}
      const o=path.match(/^\/api\/occurrences\/([0-9a-f]{64})$/);
      if(o&&req.method==='POST'){const input=await body(req);only(input,['action']);json(res,200,await dispatch('resolve',{id:o[1],action:input.action},requireAuth));return;}
      json(res,404,{error:'Not found'});
    }catch(e){if(!res.headersSent&&!res.destroyed)json(res,e instanceof AuthorizationError?401:400,{error:e instanceof AuthorizationError?'Local login required':safeMessage(e)});else if(!res.destroyed)res.end();}
  });
  server.maxConnections=64;
  return server;
}
