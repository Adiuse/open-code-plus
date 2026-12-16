// Runtime protection budgets, not fixed limits on the number of schedules.
function int(env, name, fallback, min, max) {
  const raw=env[name];
  if(raw===undefined||raw==='')return fallback;
  if(!/^\d+$/.test(raw))throw new Error(`Invalid ${name}`);
  const n=Number(raw);if(!Number.isSafeInteger(n)||n<min||n>max)throw new Error(`Invalid ${name}: expected ${min}–${max}`);return n;
}
export function readSettings(env={},openCodePort) {
  const port=int(env,'OPENCODE_SCHEDULER_PORT',openCodePort+10,1024,65535);
  if(port<1024||port>65535||port===openCodePort)throw new Error('Invalid scheduler port');
  const portalPort=int(env,'OPENCODE_SCHEDULER_PORTAL_PORT',0,0,65535);
  if(portalPort&&(portalPort<1024||portalPort===port||portalPort===openCodePort))throw new Error('Invalid scheduler portal port');
  return {port,portalPort,selectionQuietMs:int(env,'OPENCODE_SCHEDULER_SELECTION_QUIET_MS',1000,0,10000),maxMessageBytes:int(env,'OPENCODE_SCHEDULER_MAX_MESSAGE_BYTES',65536,1024,262144),interval:int(env,'OPENCODE_SCHEDULER_POLL_MS',5000,1000,30000),batch:int(env,'OPENCODE_SCHEDULER_BATCH',30,1,200),concurrency:int(env,'OPENCODE_SCHEDULER_CONCURRENCY',2,1,8),maxFailures:int(env,'OPENCODE_SCHEDULER_MAX_FAILURES',6,1,12),retentionDays:int(env,'OPENCODE_SCHEDULER_REDACT_DAYS',0,0,3650),timeoutMs:int(env,'OPENCODE_SCHEDULER_API_TIMEOUT_MS',10000,1000,60000),maxListPages:int(env,'OPENCODE_SCHEDULER_SESSION_PAGES',100,1,1000),maxHistoryPages:int(env,'OPENCODE_SCHEDULER_HISTORY_PAGES',20,1,100),executionDeadlineMs:int(env,'OPENCODE_SCHEDULER_OBSERVE_HOURS',24,1,168)*3600000};
}
