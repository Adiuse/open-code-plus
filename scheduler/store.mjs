import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync } from 'node:fs';
import { elapsed } from './time.mjs';

const WAITING = "'scheduled','queued_busy','blocked_usage_limit','blocked_unavailable'";
const BLOCKED = "'blocked_authentication','blocked_destination','blocked_configuration'";
const PENDING = WAITING + `,${BLOCKED},'checking','configuring','dispatching','delivery_unknown'`;
const TERMINAL = "'delivered','missed','cancelled','failed'";
const MAX_TIME = Number.MAX_SAFE_INTEGER;
const idFor = (id, due) => createHash('sha256').update(`${id}:${due}`).digest('hex');
// v2 IDs follow the SDK's ascending timestamp prefix and 26-character body.
// v1 IDs are migrated unchanged, including ambiguous requests.
const makeRequestId = (id, now) => 'msg_' + (BigInt(now) * 4096n).toString(16).padStart(12, '0').slice(-12) + id.slice(0, 14);
const canCatchUp = (spec, due, now) => now - due <= 30000 || (spec.missedPolicy === 'catchup' && now - due <= spec.graceMinutes * 60000);

export class Store {
  constructor(file, account) {
    this.db = new DatabaseSync(file);
    if (file !== ':memory:') chmodSync(file, 0o600);
    this.account = account;
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,spec TEXT NOT NULL,revision INTEGER NOT NULL,enabled INTEGER NOT NULL,deleted INTEGER NOT NULL DEFAULT 0,next_due INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS occurrences(id TEXT PRIMARY KEY,schedule_id TEXT NOT NULL REFERENCES schedules(id),revision INTEGER NOT NULL,project TEXT NOT NULL,session TEXT NOT NULL,body TEXT NOT NULL,due INTEGER NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt INTEGER NOT NULL,reason TEXT,remote_id TEXT,execution_status TEXT,execution_reason TEXT,retry_until INTEGER,execution_checked INTEGER,created INTEGER NOT NULL,updated INTEGER NOT NULL, UNIQUE(schedule_id,due));
      CREATE INDEX IF NOT EXISTS due_idx ON occurrences(status,next_attempt,due);
      CREATE INDEX IF NOT EXISTS schedule_list_idx ON schedules(deleted,created,id);
      CREATE TABLE IF NOT EXISTS schedule_creations(id TEXT PRIMARY KEY REFERENCES schedules(id),digest TEXT NOT NULL);`);
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('account', account);
    if (this.db.prepare("SELECT value FROM meta WHERE key='account'").get().value !== account) {
      this.db.close(); throw new Error('Store belongs to another account');
    }
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('schemaVersion', '1');
    let version = this.db.prepare("SELECT value FROM meta WHERE key='schemaVersion'").get().value;
    if (version === '1') {
      this.tx(() => {
        this.db.exec(`ALTER TABLE occurrences ADD COLUMN request_id TEXT;
          ALTER TABLE occurrences ADD COLUMN provider TEXT;
          ALTER TABLE occurrences ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE occurrences ADD COLUMN reconcile_checked INTEGER;
          ALTER TABLE occurrences ADD COLUMN claim_revision INTEGER;
          ALTER TABLE occurrences ADD COLUMN quota_hold_until INTEGER;
          UPDATE occurrences SET request_id='msg_'||id;
          CREATE INDEX IF NOT EXISTS occurrence_session_idx ON occurrences(session,status,due);
          CREATE INDEX IF NOT EXISTS occurrence_schedule_idx ON occurrences(schedule_id,status,due);
          UPDATE meta SET value='2' WHERE key='schemaVersion';`);
      });
      version='2';
    }
    if(version==='2'){
      this.tx(()=>{this.db.exec(`ALTER TABLE occurrences ADD COLUMN selection TEXT;
        ALTER TABLE occurrences ADD COLUMN resolved_selection TEXT;
        ALTER TABLE occurrences ADD COLUMN observed_selection TEXT;
        ALTER TABLE occurrences ADD COLUMN configuration_mismatch INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE occurrences ADD COLUMN configuration_review_required INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE occurrences ADD COLUMN configuration_reviewed_at INTEGER;
        CREATE TABLE configuration_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,occurrence_id TEXT NOT NULL REFERENCES occurrences(id),phase TEXT NOT NULL,detail TEXT,created INTEGER NOT NULL);
        CREATE INDEX configuration_events_occurrence ON configuration_events(occurrence_id,seq);
        UPDATE meta SET value='3' WHERE key='schemaVersion';`);});
      version='3';
    }
    if (version !== '3') {
      this.db.close(); throw new Error('Unsupported scheduler database schema version');
    }
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const v = fn(); this.db.exec('COMMIT'); return v; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  row(r) { return r ? { ...r, accountId: this.account, spec: JSON.parse(r.spec), enabled: !!r.enabled, deleted: !!r.deleted } : null; }
  get(id) { return this.row(this.db.prepare('SELECT * FROM schedules WHERE id=?').get(id)); }
  list(limit=-1,offset=0,after=null,newestFirst=false) {
    // Keyset paging does not skip existing rows if a different window deletes an earlier row.
    const cmp=newestFirst?'<':'>',order=newestFirst?'DESC':'ASC';
    const where=after?`AND (s.created${cmp}? OR (s.created=? AND s.id${cmp}?))`:'';
    const args=after?[after.created,after.created,after.id,limit,0]:[limit,offset];
    return this.db.prepare(`SELECT s.*, (SELECT count(*) FROM occurrences o WHERE o.schedule_id=s.id AND o.status IN (${PENDING})) AS pending_count,
      (SELECT status FROM occurrences o WHERE o.schedule_id=s.id ORDER BY due DESC,id DESC LIMIT 1) AS latest_status
      FROM schedules s WHERE deleted=0 ${where} ORDER BY created ${order},id ${order} LIMIT ? OFFSET ?`).all(...args).map(r => this.row(r));
  }
  summary(){
    const row=this.db.prepare(`SELECT count(*) AS total,
      coalesce(sum(CASE WHEN enabled=1 AND (next_due IS NOT NULL OR EXISTS (SELECT 1 FROM occurrences o WHERE o.schedule_id=s.id AND o.status IN (${PENDING}))) THEN 1 ELSE 0 END),0) AS active,
      min(CASE WHEN enabled=1 THEN next_due END) AS nextDue
      FROM schedules s WHERE deleted=0`).get();
    return {...row,pending:this.db.prepare(`SELECT count(*) AS n FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE s.deleted=0 AND o.status IN (${PENDING})`).get().n};
  }
  priorCreation(id,digest){
    const row=this.db.prepare('SELECT digest FROM schedule_creations WHERE id=?').get(id);
    if(!row)return null;
    const existing=this.get(id);
    if(row.digest!==digest||!existing||existing.deleted||existing.revision!==1)throw new Error('Schedule already exists or changed; refresh before saving');
    return existing;
  }
  history(limit = 200, offset = 0) {
    return this.db.prepare(`SELECT id,schedule_id,revision,project,session,due,status,attempts,failures,next_attempt,reason,request_id,remote_id,provider,quota_hold_until,selection,resolved_selection,observed_selection,configuration_mismatch,configuration_review_required,configuration_reviewed_at,execution_status,execution_reason,retry_until,created,updated FROM occurrences ORDER BY due DESC,id DESC LIMIT ? OFFSET ?`).all(limit, offset).map(r => ({ ...r, selection:r.selection?JSON.parse(r.selection):null,resolved_selection:r.resolved_selection?JSON.parse(r.resolved_selection):null,observed_selection:r.observed_selection?JSON.parse(r.observed_selection):null,configuration_events:this.configurationEvents(r.id),accountId: this.account }));
  }
  create(spec, first, now, id = randomUUID(), digest) {
    return this.tx(()=>{
      const replay=digest?this.priorCreation(id,digest):null;if(replay)return replay;
      const existing=this.get(id);
      if(existing){if(existing.deleted||existing.revision!==1||JSON.stringify(existing.spec)!==JSON.stringify(spec))throw new Error('Schedule already exists or changed; refresh before saving');return existing;}
      this.db.prepare('INSERT INTO schedules(id,spec,revision,enabled,next_due,created,updated) VALUES(?,?,1,1,?,?,?)').run(id, JSON.stringify(spec), first, now, now);
      if(digest)this.db.prepare('INSERT INTO schedule_creations VALUES (?,?)').run(id,digest);
      return this.get(id);
    });
  }
  assertEditable(id, rev) {
    const row = this.get(id);
    if (!row || row.deleted) throw new Error('Schedule not found');
    if (row.revision !== rev) throw new Error('Schedule changed; refresh before saving');
    return row;
  }
  cancelPending(id, now, reason) {
    this.db.prepare(`UPDATE occurrences SET status='cancelled',reason=?,updated=? WHERE schedule_id=? AND status IN (${WAITING},'blocked_authentication','blocked_destination','checking')`).run(reason, now, id);
  }
  replace(id, rev, spec, first, now) {
    return this.tx(() => {
      this.assertEditable(id, rev);
      const existing=this.db.prepare('SELECT status,attempts,reason,quota_hold_until FROM occurrences WHERE schedule_id=? AND due=?').get(id,first);
      if(existing&&(existing.attempts>0||existing.quota_hold_until>now||['configuring','blocked_configuration','dispatching','delivered','delivery_unknown','missed','failed'].includes(existing.status)||(existing.status==='cancelled'&&existing.reason!=='edited')))throw new Error('Schedule already has an attempted or completed occurrence at that time; choose a different time');
      this.cancelPending(id, now, 'edited');
      this.db.prepare('UPDATE schedules SET spec=?,revision=revision+1,next_due=?,updated=? WHERE id=?').run(JSON.stringify(spec), first, now, id);
      return this.get(id);
    });
  }
  setEnabled(id, rev, enabled, now) {
    return this.tx(() => {
      const row = this.assertEditable(id, rev);
      if (!enabled) {
        // A preflight has not sent anything; release its claim safely.
        this.db.prepare("UPDATE occurrences SET status='scheduled',reason='paused_before_submit',next_attempt=?,updated=? WHERE schedule_id=? AND status='checking'").run(now, now, id);
      } else if (!row.enabled) {
        // Apply the user's missed policy to unsent due work queued before a pause.
        for (const o of this.db.prepare(`SELECT id,due FROM occurrences WHERE schedule_id=? AND status IN (${WAITING})`).all(id)) {
          if (!canCatchUp(row.spec, o.due, now)) this.db.prepare("UPDATE occurrences SET status='missed',reason='paused_outside_catchup_window',updated=? WHERE id=?").run(now, o.id);
        }
      }
      this.db.prepare('UPDATE schedules SET enabled=?,revision=revision+1,updated=? WHERE id=?').run(enabled ? 1 : 0, now, id);
      return this.get(id);
    });
  }
  remove(id, rev, now) {
    this.tx(() => {
      const row=this.assertEditable(id, rev); this.cancelPending(id, now, 'deleted');
      this.db.prepare('UPDATE schedules SET spec=?,enabled=0,deleted=1,revision=revision+1,next_due=NULL,updated=? WHERE id=?').run(JSON.stringify({...row.spec,message:''}),now,id);
    });
  }
  recover(now) {
    // Only the exclusive account service lock holder recovers claims.
    this.tx(() => {
      this.db.prepare("UPDATE occurrences SET status='scheduled',reason='restart_before_submit',next_attempt=?,updated=? WHERE status='checking'").run(now, now);
      for(const o of this.db.prepare("SELECT id FROM occurrences WHERE status='configuring'").all())this.event(o.id,'configuration_interrupted',{reason:'restart'},now);
      this.db.prepare("UPDATE occurrences SET status='blocked_configuration',reason='restart_during_configuration_review_required',next_attempt=?,updated=? WHERE status='configuring'").run(MAX_TIME,now);
      this.db.prepare("UPDATE occurrences SET status='delivery_unknown',reason='restart_during_dispatch',reconcile_checked=NULL,updated=? WHERE status='dispatching'").run(now);
    });
  }
  materialize(now, batch = 200) {
    return this.tx(() => {
      const rows = this.db.prepare(`SELECT * FROM schedules s WHERE enabled=1 AND deleted=0 AND next_due<=? AND NOT EXISTS (SELECT 1 FROM occurrences o WHERE o.schedule_id=s.id AND o.status IN (${PENDING})) ORDER BY next_due,id LIMIT ?`).all(now, batch);
      for (const r of rows) {
        const spec = JSON.parse(r.spec), { due, next, skipped } = elapsed(spec, r.next_due, now);
        if (skipped > 0) {
          this.db.prepare('INSERT OR IGNORE INTO occurrences(id,schedule_id,revision,project,session,body,due,status,next_attempt,reason,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(idFor(r.id, r.next_due), r.id, r.revision, spec.projectId, spec.sessionId, '', r.next_due, 'missed', now, `coalesced_${skipped}_older_schedule_slots`, now, now);
        }
        const permitted = canCatchUp(spec, due, now);
        // An edited unsent occurrence may reuse its identity; no confirmed/unknown send can be overwritten.
        this.db.prepare(`INSERT INTO occurrences(id,schedule_id,revision,project,session,body,due,status,next_attempt,reason,created,updated,selection) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(schedule_id,due) DO UPDATE SET revision=excluded.revision,project=excluded.project,session=excluded.session,body=excluded.body,status=excluded.status,next_attempt=excluded.next_attempt,reason=excluded.reason,updated=excluded.updated,attempts=0,failures=0,provider=NULL,claim_revision=NULL,selection=excluded.selection,resolved_selection=NULL
          WHERE occurrences.status='cancelled' AND occurrences.reason='edited' AND occurrences.attempts=0`).run(idFor(r.id, due), r.id, r.revision, spec.projectId, spec.sessionId, permitted ? spec.message : '', due, permitted ? 'scheduled' : 'missed', now, permitted ? null : 'outside_catchup_window', now, now, spec.selection?JSON.stringify(spec.selection):null);
        this.db.prepare('UPDATE schedules SET next_due=?,updated=? WHERE id=?').run(next, now, r.id);
      }
      return rows.length;
    });
  }
  candidates(now, batch = 30, requireObserved = false) {
    return this.db.prepare(`SELECT o.* FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE s.enabled=1 AND s.deleted=0 AND o.status IN (${WAITING}) AND o.next_attempt<=?
      AND NOT EXISTS(SELECT 1 FROM occurrences p JOIN schedules ps ON ps.id=p.schedule_id WHERE p.session=o.session AND p.id<>o.id AND ((p.status IN ('checking','configuring','blocked_configuration','dispatching','delivery_unknown') OR (p.status='delivered' AND (p.configuration_review_required=1 OR (p.execution_status='pending' AND (p.selection IS NOT NULL OR p.resolved_selection IS NOT NULL OR o.selection IS NOT NULL OR ?=1))))) OR (ps.enabled=1 AND ps.deleted=0 AND p.status IN (${WAITING},${BLOCKED}) AND (p.due<o.due OR (p.due=o.due AND p.id<o.id))))) ORDER BY o.due,o.id LIMIT ?`).all(now,requireObserved?1:0,batch);
  }
  claim(id, now, requireObserved = false) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT o.*,s.revision AS current_revision FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE o.id=? AND s.enabled=1 AND s.deleted=0 AND o.status IN (${WAITING}) AND o.next_attempt<=?`).get(id, now);
      if (!row) return null;
      const blocked = this.db.prepare(`SELECT 1 FROM occurrences p JOIN schedules ps ON ps.id=p.schedule_id WHERE p.session=? AND p.id<>? AND (p.status IN ('checking','configuring','blocked_configuration','dispatching','delivery_unknown') OR (p.status='delivered' AND (p.configuration_review_required=1 OR (p.execution_status='pending' AND (p.selection IS NOT NULL OR p.resolved_selection IS NOT NULL OR ? IS NOT NULL OR ?=1)))) OR (ps.enabled=1 AND ps.deleted=0 AND p.status IN (${WAITING},${BLOCKED}) AND (p.due<? OR (p.due=? AND p.id<?))))`).get(row.session,id,row.selection,requireObserved?1:0,row.due,row.due,id);
      if (blocked) return null;
      this.db.prepare("UPDATE occurrences SET status='checking',claim_revision=?,updated=? WHERE id=?").run(row.current_revision, now, id);
      return { ...row, status: 'checking', claim_revision: row.current_revision };
    });
  }
  claimValid(id,rev) {
    return !!this.db.prepare("SELECT 1 FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.status IN ('checking','configuring') AND s.enabled=1 AND s.deleted=0 AND o.claim_revision=? AND s.revision=?").get(id,rev,rev);
  }
  event(id,phase,detail,now){
    this.db.prepare("INSERT INTO configuration_events(occurrence_id,phase,detail,created) VALUES(?,?,?,?)").run(id,phase,detail?JSON.stringify(detail):null,now);
  }
  configurationEvents(id){
    return this.db.prepare("SELECT phase,detail,created FROM configuration_events WHERE occurrence_id=? ORDER BY seq DESC LIMIT 20").all(id).reverse().map(e=>({...e,detail:e.detail?JSON.parse(e.detail):null}));
  }
  recordConfiguration(id,rev,phase,detail,now){
    if(!['agent_requested','agent_verified','model_requested','model_verified','final_verified','gateway_verified'].includes(phase))throw new Error('Invalid configuration phase');
    return this.tx(()=>{if(!this.claimValid(id,rev)||this.getOccurrence(id).status!=='configuring')return false;this.event(id,phase,detail,now);return true;});
  }
  beginConfiguration(id,rev,target,now) {
    return this.tx(()=>{
      if(!this.claimValid(id,rev))return false;
      const changed=this.db.prepare("UPDATE occurrences SET status='configuring',resolved_selection=?,updated=? WHERE id=? AND status='checking'").run(JSON.stringify(target),now,id).changes===1;
      if(changed)this.event(id,'configuration_started',target,now);return changed;
    });
  }
  blockConfiguration(id,reason,now) {
    return this.tx(()=>{const changed=this.db.prepare("UPDATE occurrences SET status='blocked_configuration',reason=?,next_attempt=?,updated=? WHERE id=? AND status IN ('checking','configuring')").run(reason,MAX_TIME,now,id).changes===1;if(changed)this.event(id,'configuration_blocked',{reason},now);return changed;});
  }
  // Called immediately before the only external prompt. Persist a stable ID and actual submit attempt.
  promote(id, expectedRevision, provider, now, resolved=null) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT o.*,s.revision AS current_revision FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.status IN ('checking','configuring') AND s.enabled=1 AND s.deleted=0 AND o.claim_revision=? AND s.revision=?`).get(id, expectedRevision, expectedRevision);
      if (!row) return null;
      const requestId = row.request_id || makeRequestId(id, now);
      this.db.prepare("UPDATE occurrences SET status='dispatching',request_id=?,provider=?,attempts=attempts+1,resolved_selection=COALESCE(?,resolved_selection),updated=? WHERE id=?").run(requestId, provider || null,resolved?JSON.stringify(resolved):null,now, id);
      if(resolved)this.event(id,'configuration_confirmed',resolved,now);
      return { ...row, status: 'dispatching', request_id: requestId, provider: provider || null, resolved_selection:resolved?JSON.stringify(resolved):row.resolved_selection, attempts: row.attempts + 1 };
    });
  }
  defer(id, status, now, { reason = status, next = now, failure = false, provider = null } = {}) {
    return this.db.prepare("UPDATE occurrences SET status=?,reason=?,next_attempt=?,failures=failures+?,provider=COALESCE(?,provider),quota_hold_until=CASE WHEN ?=1 THEN ? ELSE quota_hold_until END,updated=? WHERE id=? AND status IN ('checking','dispatching')").run(status, reason, next, failure ? 1 : 0, provider, status==='blocked_usage_limit'&&failure?1:0,next,now,id).changes === 1;
  }
  finish(id, status, now, { reason = null, next = now, remoteId = null } = {}) {
    if (!['delivered', 'delivery_unknown'].includes(status)) throw new Error('Invalid terminal submission status');
    return this.db.prepare("UPDATE occurrences SET status=?,reason=?,next_attempt=?,remote_id=COALESCE(?,remote_id),execution_status=CASE WHEN ?='delivered' THEN 'pending' ELSE execution_status END,reconcile_checked=NULL,updated=? WHERE id=? AND status='dispatching'").run(status, reason, next, remoteId, status, now, id).changes === 1;
  }
  getOccurrence(id) { return this.db.prepare('SELECT * FROM occurrences WHERE id=?').get(id); }
  unknown(now = Date.now(), limit = 10) {
    return this.db.prepare("SELECT * FROM occurrences WHERE status='delivery_unknown' AND (reconcile_checked IS NULL OR reconcile_checked<=?) ORDER BY COALESCE(reconcile_checked,0),due,id LIMIT ?").all(now - 60000, limit);
  }
  noteReconcile(id, now) { this.db.prepare("UPDATE occurrences SET reconcile_checked=? WHERE id=? AND status='delivery_unknown'").run(now, id); }
  reconciled(id, remoteId, now) {
    return this.db.prepare("UPDATE occurrences SET status='delivered',remote_id=?,reason='confirmed_by_existing_message',execution_status='pending',updated=? WHERE id=? AND status='delivery_unknown'").run(remoteId, now, id).changes === 1;
  }
  awaitingExecution(now, limit = 10) {
    return this.db.prepare("SELECT * FROM occurrences WHERE status='delivered' AND execution_status='pending' AND (execution_checked IS NULL OR execution_checked<=?) ORDER BY COALESCE(execution_checked,0),due,id LIMIT ?").all(now - 30000, limit);
  }
  noteExecution(id, result, now) {
    this.db.prepare("UPDATE occurrences SET execution_status=?,execution_reason=?,retry_until=?,execution_checked=?,provider=COALESCE(?,provider),observed_selection=COALESCE(?,observed_selection),configuration_mismatch=CASE WHEN ?=1 THEN 1 ELSE configuration_mismatch END,configuration_review_required=CASE WHEN ?=1 OR (resolved_selection IS NOT NULL AND (?='unknown' OR (?<>'pending' AND observed_selection IS NULL AND ? IS NULL))) THEN 1 ELSE configuration_review_required END WHERE id=? AND status='delivered' AND execution_status='pending'").run(result.status, result.reason ?? null, result.retryUntil ?? null, now, result.provider || null,result.observed?JSON.stringify(result.observed):null,result.mismatch?1:0,result.mismatch?1:0,result.status,result.status,result.observed?JSON.stringify(result.observed):null,id);
  }
  usageHold(session, now, provider = null, excludeId = '') {
    // Includes explicitly rejected prompts as well as an attributable model failure.
    // Inherited holds are never sources: otherwise they could keep each other blocked forever.
    const rows=this.db.prepare(`SELECT id,retry_until FROM occurrences WHERE id<>? AND execution_status='blocked_usage_limit' AND (retry_until IS NULL OR retry_until>?) AND (session=? OR (provider IS NOT NULL AND provider=?))
      UNION ALL SELECT id,CASE WHEN quota_hold_until=? THEN NULL ELSE quota_hold_until END AS retry_until FROM occurrences WHERE id<>? AND quota_hold_until>? AND (session=? OR (provider IS NOT NULL AND provider=?))`).all(excludeId,now,session,provider,MAX_TIME,excludeId,now,session,provider);
    return rows.sort((a,b)=>(b.retry_until??MAX_TIME)-(a.retry_until??MAX_TIME))[0];
  }
  wakeInherited(o,now){
    this.db.prepare("UPDATE occurrences SET next_attempt=? WHERE status='blocked_usage_limit' AND reason='previous_execution_rate_limited' AND (session=? OR (provider IS NOT NULL AND provider=?))").run(now,o.session,o.provider);
  }
  resolve(id, action, now) {
    return this.tx(() => {
      const o = this.getOccurrence(id);
      if (!o) throw new Error('Occurrence not found');
      if(action==='ack_configuration'&&o.status==='delivered'&&o.configuration_review_required===1&&o.execution_status!=='pending'){
        this.db.prepare("UPDATE occurrences SET configuration_review_required=0,configuration_reviewed_at=? WHERE id=?").run(now,id);this.event(id,'execution_selection_reviewed',null,now);return;
      }
      if (action === 'release' && o.status === 'delivered' && o.execution_status === 'blocked_usage_limit') {
        this.db.prepare("UPDATE occurrences SET execution_status='usage_limit_acknowledged',execution_checked=? WHERE id=?").run(now, id);
        this.wakeInherited(o,now);
        return;
      }
      if (action === 'release' && o.quota_hold_until>now) {
        this.db.prepare("UPDATE occurrences SET quota_hold_until=NULL,next_attempt=CASE WHEN status='blocked_usage_limit' THEN ? ELSE next_attempt END WHERE id=?").run(now,id);
        this.wakeInherited(o,now);return;
      }
      if (action === 'abandon' && ['delivery_unknown','blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','blocked_configuration','queued_busy','scheduled','checking'].includes(o.status)) {
        this.db.prepare("UPDATE occurrences SET status='cancelled',reason='abandoned_by_user',updated=? WHERE id=?").run(now, id);if(o.status==='blocked_configuration')this.event(id,'configuration_abandoned',null,now);return;
      }
      if (action === 'retry' && ['blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','blocked_configuration'].includes(o.status)) {
        if(o.quota_hold_until>now)throw new Error('Action not permitted before the recorded usage limit clears; acknowledge the reset first');
        const s = this.get(o.schedule_id);
        if (!s || s.deleted || !s.enabled) throw new Error('Schedule is paused or deleted; enable before retry');
        this.db.prepare("UPDATE occurrences SET status='scheduled',failures=0,next_attempt=?,reason='retry_requested',resolved_selection=NULL,updated=? WHERE id=?").run(now,now,id);if(o.status==='blocked_usage_limit')this.wakeInherited(o,now);if(o.status==='blocked_configuration')this.event(id,'configuration_retry_requested',null,now);return;
      }
      throw new Error('Action not permitted for this occurrence');
    });
  }
  // Optional retention: redact prompt bodies, not deduplication identities or history metadata.
  redactTerminalBefore(cutoff) {
    return this.db.prepare(`UPDATE occurrences SET body='' WHERE updated<? AND status IN (${TERMINAL}) AND body<>'' AND (execution_status IS NULL OR execution_status<>'pending')`).run(cutoff).changes;
  }
  close() { this.db.close(); }
}
