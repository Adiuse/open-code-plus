import { normalizeSelection } from './selection.mjs';
const fmts = new Map();
function formatter(zone) {
  if (typeof zone !== 'string' || zone.length > 80) throw new Error('Invalid timezone');
  if (!fmts.has(zone)) { if(fmts.size>=256)fmts.delete(fmts.keys().next().value); fmts.set(zone, new Intl.DateTimeFormat('en-CA', {timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'})); }
  return fmts.get(zone);
}
function parts(t, zone) { return Object.fromEntries(formatter(zone).formatToParts(new Date(t)).filter(p=>p.type!=='literal').map(p=>[p.type,+p.value])); }
function wall(p) {return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second||0);}
export function localToUtc(date,time,zone) {
  if (typeof date!=='string'||typeof time!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time)) throw new Error('Use YYYY-MM-DD and HH:MM');
  const [year,month,day]=date.split('-').map(Number),[hour,minute]=time.split(':').map(Number);
  const target=wall({year,month,day,hour,minute});const d=new Date(target);
  if (year<2000||year>2100||d.getUTCFullYear()!==year||d.getUTCMonth()+1!==month||d.getUTCDate()!==day||d.getUTCHours()!==hour||d.getUTCMinutes()!==minute) throw new Error('Invalid date or time');
  const offsets=new Set([-36,-24,-12,0,12,24,36].map(h=>{const t=target+h*3600000;return wall(parts(t,zone))-t;}));
  const matches=[...offsets].map(o=>target-o).filter(t=>wall(parts(t,zone))===target);
  if(matches.length!==1) throw new Error('Local time is skipped or ambiguous in this timezone; choose another time');
  return matches[0];
}
const DAY=86400000,END=Date.UTC(2101,0,1);
export function nextDue(spec, after) {
  if(spec.repeat==='once') return null;
  if(spec.repeat==='interval') {const next=after+spec.intervalMinutes*60000;return next<END?next:null;}
  const p=parts(after,spec.timezone), step=spec.repeat==='weekly'?7:1;
  for(let i=1;i<=53;i++) {
    const date=new Date(Date.UTC(p.year,p.month-1,p.day)+i*step*DAY).toISOString().slice(0,10);if(date.slice(0,4)>'2100')return null;
    try{return localToUtc(date,spec.time,spec.timezone);}catch(e){if(!String(e.message).includes('skipped or ambiguous'))throw e;}
  }
  throw new Error('No valid recurring local time');
}
export function validateSpec(value,now=Date.now(),maxMessageBytes=65536) {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid schedule');
  const fields=new Set(['projectId','sessionId','message','date','time','timezone','repeat','intervalMinutes','missedPolicy','graceMinutes','selection']);
  if(Object.keys(value).some(k=>!fields.has(k)))throw new Error('Invalid schedule field');
  const {projectId,sessionId,message,date,time,timezone,repeat,intervalMinutes,missedPolicy='skip',graceMinutes=15}=value;
  if(typeof projectId!=='string'||!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(projectId)||typeof sessionId!=='string'||!/^ses_[A-Za-z0-9_-]{1,196}$/.test(sessionId))throw new Error('Choose a project and session');
  if(typeof message!=='string'||!message.trim()||Buffer.byteLength(message)>maxMessageBytes)throw new Error(`Message must be 1–${maxMessageBytes} bytes`);
  if(!['once','interval','daily','weekly'].includes(repeat))throw new Error('Invalid recurrence');
  if(repeat==='interval'&&(!Number.isInteger(intervalMinutes)||intervalMinutes<5||intervalMinutes>525600))throw new Error('Interval must be 5–525600 minutes');
  if(!['skip','catchup'].includes(missedPolicy)||!Number.isInteger(graceMinutes)||graceMinutes<1||graceMinutes>1440)throw new Error('Invalid catch-up policy');
  const first=localToUtc(date,time,timezone);
  if(first<now-60000)throw new Error('Choose a future date and time');
  const selection=normalizeSelection(value.selection);
  return {spec:{projectId,sessionId,message,date,time,timezone,repeat,intervalMinutes:repeat==='interval'?intervalMinutes:null,missedPolicy,graceMinutes,...(selection?{selection}:{})},first};
}
// Skip the backlog rather than emit a burst. Return the latest elapsed occurrence and first future one.
export function elapsed(spec,first,now) {
  let due=first, count=0;
  if(spec.repeat==='interval'){const step=spec.intervalMinutes*60000;count=Math.max(0,Math.floor((Math.min(now,END-1)-due)/step));due+=count*step;return {due,next:nextDue(spec,due),skipped:count};}
  if(spec.repeat==='once')return {due,next:null,skipped:0};
  // Daily/weekly at most ~36k iterations (2000–2100); jump close to now first.
  const step=spec.repeat==='weekly'?7:1, span=Math.floor((Math.min(now,END-1)-due)/(DAY*step));
  if(span>4){const p=parts(due,spec.timezone);const jump=span-3; const local=new Date(Date.UTC(p.year,p.month-1,p.day)+jump*step*DAY).toISOString().slice(0,10);try{const candidate=localToUtc(local,spec.time,spec.timezone);if(candidate<=now){due=candidate;count=jump;}}catch{}}
  let next=nextDue(spec,due);while(next!==null&&next<=now){due=next;count++;next=nextDue(spec,due);}return {due,next,skipped:count};
}
