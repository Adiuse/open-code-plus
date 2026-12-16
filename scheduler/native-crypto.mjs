import {randomBytes,createCipheriv,createDecipheriv,hkdfSync} from 'node:crypto';
export const random=()=>randomBytes(32).toString('hex');
export const validAccount=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{1,62}$/.test(x);
export const validKey=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export const validPort=x=>Number.isInteger(x)&&x>=1024&&x<=65535;
export const MAX_WIRE=24*1024*1024;
export const WINDOW=120000;
export function derive(secret,account,id){return Buffer.from(hkdfSync('sha256',Buffer.from(secret,'hex'),Buffer.from(id,'hex'),Buffer.from('scheduler-native-v1:'+account),32)).toString('hex');}
const aad=(kind,account,id)=>Buffer.from(JSON.stringify(['scheduler-native-v1',kind,account,id]));
export function seal(key,kind,account,id,value){
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);c.setAAD(aad(kind,account,id));
  const data=Buffer.concat([c.update(JSON.stringify(value),'utf8'),c.final()]);
  return {iv:iv.toString('hex'),data:data.toString('base64'),tag:c.getAuthTag().toString('hex')};
}
export function unseal(key,kind,account,id,box){
  if(!box||typeof box!=='object'||Object.keys(box).length!==3||!(/^[a-f0-9]{24}$/.test(box.iv??''))||!(/^[a-f0-9]{32}$/.test(box.tag??''))||typeof box.data!=='string'||box.data.length>MAX_WIRE||!(/^[A-Za-z0-9+/]*={0,2}$/.test(box.data)))throw new Error('Invalid encrypted request');
  const d=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),Buffer.from(box.iv,'hex'));d.setAAD(aad(kind,account,id));d.setAuthTag(Buffer.from(box.tag,'hex'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data,'base64')),d.final()]).toString('utf8'));
}
export function parseInvitation(code){
  if(typeof code!=='string'||code.length>256)throw new Error('Invalid invitation');
  const [version,account,rawPort,id,secret,...extra]=code.trim().split('.'),port=Number(rawPort);
  if(version!=='ocs1'||extra.length||!validAccount(account)||!validPort(port)||String(port)!==rawPort||!validKey(id)||!validKey(secret))throw new Error('Invalid invitation');
  return {account,port,id,secret};
}
