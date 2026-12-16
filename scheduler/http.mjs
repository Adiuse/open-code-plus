import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateSpec } from './time.mjs';
import { ConfigurationError } from './selection.mjs';

const assets = {'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/portal-client.mjs':['portal-client.mjs','text/javascript; charset=utf-8']};
class AuthorizationError extends Error {}
const SESSION_TTL = 8*3600000, SESSION_CAP = 128;
function equal(a,b) { return typeof a==='string' && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }
async function body(req, maxBody = 16384) {
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new Error('Expected JSON');
  if(Number(req.headers['content-length']||0)>maxBody)throw new Error('Request too large');
  let size=0; const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>maxBody)throw new Error('Request too large');chunks.push(chunk);}
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid JSON object');
  return value;
}
function only(value,allowed){if(Object.keys(value).some(k=>!allowed.includes(k)))throw new Error('Invalid field');}
function revision(value){if(!Number.isSafeInteger(value)||value<1)throw new Error('Invalid revision');return value;}
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const safeMessage=e=>e instanceof ConfigurationError?e.message+' ('+e.reason+')':typeof e?.message==='string'&&/^(Invalid|Choose|Use YYYY|Local time|Message must|Interval must|Schedule |Occurrence |Action not permitted|Expected JSON|Request too large|Destination is)/.test(e.message)?e.message:'Request could not be completed; check local server and project settings.';

export function createHttp({store,adapter,account,token,port,portalPort=0,maxMessageBytes=65536,clock=Date.now}){
  const host=`127.0.0.1:${port}`,origin=`http://${host}`,cookie=`oc_sched_${port}`;
  const portalOrigin=portalPort?`http://127.0.0.1:${portalPort}`:null;
  let authFailures=0,authWindow=0; const sessions=new Map(),portalSessions=new Map(),pairingCodes=new Map();
  function prune(now){for(const map of [sessions,portalSessions,pairingCodes])for(const [id,expires] of map)if(expires<=now)map.delete(id);}
  function grant(map,now){while(map.size>=SESSION_CAP)map.delete(map.keys().next().value);const id=randomBytes(32).toString('hex');map.set(id,now+SESSION_TTL);return id;}
  function rateLimited(now){if(now-authWindow>=60000){authWindow=now;authFailures=0;}return authFailures>=10;}
  async function validateDestination(v){await adapter.verify(v.spec.projectId,v.spec.sessionId);if(v.spec.selection||adapter.gateway){const selection=await adapter.validateSelection(v.spec.projectId,v.spec.sessionId,v.spec.selection);if(selection)v.spec.selection=selection;}}
  const server=createServer({requestTimeout:30000,headersTimeout:10000,keepAliveTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if(req.headers.host!==host){json(res,403,{error:'Invalid host'});return;}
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
        const offset=u.searchParams.get('offset')??'0';if(!/^\d+$/.test(offset)||!Number.isSafeInteger(Number(offset)))throw new Error('Invalid history offset');
        json(res,200,{account:{id:account.id,name:account.name},portal:{enabled:!!portalOrigin,port:portalPort},schedules:store.list(),history:store.history(100,Number(offset))});return;
      }
      if(path==='/api/overview'&&req.method==='GET'){
        // A central overview needs only metadata, never prompt text or provider secrets.
        const schedules=store.list().map(s=>({id:s.id,accountId:s.accountId,sessionId:s.spec.sessionId,projectId:s.spec.projectId,timezone:s.spec.timezone,enabled:s.enabled,next_due:s.next_due,pending_count:s.pending_count,latest_status:s.latest_status}));
        json(res,200,{account:{id:account.id,name:account.name},schedules});return;
      }
      if(path==='/api/sessions'&&req.method==='GET'){
        const projects=await adapter.list();requireAuth();json(res,200,{projects,warnings:Array.isArray(adapter.warnings)?adapter.warnings:[]});return;
      }
      if(path==='/api/options'&&req.method==='GET'){
        const project=u.searchParams.get('project'),session=u.searchParams.get('session');
        if(!project||!session)throw new Error('Choose a project and session');
        const catalog=await adapter.catalog(project,session);requireAuth();json(res,200,catalog);return;
      }
      if(path==='/api/schedules'&&req.method==='POST'){
        const v=validateSpec(await body(req,maxMessageBytes*6+8192),clock(),maxMessageBytes);requireAuth();await validateDestination(v);requireAuth();json(res,201,store.create(v.spec,v.first,clock()));return;
      }
      const m=path.match(/^\/api\/schedules\/([0-9a-f-]{36})$/);
      if(m&&req.method==='PUT'){
        const input=await body(req,maxMessageBytes*6+8192), rev=revision(input.revision);requireAuth();
        if(Object.hasOwn(input,'enabled')){only(input,['revision','enabled']);if(typeof input.enabled!=='boolean')throw new Error('Invalid enabled flag');json(res,200,store.setEnabled(m[1],rev,input.enabled,clock()));return;}
        const {revision:_,...spec}=input;const v=validateSpec(spec,clock(),maxMessageBytes);await validateDestination(v);requireAuth();json(res,200,store.replace(m[1],rev,v.spec,v.first,clock()));return;
      }
      if(m&&req.method==='DELETE'){const input=await body(req);only(input,['revision']);requireAuth();store.remove(m[1],revision(input.revision),clock());json(res,200,{ok:true});return;}
      const o=path.match(/^\/api\/occurrences\/([0-9a-f]{64})$/);
      if(o&&req.method==='POST'){const input=await body(req);only(input,['action']);requireAuth();store.resolve(o[1],input.action,clock());json(res,200,{ok:true});return;}
      json(res,404,{error:'Not found'});
    }catch(e){if(!res.headersSent&&!res.destroyed)json(res,e instanceof AuthorizationError?401:400,{error:e instanceof AuthorizationError?'Local login required':safeMessage(e)});else if(!res.destroyed)res.end();}
  });
  server.maxConnections=64;
  return server;
}
