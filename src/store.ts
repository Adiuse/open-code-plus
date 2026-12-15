import { mkdir, readFile, rename, writeFile, chmod } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export type JobStatus = "dispatching" | "running" | "completed" | "failed" | "cancelled" | "accepted" | "rejected";

export interface JobRecord {
  jobId: string;
  accountId: string;
  projectId: string;
  managerSessionId: string | null;
  workerId: string;
  workerRole: string;
  workerDirectory: string;
  workerSessionId: string | null;
  task: string;
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  error?: string;
  acceptance: {
    status: "pending" | "accepted" | "rejected";
    evidence: string[];
    reason?: string;
    decidedAt?: string;
  };
}

export class TaskStore {
  private readonly jobs = new Map<string, JobRecord>();
  private ready: Promise<void>;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    await chmod(dirname(this.filePath), 0o700);
    try {
      const raw = await readFile(this.filePath, "utf8");
      await chmod(this.filePath, 0o600);
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Task state must be a JSON array.");
      for (const item of parsed) {
        if (item && typeof item === "object" && typeof (item as JobRecord).jobId === "string") {
          const job = item as JobRecord;
          this.jobs.set(job.jobId, job);
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  private async persist(): Promise<void> {
    const snapshot = [...this.jobs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const tmp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.filePath);
    await chmod(this.filePath, 0o600);
  }

  async upsert(job: JobRecord): Promise<void> {
    await this.ready;
    const operation = this.writeQueue.then(async () => {
      const previous = this.jobs.get(job.jobId);
      this.jobs.set(job.jobId, structuredClone(job));
      try {
        await this.persist();
      } catch (error) {
        if (previous) this.jobs.set(job.jobId, previous);
        else this.jobs.delete(job.jobId);
        throw error;
      }
    });
    this.writeQueue = operation.catch(() => undefined);
    await operation;
  }

  async get(jobId: string): Promise<JobRecord | undefined> {
    await this.ready;
    await this.writeQueue;
    const job = this.jobs.get(jobId);
    return job ? structuredClone(job) : undefined;
  }

  async list(): Promise<JobRecord[]> {
    await this.ready;
    await this.writeQueue;
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((job) => structuredClone(job));
  }
}

export function newJobId(): string {
  return `job_${randomUUID()}`;
}
