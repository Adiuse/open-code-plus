import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateSpec } from './time.mjs';

const assets = {'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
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
const safeMessage=e=>typeof e?.message==='string'&&/^(Invalid|Choose|Use YYYY|Local time|Message must|Interval must|Schedule |Occurrence |Action not permitted|Expected JSON|Request too large|Destination is)/.test(e.message)?e.message:'Request could not be completed; check local server and project settings.';

export function createHttp({store,adapter,account,token,port,maxMessageBytes=65536,clock=Date.now}){
  const host=`127.0.0.1:${port}`,origin=`http://${host}`,cookie=`oc_sched_${port}`;
  let authFailures=0,authWindow=0; const sessions=new Map();
  function prune(now){for(const [id,expires] of sessions)if(expires<=now)sessions.delete(id);}
  const server=createServer({requestTimeout:30000,headersTimeout:10000,keepAliveTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if(req.headers.host!==host){json(res,403,{error:'Invalid host'});return;}
    if(!['GET','POST','PUT','DELETE'].includes(req.method)){json(res,405,{error:'Method not allowed'});return;}
    if(req.method!=='GET'&&req.headers.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
    try {
      if(!req.url?.startsWith('/')||req.url.startsWith('//')){json(res,400,{error:'Invalid request target'});return;}
      const u=new URL(req.url,origin),path=u.pathname;
      if(u.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
      if(req.method==='GET'&&Object.hasOwn(assets,path)){
        const [name,type]=assets[path];const data=await readFile(new URL(`./public/${name}`,import.meta.url));res.writeHead(200,{'Content-Type':type});res.end(data);return;
      }
      const sessionId=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
      const now=clock(); prune(now);
      if(path==='/api/login'&&req.method==='POST'){
        if(now-authWindow>=60000){authWindow=now;authFailures=0;}
        if(authFailures>=10){json(res,429,{error:'Wait before trying again'});return;}
        const input=await body(req);only(input,['token']);
        if(!equal(input.token,token)){authFailures++;json(res,401,{error:'Invalid local access token'});return;}
        authFailures=0;
        if(sessionId)sessions.delete(sessionId);
        while(sessions.size>=SESSION_CAP)sessions.delete(sessions.keys().next().value);
        const id=randomBytes(32).toString('hex');sessions.set(id,now+SESSION_TTL);
        // Never expose the persistent owner token as a browser cookie. Sessions expire server-side and are revoked at logout/restart.
        res.setHeader('Set-Cookie',`${cookie}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);json(res,200,{ok:true});return;
      }
      if(!sessionId||!sessions.has(sessionId)){json(res,401,{error:'Local login required'});return;}
      if(path==='/api/logout'&&req.method==='POST'){
        only(await body(req),[]);sessions.delete(sessionId);res.setHeader('Set-Cookie',`${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);json(res,200,{ok:true});return;
      }
      if(path==='/api/state'&&req.method==='GET'){
        const offset=u.searchParams.get('offset')??'0';if(!/^\d+$/.test(offset)||!Number.isSafeInteger(Number(offset)))throw new Error('Invalid history offset');
        json(res,200,{account:{id:account.id,name:account.name},schedules:store.list(),history:store.history(100,Number(offset))});return;
      }
      if(path==='/api/sessions'&&req.method==='GET'){
        const projects=await adapter.list();json(res,200,{projects,warnings:Array.isArray(adapter.warnings)?adapter.warnings:[]});return;
      }
      if(path==='/api/schedules'&&req.method==='POST'){
        const v=validateSpec(await body(req,maxMessageBytes*6+8192),clock(),maxMessageBytes);await adapter.verify(v.spec.projectId,v.spec.sessionId);json(res,201,store.create(v.spec,v.first,clock()));return;
      }
      const m=path.match(/^\/api\/schedules\/([0-9a-f-]{36})$/);
      if(m&&req.method==='PUT'){
        const input=await body(req,maxMessageBytes*6+8192), rev=revision(input.revision);
        if(Object.hasOwn(input,'enabled')){only(input,['revision','enabled']);if(typeof input.enabled!=='boolean')throw new Error('Invalid enabled flag');json(res,200,store.setEnabled(m[1],rev,input.enabled,clock()));return;}
        const {revision:_,...spec}=input;const v=validateSpec(spec,clock(),maxMessageBytes);await adapter.verify(v.spec.projectId,v.spec.sessionId);json(res,200,store.replace(m[1],rev,v.spec,v.first,clock()));return;
      }
      if(m&&req.method==='DELETE'){const input=await body(req);only(input,['revision']);store.remove(m[1],revision(input.revision),clock());json(res,200,{ok:true});return;}
      const o=path.match(/^\/api\/occurrences\/([0-9a-f]{64})$/);
      if(o&&req.method==='POST'){const input=await body(req);only(input,['action']);store.resolve(o[1],input.action,clock());json(res,200,{ok:true});return;}
      json(res,404,{error:'Not found'});
    }catch(e){if(!res.headersSent&&!res.destroyed)json(res,400,{error:safeMessage(e)});else if(!res.destroyed)res.end();}
  });
  server.maxConnections=64;
  return server;
}
