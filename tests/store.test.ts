import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskStore, newJobId, type JobRecord } from "../src/store.js";

function sampleJob(jobId: string): JobRecord {
  return {
    jobId,
    accountId: "account-one",
    projectId: "project-one",
    managerSessionId: "ses_manager",
    workerId: "backend",
    workerRole: "backend",
    workerDirectory: "/tmp/backend-worktree",
    workerSessionId: "ses_worker",
    task: "Test task",
    status: "running",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    acceptance: { status: "pending", evidence: [] },
  };
}

test("TaskStore persists and reloads jobs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "opencode-bridge-test-"));
  const file = join(dir, "state", "tasks.json");
  try {
    const id = newJobId();
    const store = new TaskStore(file);
    await store.upsert(sampleJob(id));
    const reloaded = new TaskStore(file);
    assert.equal((await reloaded.get(id))?.projectId, "project-one");
    assert.equal((await reloaded.list()).length, 1);
    const raw = JSON.parse(await readFile(file, "utf8"));
    assert.equal(raw[0].jobId, id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("TaskStore serializes concurrent upserts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "opencode-bridge-test-"));
  const file = join(dir, "tasks.json");
  try {
    const store = new TaskStore(file);
    const ids = Array.from({ length: 10 }, () => newJobId());
    await Promise.all(ids.map((id) => store.upsert(sampleJob(id))));
    assert.equal((await store.list()).length, 10);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
