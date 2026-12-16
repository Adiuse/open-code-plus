// Only a one-time pairing code is sent for enrollment; no credential or grant is persisted.
// One browser grants explicit access to each independently running account service.
const accountId = id=>typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{1,62}$/.test(id);
function validatePort(port){
  const n=Number(port);if(!/^\d+$/.test(String(port))||!Number.isInteger(n)||n<1024||n>65535)throw new Error('Invalid scheduler port');return n;
}
export class PortalRegistry {
  #entries=new Map();
  #pending=new Map();
  constructor(fetcher=globalThis.fetch.bind(globalThis)){this.fetcher=fetcher;}
  list(){return [...this.#entries.values()].map(({id,port,name,access})=>({id,port,name,connected:!!access}));}
  get(id){return this.list().find(a=>a.id===id);}
  async #request(entry,path,method='GET',data,authorized=true){
    if(typeof path!=='string'||!path.startsWith('/api/')||path.startsWith('//'))throw new Error('Invalid account API path');
    const base=`http://127.0.0.1:${entry.port}`;
    const url=new URL(path,base);if(url.origin!==base||!url.pathname.startsWith('/api/'))throw new Error('Invalid account API origin');
    const headers={...(data!==undefined?{'Content-Type':'application/json'}:{}),...(authorized&&entry.access?{Authorization:'Bearer '+entry.access}:{})};
    if(authorized&&!entry.access){const e=new Error('Account requires login');e.status=401;throw e;}
    const r=await this.fetcher(url.href,{method,headers,body:data===undefined?undefined:JSON.stringify(data),credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(60000)});
    if(r.headers.get('X-Scheduler-Account')!==entry.id)throw new Error('Account identity mismatch; request refused');
    let body;try{body=await r.json();}catch{throw new Error('Invalid account service response');}
    if(!r.ok){
      if(r.status===401&&authorized)entry.access=null;
      const e=new Error(body.error||'Account service request failed');e.status=r.status;throw e;
    }
    if(path.startsWith('/api/state')||path==='/api/overview'){
      if(body.account?.id!==entry.id||!Array.isArray(body.schedules)||body.schedules.some(s=>s.accountId!==entry.id)||(path.startsWith('/api/state')&&(!Array.isArray(body.history)||body.history.some(o=>o.accountId!==entry.id))))throw new Error('Account state identity mismatch');
    }
    return body;
  }
  async connect(id,port,token){
    if(!accountId(id)||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw new Error('Invalid account ID or pairing code');
    port=validatePort(port);
    const old=this.#entries.get(id);
    if(old&&old.port!==port)throw new Error('Account is already registered at another port; remove it first');
    if([...this.#entries.values()].some(e=>e.port===port&&e.id!==id))throw new Error('Port is already registered to another account');
    if(this.#pending.has(id)||[...this.#pending.values()].includes(port))throw new Error('Account connection already in progress');
    this.#pending.set(id,port);
    try{
    const entry={id,port,name:id,access:null};
    const identity=await this.#request(entry,'/api/portal/identity','GET',undefined,false);
    if(identity.account?.id!==id)throw new Error('Account identity mismatch; token was not sent');
    const login=await this.#request(entry,'/api/portal/login','POST',{accountId:id,token},false);
    if(login.account?.id!==id||!(/^[a-f0-9]{64}$/.test(login.access??'')))throw new Error('Invalid portal authorization');
    entry.name=String(login.account.name??id);entry.access=login.access;
    if(old?.access){try{await this.#request(old,'/api/logout','POST',{});}catch{/* Old grant remains bounded by its expiry. */}}
    this.#entries.set(id,entry);return this.get(id);
    }finally{this.#pending.delete(id);}
  }
  request(id,path,method='GET',data){
    const entry=this.#entries.get(id);if(!entry)throw new Error('Unknown account');
    return this.#request(entry,path,method,data);
  }
  async logout(id){
    const e=this.#entries.get(id);if(!e)return;
    try{if(e.access)await this.#request(e,'/api/logout','POST',{});}
    finally{e.access=null;}
  }
  async remove(id){try{await this.logout(id);}finally{this.#entries.delete(id);}}
}
