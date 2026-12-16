// Static-only local dashboard. No account secrets, proxy, persistence or dispatch engine.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const assets={'/':['portal.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/portal-client.mjs':['portal-client.mjs','text/javascript; charset=utf-8']};
export function createPortalHttp(port){
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid portal port');
  const host=`127.0.0.1:${port}`;
  const server=createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src http://127.0.0.1:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    if(req.headers.host!==host||req.method!=='GET'||!Object.hasOwn(assets,req.url)){res.writeHead(404);res.end();return;}
    try{const [file,type]=assets[req.url],data=await readFile(new URL('./public/'+file,import.meta.url));res.writeHead(200,{'Content-Type':type});res.end(data);}
    catch{res.writeHead(500);res.end();}
  });
  server.maxConnections=32;return server;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const raw=process.env.OPENCODE_SCHEDULER_PORTAL_PORT??'49400';
  if(!/^\d+$/.test(raw))throw new Error('Invalid portal port');
  const port=Number(raw),server=createPortalHttp(port);
  server.listen(port,'127.0.0.1',()=>console.log(`Multi-account Scheduler dashboard: http://127.0.0.1:${port}/`));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close());
}
