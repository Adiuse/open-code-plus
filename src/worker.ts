import { realpath } from "node:fs/promises";
import type { BridgeConfig, WorkerConfig } from "./config.js";
import { saveProjectConfig, validateNewWorkerDirectory } from "./config.js";
import type { TaskStore, JobRecord } from "./store.js";
import { newJobId } from "./store.js";
import { asRecord, collectActiveSessionIds, responseData, safeJson, summarizeMessage } from "./format.js";

type Api = ReturnType<typeof import("./client.js")["createOpenCodeClient"]>;

function requiredId(value: string, label: string): string {
  const normalized = value.trim();
  if (!/^[a-zA-Z0-9_-]{2,200}$/.test(normalized)) throw new Error(`${label} is invalid.`);
  return normalized;
}

function jobNotFound(jobId: string): never {
  throw new Error(`Job not found in this account/project: ${jobId}`);
}

function isActiveStatus(status: JobRecord["status"]): boolean {
  return status === "dispatching" || status === "running";
}

function now(): string {
  return new Date().toISOString();
}

export class Orchestrator {
  private registryQueue: Promise<void> = Promise.resolve();
  private dispatchQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly config: BridgeConfig,
    private readonly api: Api,
    private readonly store: TaskStore,
  ) {}

  private async withRegistryLock<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.registryQueue;
    let release!: () => void;
    this.registryQueue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async accountInfo() {
    const server = await this.api.server.info();
    return {
      accountId: this.config.account.id,
      accountName: this.config.account.name,
      projectId: this.config.project.id,
      projectName: this.config.project.name,
      server: this.config.account.baseUrl,
      version: server.version ?? "unknown",
      pid: server.pid ?? null,
      scope: "single-account / single-project",
    };
  }

  projectInfo() {
    return {
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      projectName: this.config.project.name,
      directory: this.config.projectDirectoryReal,
      source: this.config.project.source ?? { type: "local" },
      managerSessionId: this.config.project.managerSessionId,
      managerSessionBound: Boolean(this.config.project.managerSessionId),
      workerCount: this.config.project.workers.length,
    };
  }

  async managerCandidates() {
    const listed = await this.api.session.list({
      directory: this.config.projectDirectoryReal,
      limit: 50,
      order: "desc",
    });
    const sessions = responseData(listed).map((item) => {
      const session = asRecord(item);
      return {
        id: session.id ?? null,
        title: session.title ?? null,
        directory: session.directory ?? this.config.projectDirectoryReal,
        time: session.time ?? null,
      };
    });
    return { projectId: this.config.project.id, count: sessions.length, sessions };
  }

  private async verifyBoundManagerSession(): Promise<void> {
    const sessionID = this.config.project.managerSessionId;
    if (!sessionID) throw new Error("No Manager Session is bound to this project.");
    const raw = await this.api.session.get({ sessionID });
    const info = asRecord(asRecord(raw).data ?? raw);
    const directory = info.directory ?? asRecord(info.location).directory;
    if (typeof directory !== "string") {
      throw new Error("OpenCode did not return a verifiable directory for the bound Manager session.");
    }
    const actual = await realpath(directory);
    if (actual !== this.config.projectDirectoryReal) {
      throw new Error("The bound Manager Session no longer belongs to this project directory.");
    }
  }

  async bindManagerSession(sessionIdInput: string) {
    return this.withRegistryLock(() => this.bindManagerSessionLocked(sessionIdInput));
  }

  private async bindManagerSessionLocked(sessionIdInput: string) {
    const sessionID = requiredId(sessionIdInput, "Manager session ID");
    const raw = await this.api.session.get({ sessionID });
    const info = asRecord(asRecord(raw).data ?? raw);
    const directory = info.directory ?? asRecord(info.location).directory;
    if (typeof directory !== "string") {
      throw new Error("OpenCode did not return a verifiable directory for the Manager session.");
    }
    const actual = await realpath(directory);
    if (actual !== this.config.projectDirectoryReal) {
      throw new Error("Manager session belongs to a different project directory; refusing to bind it.");
    }
    const previous = this.config.project.managerSessionId;
    this.config.project.managerSessionId = sessionID;
    try {
      await saveProjectConfig(this.config);
    } catch (error) {
      this.config.project.managerSessionId = previous;
      throw error;
    }
    return {
      bound: true,
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      managerSessionId: sessionID,
      directory: actual,
    };
  }

  workerRegistry() {
    return {
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      count: this.config.project.workers.length,
      workers: this.config.project.workers.map((worker) => ({
        id: worker.id,
        name: worker.name,
        role: worker.role,
        directory: this.config.workerDirectoriesReal.get(worker.id),
        agent: worker.agent ?? null,
        model: worker.model ?? null,
        maxActive: 1,
      })),
    };
  }

  async registerWorker(input: {
    workerId: string;
    name: string;
    role: string;
    directory: string;
    agent?: string;
    model?: { providerID: string; id: string };
  }) {
    return this.withRegistryLock(() => this.registerWorkerLocked(input));
  }

  private async registerWorkerLocked(input: {
    workerId: string;
    name: string;
    role: string;
    directory: string;
    agent?: string;
    model?: { providerID: string; id: string };
  }) {
    const workerId = requiredId(input.workerId, "Worker ID");
    if (this.config.project.workers.some((worker) => worker.id === workerId)) {
      throw new Error(`Worker already exists: ${workerId}`);
    }
    const directory = await validateNewWorkerDirectory(this.config, input.directory);
    const worker: WorkerConfig = {
      id: workerId,
      name: input.name.trim(),
      role: input.role.trim(),
      directory,
      ...(input.agent ? { agent: input.agent.trim() } : {}),
      ...(input.model ? { model: input.model } : {}),
    };
    this.config.project.workers.push(worker);
    this.config.workerDirectoriesReal.set(workerId, directory);
    try {
      await saveProjectConfig(this.config);
    } catch (error) {
      this.config.project.workers = this.config.project.workers.filter((item) => item.id !== workerId);
      this.config.workerDirectoriesReal.delete(workerId);
      throw error;
    }
    return { registered: true, accountId: this.config.account.id, projectId: this.config.project.id, worker };
  }

  async unregisterWorker(workerIdInput: string) {
    return this.withRegistryLock(() => this.unregisterWorkerLocked(workerIdInput));
  }

  private async unregisterWorkerLocked(workerIdInput: string) {
    const workerId = requiredId(workerIdInput, "Worker ID");
    const active = (await this.store.list()).filter((job) => job.workerId === workerId && isActiveStatus(job.status));
    if (active.length) throw new Error(`Cannot remove worker ${workerId}; it has ${active.length} active job(s).`);
    const index = this.config.project.workers.findIndex((worker) => worker.id === workerId);
    if (index < 0) throw new Error(`Worker not found: ${workerId}`);
    const [removed] = this.config.project.workers.splice(index, 1);
    this.config.workerDirectoriesReal.delete(workerId);
    try {
      await saveProjectConfig(this.config);
    } catch (error) {
      this.config.project.workers.splice(index, 0, removed);
      this.config.workerDirectoriesReal.set(workerId, await realpath(removed.directory));
      throw error;
    }
    return { removed: true, workerId, name: removed.name };
  }

  async listJobs() {
    const jobs = await this.store.list();
    return {
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      count: jobs.length,
      jobs: jobs.map(({ task, ...job }) => ({ ...job, taskPreview: task.slice(0, 240) })),
    };
  }

  private async activeIds(): Promise<Set<string>> {
    return collectActiveSessionIds(await this.api.session.active());
  }

  private async getJob(jobIdInput: string): Promise<JobRecord> {
    const jobId = requiredId(jobIdInput, "Job ID");
    const job = await this.store.get(jobId);
    if (!job || job.accountId !== this.config.account.id || job.projectId !== this.config.project.id) {
      return jobNotFound(jobId);
    }
    return job;
  }

  private async verifyJobSession(job: JobRecord): Promise<void> {
    if (!job.workerSessionId) throw new Error("Job has no Worker session yet.");
    const raw = await this.api.session.get({ sessionID: job.workerSessionId });
    const info = asRecord(asRecord(raw).data ?? raw);
    const directory = info.directory ?? asRecord(info.location).directory;
    if (typeof directory !== "string") throw new Error("Cannot verify the Worker session directory.");
    const actual = await realpath(directory);
    const expected = await realpath(job.workerDirectory);
    if (actual !== expected) throw new Error("Worker session directory mismatch; refusing to operate on this session.");
  }

  async dispatch(workerIdInput: string, taskInput: string) {
    const previous = this.dispatchQueue;
    let release!: () => void;
    this.dispatchQueue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      return await this.dispatchLocked(workerIdInput, taskInput);
    } finally {
      release();
    }
  }

  private async dispatchLocked(workerIdInput: string, taskInput: string) {
    if (!this.config.project.managerSessionId) {
      throw new Error("No Manager Session is bound to this project. Use project_manager_candidates, then project_bind_manager before dispatching tasks.");
    }
    await this.verifyBoundManagerSession();
    const workerId = requiredId(workerIdInput, "Worker ID");
    const worker = this.config.project.workers.find((item) => item.id === workerId);
    if (!worker) throw new Error(`Worker is not registered in project ${this.config.project.id}: ${workerId}`);

    const task = taskInput.trim();
    if (!task) throw new Error("Task must not be empty.");
    if (task.length > 16_000) throw new Error("Task exceeds the 16000-character limit.");

    const workerDirectory = this.config.workerDirectoriesReal.get(workerId);
    if (!workerDirectory) throw new Error(`Worker directory is not validated: ${workerId}`);

    const jobs = await this.store.list();
    const active = await this.activeIds();
    for (const existing of jobs) {
      if (existing.workerId === workerId && isActiveStatus(existing.status) && existing.workerSessionId) {
        if (active.has(existing.workerSessionId)) {
          throw new Error(`Worker ${workerId} already has an active job. Wait for or cancel it first.`);
        }
        existing.status = "completed";
        existing.updatedAt = now();
        await this.store.upsert(existing);
      }
    }

    const sessions = responseData(await this.api.session.list({
      directory: workerDirectory,
      limit: 100,
      order: "desc",
    }));
    const activeInWorkspace = sessions
      .map((item) => asRecord(item).id)
      .filter((id): id is string => typeof id === "string" && active.has(id));
    if (activeInWorkspace.length) {
      throw new Error(`Worker workspace ${workerId} has an active OpenCode session not available for a new job.`);
    }

    const job: JobRecord = {
      jobId: newJobId(),
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      managerSessionId: this.config.project.managerSessionId,
      workerId,
      workerRole: worker.role,
      workerDirectory,
      workerSessionId: null,
      task,
      status: "dispatching",
      createdAt: now(),
      updatedAt: now(),
      acceptance: { status: "pending", evidence: [] },
    };
    await this.store.upsert(job);

    try {
      const session = await this.api.session.create({
        location: { directory: workerDirectory },
      });
      if (!session.id) throw new Error("OpenCode created a Worker session without returning an ID.");
      job.workerSessionId = session.id;

      if (worker.agent) {
        await this.api.session.switchAgent({ sessionID: session.id, agent: worker.agent });
      }
      if (worker.model) {
        await this.api.session.switchModel({ sessionID: session.id, model: worker.model });
      }

      const boundedTask = [
        task,
        "",
        "[Execution boundary]",
        `Account ID: ${job.accountId}`,
        `Project ID: ${job.projectId}`,
        `Job ID: ${job.jobId}`,
        `Worker ID: ${job.workerId}`,
        `Work only in this dedicated Worker workspace: ${workerDirectory}`,
        "Do not access or modify files outside this workspace.",
        "Do not claim tests passed unless you ran them and can report the exact commands and results.",
        "Return a concise summary of changes, files changed, tests run, and any unresolved issues.",
      ].join("\n");

      await this.api.session.prompt({ sessionID: session.id, text: boundedTask });
      job.status = "running";
      job.updatedAt = now();
      await this.store.upsert(job);
      return {
        accepted: true,
        accountId: job.accountId,
        projectId: job.projectId,
        managerSessionId: job.managerSessionId,
        jobId: job.jobId,
        workerId,
        workerSessionId: session.id,
        status: job.status,
        directory: workerDirectory,
      };
    } catch (error) {
      job.status = "failed";
      job.error = error instanceof Error ? error.message : String(error);
      job.updatedAt = now();
      await this.store.upsert(job);
      throw error;
    }
  }

  async status(jobIdInput: string) {
    const job = await this.getJob(jobIdInput);
    if (job.workerSessionId && isActiveStatus(job.status)) {
      const active = await this.activeIds();
      if (active.has(job.workerSessionId)) {
        job.status = "running";
      } else {
        job.status = "completed";
      }
      job.updatedAt = now();
      await this.store.upsert(job);
    }
    return {
      jobId: job.jobId,
      accountId: job.accountId,
      projectId: job.projectId,
      managerSessionId: job.managerSessionId,
      workerId: job.workerId,
      workerSessionId: job.workerSessionId,
      status: job.status,
      acceptance: job.acceptance,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      error: job.error ?? null,
    };
  }

  async wait(jobIdInput: string, timeoutMs = 300_000) {
    const job = await this.getJob(jobIdInput);
    if (!job.workerSessionId) throw new Error("Job has no Worker session.");
    await this.verifyJobSession(job);
    if (!isActiveStatus(job.status)) {
      return {
        jobId: job.jobId,
        completed: job.status === "completed" || job.status === "accepted" || job.status === "rejected",
        status: job.status,
      };
    }

    try {
      await this.api.experimental.session.wait(
        { sessionID: job.workerSessionId },
        { signal: AbortSignal.timeout(timeoutMs) },
      );
      job.status = "completed";
      job.updatedAt = now();
      await this.store.upsert(job);
      return { jobId: job.jobId, completed: true, timedOut: false, status: job.status };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        return { jobId: job.jobId, completed: false, timedOut: true, timeoutMs, status: "running" };
      }
      job.status = "failed";
      job.error = error instanceof Error ? error.message : String(error);
      job.updatedAt = now();
      await this.store.upsert(job);
      throw error;
    }
  }

  async result(jobIdInput: string) {
    const job = await this.getJob(jobIdInput);
    await this.verifyJobSession(job);
    if (isActiveStatus(job.status)) {
      const active = await this.activeIds();
      if (!active.has(job.workerSessionId!)) {
        job.status = "completed";
        job.updatedAt = now();
        await this.store.upsert(job);
      }
    }

    const response = await this.api.message.list({
      sessionID: job.workerSessionId!,
      limit: 30,
      order: "desc",
    });
    const messages = responseData(response).map(summarizeMessage);
    const assistantMessages = messages.filter((message) => message.role === "assistant");
    return {
      job: {
        jobId: job.jobId,
        accountId: job.accountId,
        projectId: job.projectId,
        managerSessionId: job.managerSessionId,
        workerId: job.workerId,
        workerSessionId: job.workerSessionId,
        status: job.status,
        acceptance: job.acceptance,
      },
      messageCountReturned: messages.length,
      latestAssistantMessages: assistantMessages.slice(0, 8),
      latestMessages: messages.slice(0, 12),
      rawFallback: assistantMessages.length === 0 ? safeJson(response, 12_000) : undefined,
    };
  }

  async cancel(jobIdInput: string) {
    const job = await this.getJob(jobIdInput);
    await this.verifyJobSession(job);
    const result = await this.api.session.interrupt({ sessionID: job.workerSessionId! });
    if (result.interrupted) {
      job.status = "cancelled";
      job.updatedAt = now();
      await this.store.upsert(job);
    }
    return { jobId: job.jobId, interrupted: result.interrupted, status: job.status };
  }

  async accept(input: { jobId: string; decision: "accepted" | "rejected"; evidence: string[]; reason?: string }) {
    const job = await this.getJob(input.jobId);
    if (isActiveStatus(job.status) && job.workerSessionId) {
      const active = await this.activeIds();
      if (active.has(job.workerSessionId)) {
        throw new Error("Cannot accept or reject a job while its Worker is still running.");
      }
      job.status = "completed";
      job.updatedAt = now();
      await this.store.upsert(job);
    }
    if (isActiveStatus(job.status)) throw new Error("Cannot accept or reject a job while its Worker is still running.");
    if (job.status === "failed" || job.status === "cancelled") {
      throw new Error(`Cannot accept or reject a ${job.status} job.`);
    }
    if (job.status === "accepted" || job.status === "rejected") {
      throw new Error(`Job already has a final acceptance decision: ${job.status}.`);
    }
    if (!input.evidence.length && input.decision === "accepted") {
      throw new Error("Acceptance requires at least one evidence item.");
    }
    if (input.decision === "rejected" && !input.reason?.trim()) {
      throw new Error("Rejection requires a reason.");
    }
    job.status = input.decision;
    job.acceptance = {
      status: input.decision,
      evidence: input.evidence.map((item) => item.trim()).filter(Boolean).slice(0, 20),
      ...(input.reason ? { reason: input.reason.trim() } : {}),
      decidedAt: now(),
    };
    job.updatedAt = now();
    await this.store.upsert(job);
    return {
      jobId: job.jobId,
      status: job.status,
      acceptance: job.acceptance,
    };
  }

  async health() {
    const info = await this.api.server.info();
    return {
      healthy: true,
      accountId: this.config.account.id,
      projectId: this.config.project.id,
      baseUrl: this.config.account.baseUrl,
      projectDirectory: this.config.projectDirectoryReal,
      version: info.version ?? "unknown",
      pid: info.pid ?? null,
    };
  }
}
