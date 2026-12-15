import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {validateSpec} from './time.mjs';
const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8']};
function equal(a,b){if(typeof a!=='string'||a.length!==b.length)return false;return timingSafeEqual(Buffer.from(a),Buffer.from(b));}
async function body(req){if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new Error('Expected JSON');let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>131072)throw new Error('Request too large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
const json=(res,status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
const safeMessage=e=>typeof e?.message==='string'&&/^(Invalid|Choose|Use YYYY|Local time|Message must|Interval must|Schedule |Occurrence |Action not permitted|Expected JSON|Request too large|Destination is)/.test(e.message)?e.message:'Request could not be completed; check local server and project settings.';
export function createHttp({store,adapter,account,token,port,clock=Date.now}){const host=`127.0.0.1:${port}`,origin=`http://${host}`,cookie=`oc_sched_${port}`;let authFailures=0,authWindow=0;return createServer(async(req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if(req.headers.host!==host){json(res,403,{error:'Invalid host'});return;}if(!['GET','POST','PUT','DELETE'].includes(req.method)){json(res,405,{error:'Method not allowed'});return;}
    if(req.method!=='GET'&&req.headers.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
    const u=new URL(req.url,origin),path=u.pathname;
    try{if(req.method==='GET'&&Object.hasOwn(assets,path)){const [name,type]=assets[path];res.writeHead(200,{'Content-Type':type});res.end(await readFile(new URL(`./public/${name}`,import.meta.url)));return;}
      if(path==='/api/login'&&req.method==='POST'){const now=clock();if(now-authWindow>60000){authWindow=now;authFailures=0;}if(authFailures>=10){json(res,429,{error:'Wait before trying again'});return;}const input=await body(req);if(!equal(input.token,token)){authFailures++;json(res,401,{error:'Invalid local access token'});return;}authFailures=0;res.setHeader('Set-Cookie',`${cookie}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);json(res,200,{ok:true});return;}
      const cookieValue=req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);if(!equal(cookieValue,token)){json(res,401,{error:'Local login required'});return;}
      if(path==='/api/logout'&&req.method==='POST'){res.setHeader('Set-Cookie',`${cookie}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);json(res,200,{ok:true});return;}
      if(path==='/api/state'&&req.method==='GET'){json(res,200,{account:{id:account.id,name:account.name},schedules:store.list(),history:store.history(100,Math.max(0,Math.min(100000,Number(u.searchParams.get('offset'))||0)))});return;}
      if(path==='/api/sessions'&&req.method==='GET'){json(res,200,{projects:await adapter.list()});return;}
      if(path==='/api/schedules'&&req.method==='POST'){const v=validateSpec(await body(req),clock());await adapter.verify(v.spec.projectId,v.spec.sessionId);json(res,201,store.create(v.spec,v.first,clock()));return;}
      const m=path.match(/^\/api\/schedules\/([0-9a-f-]{36})$/);if(m&&req.method==='PUT'){const input=await body(req);if(!Number.isInteger(input.revision))throw new Error('Invalid revision');if(typeof input.enabled==='boolean'&&Object.keys(input).every(k=>['revision','enabled'].includes(k))){json(res,200,store.setEnabled(m[1],input.revision,input.enabled,clock()));return;}const v=validateSpec(input,clock());await adapter.verify(v.spec.projectId,v.spec.sessionId);json(res,200,store.replace(m[1],input.revision,v.spec,v.first,clock()));return;}
      if(m&&req.method==='DELETE'){const input=await body(req);if(!Number.isInteger(input.revision))throw new Error('Invalid revision');store.remove(m[1],input.revision,clock());json(res,200,{ok:true});return;}
      const o=path.match(/^\/api\/occurrences\/([0-9a-f]{64})$/);if(o&&req.method==='POST'){const {action}=await body(req);store.resolve(o[1],action,clock());json(res,200,{ok:true});return;}
      json(res,404,{error:'Not found'});
    }catch(e){if(!res.headersSent)json(res,400,{error:safeMessage(e)});else res.end();}
  });}
