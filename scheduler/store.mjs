import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync } from 'node:fs';
import { elapsed } from './time.mjs';

const WAITING = "'scheduled','queued_busy','blocked_usage_limit','blocked_unavailable'";
const BLOCKED = "'blocked_authentication','blocked_destination'";
const PENDING = WAITING + `,${BLOCKED},'checking','dispatching','delivery_unknown'`;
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
      CREATE INDEX IF NOT EXISTS due_idx ON occurrences(status,next_attempt,due);`);
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('account', account);
    if (this.db.prepare("SELECT value FROM meta WHERE key='account'").get().value !== account) {
      this.db.close(); throw new Error('Store belongs to another account');
    }
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('schemaVersion', '1');
    const version = this.db.prepare("SELECT value FROM meta WHERE key='schemaVersion'").get().value;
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
    } else if (version !== '2') {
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
  list() {
    return this.db.prepare(`SELECT s.*, (SELECT count(*) FROM occurrences o WHERE o.schedule_id=s.id AND o.status IN (${PENDING})) AS pending_count,
      (SELECT status FROM occurrences o WHERE o.schedule_id=s.id ORDER BY due DESC,id DESC LIMIT 1) AS latest_status
      FROM schedules s WHERE deleted=0 ORDER BY created,id`).all().map(r => this.row(r));
  }
  history(limit = 200, offset = 0) {
    return this.db.prepare(`SELECT id,schedule_id,revision,project,session,due,status,attempts,failures,next_attempt,reason,request_id,remote_id,provider,quota_hold_until,execution_status,execution_reason,retry_until,created,updated FROM occurrences ORDER BY due DESC,id DESC LIMIT ? OFFSET ?`).all(limit, offset).map(r => ({ ...r, accountId: this.account }));
  }
  create(spec, first, now) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO schedules(id,spec,revision,enabled,next_due,created,updated) VALUES(?,?,1,1,?,?,?)').run(id, JSON.stringify(spec), first, now, now);
    return this.get(id);
  }
  assertEditable(id, rev) {
    const row = this.get(id);
    if (!row || row.deleted) throw new Error('Schedule not found');
    if (row.revision !== rev) throw new Error('Schedule changed; refresh before saving');
    return row;
  }
  cancelPending(id, now, reason) {
    this.db.prepare(`UPDATE occurrences SET status='cancelled',reason=?,updated=? WHERE schedule_id=? AND status IN (${WAITING},${BLOCKED},'checking')`).run(reason, now, id);
  }
  replace(id, rev, spec, first, now) {
    return this.tx(() => {
      this.assertEditable(id, rev);
      const existing=this.db.prepare('SELECT status,attempts,reason,quota_hold_until FROM occurrences WHERE schedule_id=? AND due=?').get(id,first);
      if(existing&&(existing.attempts>0||existing.quota_hold_until>now||['dispatching','delivered','delivery_unknown','missed','failed'].includes(existing.status)||(existing.status==='cancelled'&&existing.reason!=='edited')))throw new Error('Schedule already has an attempted or completed occurrence at that time; choose a different time');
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
        this.db.prepare(`INSERT INTO occurrences(id,schedule_id,revision,project,session,body,due,status,next_attempt,reason,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(schedule_id,due) DO UPDATE SET revision=excluded.revision,project=excluded.project,session=excluded.session,body=excluded.body,status=excluded.status,next_attempt=excluded.next_attempt,reason=excluded.reason,updated=excluded.updated,attempts=0,failures=0,provider=NULL,claim_revision=NULL
          WHERE occurrences.status='cancelled' AND occurrences.reason='edited' AND occurrences.attempts=0`).run(idFor(r.id, due), r.id, r.revision, spec.projectId, spec.sessionId, permitted ? spec.message : '', due, permitted ? 'scheduled' : 'missed', now, permitted ? null : 'outside_catchup_window', now, now);
        this.db.prepare('UPDATE schedules SET next_due=?,updated=? WHERE id=?').run(next, now, r.id);
      }
      return rows.length;
    });
  }
  candidates(now, batch = 30) {
    return this.db.prepare(`SELECT o.* FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE s.enabled=1 AND s.deleted=0 AND o.status IN (${WAITING}) AND o.next_attempt<=?
      AND NOT EXISTS(SELECT 1 FROM occurrences p JOIN schedules ps ON ps.id=p.schedule_id WHERE p.session=o.session AND p.id<>o.id AND ((p.status IN ('checking','dispatching','delivery_unknown')) OR (ps.enabled=1 AND ps.deleted=0 AND p.status IN (${WAITING},${BLOCKED}) AND (p.due<o.due OR (p.due=o.due AND p.id<o.id))))) ORDER BY o.due,o.id LIMIT ?`).all(now, batch);
  }
  claim(id, now) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT o.*,s.revision AS current_revision FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE o.id=? AND s.enabled=1 AND s.deleted=0 AND o.status IN (${WAITING}) AND o.next_attempt<=?`).get(id, now);
      if (!row) return null;
      const blocked = this.db.prepare(`SELECT 1 FROM occurrences p JOIN schedules ps ON ps.id=p.schedule_id WHERE p.session=? AND p.id<>? AND (p.status IN ('checking','dispatching','delivery_unknown') OR (ps.enabled=1 AND ps.deleted=0 AND p.status IN (${WAITING},${BLOCKED}) AND (p.due<? OR (p.due=? AND p.id<?))))`).get(row.session, id, row.due, row.due, id);
      if (blocked) return null;
      this.db.prepare("UPDATE occurrences SET status='checking',claim_revision=?,updated=? WHERE id=?").run(row.current_revision, now, id);
      return { ...row, status: 'checking', claim_revision: row.current_revision };
    });
  }
  // Called immediately before the only external prompt. Persist a stable ID and actual submit attempt.
  promote(id, expectedRevision, provider, now) {
    return this.tx(() => {
      const row = this.db.prepare(`SELECT o.*,s.revision AS current_revision FROM occurrences o JOIN schedules s ON s.id=o.schedule_id WHERE o.id=? AND o.status='checking' AND s.enabled=1 AND s.deleted=0 AND o.claim_revision=? AND s.revision=?`).get(id, expectedRevision, expectedRevision);
      if (!row) return null;
      const requestId = row.request_id || makeRequestId(id, now);
      this.db.prepare("UPDATE occurrences SET status='dispatching',request_id=?,provider=?,attempts=attempts+1,updated=? WHERE id=?").run(requestId, provider || null, now, id);
      return { ...row, status: 'dispatching', request_id: requestId, provider: provider || null, attempts: row.attempts + 1 };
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
    this.db.prepare("UPDATE occurrences SET execution_status=?,execution_reason=?,retry_until=?,execution_checked=?,provider=COALESCE(?,provider) WHERE id=? AND status='delivered' AND execution_status='pending'").run(result.status, result.reason ?? null, result.retryUntil ?? null, now, result.provider || null, id);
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
      if (action === 'release' && o.status === 'delivered' && o.execution_status === 'blocked_usage_limit') {
        this.db.prepare("UPDATE occurrences SET execution_status='usage_limit_acknowledged',execution_checked=? WHERE id=?").run(now, id);
        this.wakeInherited(o,now);
        return;
      }
      if (action === 'release' && o.quota_hold_until>now) {
        this.db.prepare("UPDATE occurrences SET quota_hold_until=NULL,next_attempt=CASE WHEN status='blocked_usage_limit' THEN ? ELSE next_attempt END WHERE id=?").run(now,id);
        this.wakeInherited(o,now);return;
      }
      if (action === 'abandon' && ['delivery_unknown','blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable','queued_busy','scheduled','checking'].includes(o.status)) {
        this.db.prepare("UPDATE occurrences SET status='cancelled',reason='abandoned_by_user',updated=? WHERE id=?").run(now, id);return;
      }
      if (action === 'retry' && ['blocked_authentication','blocked_destination','blocked_usage_limit','blocked_unavailable'].includes(o.status)) {
        if(o.quota_hold_until>now)throw new Error('Action not permitted before the recorded usage limit clears; acknowledge the reset first');
        const s = this.get(o.schedule_id);
        if (!s || s.deleted || !s.enabled) throw new Error('Schedule is paused or deleted; enable before retry');
        this.db.prepare("UPDATE occurrences SET status='scheduled',failures=0,next_attempt=?,reason='retry_requested',updated=? WHERE id=?").run(now, id);if(o.status==='blocked_usage_limit')this.wakeInherited(o,now);return;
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
