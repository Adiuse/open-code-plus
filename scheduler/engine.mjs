import { reasonFor, confirmedRejection, reportedRetryUntil } from './adapter.mjs';
import { ConfigurationError } from './selection.mjs';

const MAX_TIME = Number.MAX_SAFE_INTEGER;
export class Engine {
  constructor(store, adapter, { clock = Date.now, interval = 5000, batch = 30, concurrency = 2, maxFailures = 6, retentionDays = 0, executionDeadlineMs = 24*3600000, onFatal = null } = {}) {
    this.store = store; this.adapter = adapter; this.clock = clock; this.interval = interval;
    this.batch = batch; this.concurrency = concurrency; this.maxFailures = maxFailures; this.retentionDays = retentionDays; this.executionDeadlineMs=executionDeadlineMs; this.onFatal = onFatal;
    this.running = false; this.stopping = false; this.lastReconcile = 0; this.lastRetention = 0;
  }
  materialize() { this.store.materialize(this.clock(), Math.max(200, this.batch)); }
  start() {
    this.store.recover(this.clock());
    const fatal=()=>{if(this.stopping)return;this.stopping=true;clearInterval(this.clockTimer);clearInterval(this.timer);console.error('Scheduler stopped after an internal persistence or lifecycle error');this.onFatal?.();};
    const run = () => void this.tick().catch(fatal);
    // Even while a network preflight or inspection awaits I/O, record due work promptly.
    this.clockTimer = setInterval(() => { try { this.materialize(); } catch { fatal(); } }, Math.min(this.interval, 5000));
    this.timer = setInterval(run, this.interval); run();
  }
  async stop() { this.stopping = true; clearInterval(this.timer); clearInterval(this.clockTimer); while (this.running) await new Promise(r => setTimeout(r, 25)); }
  defer(o, kind, provider = null, reportedUntil = null) {
    const now = this.clock();
    const retryable = ['blocked_usage_limit', 'blocked_unavailable'].includes(kind);
    // A busy check is not a failure or a submission attempt.
    const failures = (o.failures || 0) + (retryable ? 1 : 0);
    let next = MAX_TIME;
    if (kind === 'queued_busy') next = now + 30000;
    if (retryable && failures < this.maxFailures) next = Math.max(reportedUntil??0,now + Math.min(3600000, 60000 * 2 ** (failures - 1)));
    this.store.defer(o.id, kind, now, { reason: retryable && failures >= this.maxFailures ? `${kind}_retry_budget_exhausted` : kind, next, failure: retryable, provider });
  }
  hold(o, hold, provider = null) {
    this.store.defer(o.id, 'blocked_usage_limit', this.clock(), { reason: 'previous_execution_rate_limited', next: hold.retry_until ?? MAX_TIME, provider });
  }
  async inspect() {
    const now = this.clock();
    if (now - this.lastReconcile >= 60000) {
      this.lastReconcile = now;
      for (const o of this.store.unknown(now, 10)) {
        if (this.stopping) break;
        let id;
        try { id = await this.adapter.findDelivery(o); }
        catch { /* Absence or network failure is never proof that a send failed. */ }
        if (id) this.store.reconciled(o.id, id, this.clock());
        this.store.noteReconcile(o.id, this.clock());
      }
    }
    if (typeof this.adapter.execution === 'function') {
      for (const o of this.store.awaitingExecution(this.clock(), 10)) {
        if (this.stopping) break;
        let result;
        try { result = await this.adapter.execution(o, this.clock()); }
        catch { result = { status: 'pending' }; }
        if(result.status==='pending'&&this.clock()-(o.updated??o.created)>this.executionDeadlineMs)result={...result,status:'unknown',reason:'execution_observation_timeout'};
        this.store.noteExecution(o.id, result, this.clock());
      }
    }
  }
  async handle(candidate) {
    if (this.stopping) return;
    const o = this.store.claim(candidate.id,this.clock(),!!this.adapter.gateway); if (!o) return;
    const priorHold = this.store.usageHold(o.session, this.clock(), o.provider, o.id);
    if (priorHold) { this.hold(o, priorHold, o.provider); return; }
    let result;
    try { result = await this.adapter.preflight(o); }
    catch (e) { this.defer(o, reasonFor(e),null,reportedRetryUntil(e,this.clock())); return; }
    if (!result || !['ready','queued_busy'].includes(result.status)) { this.defer(o, 'blocked_unavailable'); return; }
    if (result.status !== 'ready') { this.defer(o, result.status, result.provider); return; }
    const providerHold = this.store.usageHold(o.session, this.clock(), result.provider, o.id);
    if (providerHold) { this.hold(o, providerHold, result.provider); return; }
    if (this.stopping) { this.store.defer(o.id, 'scheduled', this.clock(), { reason: 'shutdown_before_submit' }); return; }
    let resolved=null;
    const guarded=!!o.selection||!!this.adapter.gateway;
    if(guarded){
      let plan;
      try{plan=await this.adapter.planSelection(o);}
      catch(e){
        if(e instanceof ConfigurationError)this.store.blockConfiguration(o.id,e.reason,this.clock());
        else this.defer(o,reasonFor(e),result.provider,reportedRetryUntil(e,this.clock()));
        return;
      }
      if(plan.status!=='ready'){this.defer(o,'queued_busy',plan.provider);return;}
      const hold=this.store.usageHold(o.session,this.clock(),plan.provider,o.id);
      if(hold){this.hold(o,hold,plan.provider);return;}
      if(this.stopping||!this.store.beginConfiguration(o.id,o.claim_revision,plan.target,this.clock())){
        this.store.defer(o.id,'scheduled',this.clock(),{reason:'changed_before_configuration'});return;
      }
      let guardError;
      const allowed=()=>{try{return !this.stopping&&this.store.claimValid(o.id,o.claim_revision)&&!this.store.usageHold(o.session,this.clock(),plan.provider,o.id);}catch(e){guardError=e;throw e;}};
      const record=(phase,detail)=>{try{return allowed()&&this.store.recordConfiguration(o.id,o.claim_revision,phase,detail,this.clock());}catch(e){guardError=e;throw e;}};
      try{resolved=await this.adapter.applySelection(o,plan,allowed,record);}
      catch(e){
        if(guardError)throw guardError;
        if(!this.store.blockConfiguration(o.id,e instanceof ConfigurationError?e.reason:'configuration_outcome_unknown',this.clock()))throw new Error('Lost configuration claim');
        return;
      }
      if(this.stopping||this.store.usageHold(o.session,this.clock(),plan.provider,o.id)){
        if(!this.store.blockConfiguration(o.id,'shutdown_or_provider_hold_during_configuration',this.clock()))throw new Error('Lost configuration claim');return;
      }
      result.provider=plan.provider;
    }
    // Transaction rechecks enabled, deletion, revision and claim after awaited verification.
    const sending = this.store.promote(o.id, o.claim_revision, result.provider, this.clock(),resolved);
    if (!sending) { if(guarded)this.store.blockConfiguration(o.id,'schedule_changed_during_configuration',this.clock());else this.store.defer(o.id, 'scheduled', this.clock(), { reason: 'changed_before_submit' }); return; }
    let remoteId;
    try { remoteId = await this.adapter.submit(sending); } catch (e) {
      const rejection = confirmedRejection(e);
      if (rejection) this.defer(sending, rejection, sending.provider,reportedRetryUntil(e,this.clock()));
      else if(!this.store.finish(sending.id, 'delivery_unknown', this.clock(), { reason: 'unconfirmed_after_submit' })) throw new Error('Lost dispatch claim');
      return;
    }
    // Store write failure is fatal, not an adapter failure: favor recovery over more dispatches.
    if(!this.store.finish(sending.id, 'delivered', this.clock(), { remoteId })) throw new Error('Lost dispatch claim');
  }
  async tick() {
    if (this.running || this.stopping) return;
    this.running = true;
    try {
      this.materialize();
      await this.inspect();
      if (this.stopping) return;
      const now = this.clock();
      if (this.retentionDays > 0 && now - this.lastRetention >= 86400000) {
        this.lastRetention = now; this.store.redactTerminalBefore(now - this.retentionDays * 86400000);
      }
      const candidates = this.store.candidates(now,this.batch,!!this.adapter.gateway);
      for (let i = 0; i < candidates.length && !this.stopping; i += this.concurrency) {
        const results=await Promise.allSettled(candidates.slice(i, i + this.concurrency).map(o => this.handle(o)));
        const failure=results.find(r=>r.status==='rejected');if(failure)throw failure.reason;
      }
    } finally { this.running = false; }
  }
}
