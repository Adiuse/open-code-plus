import { readFile, realpath, writeFile, rename, mkdir, chmod } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { isPathInside, isPathWithinAllowedRoots } from "./path.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/);

const WorkerSchema = z.object({
  id: slug,
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().min(1).max(80),
  directory: z.string().min(1),
  agent: z.string().trim().min(1).max(80).optional(),
  model: z.object({
    providerID: z.string().trim().min(1).max(100),
    id: z.string().trim().min(1).max(150),
  }).optional(),
});

const AccountSchema = z.object({
  schemaVersion: z.literal(1),
  id: slug,
  name: z.string().trim().min(1).max(100),
  baseUrl: z.string().url(),
  allowedRoots: z.array(z.string().min(1)).min(1),
});

const ProjectSourceSchema = z.object({
  type: z.enum(["local", "github"]),
  repository: z.string().trim().min(1).max(200).optional(),
  remoteUrl: z.string().trim().min(1).max(1000).optional(),
  branch: z.string().trim().min(1).max(255).optional(),
}).optional();

const ProjectSchema = z.object({
  schemaVersion: z.literal(1),
  id: slug,
  name: z.string().trim().min(1).max(120),
  directory: z.string().min(1),
  source: ProjectSourceSchema,
  managerSessionId: z.string().trim().min(1).max(200).nullable().default(null),
  workers: z.array(WorkerSchema).default([]),
});

export interface WorkerConfig {
  id: string;
  name: string;
  role: string;
  directory: string;
  agent?: string;
  model?: { providerID: string; id: string };
}

export interface AccountConfig {
  schemaVersion: 1;
  id: string;
  name: string;
  baseUrl: string;
  allowedRoots: string[];
}

export interface ProjectSource {
  type: "local" | "github";
  repository?: string;
  remoteUrl?: string;
  branch?: string;
}

export interface ProjectConfig {
  schemaVersion: 1;
  id: string;
  name: string;
  directory: string;
  source?: ProjectSource;
  managerSessionId: string | null;
  workers: WorkerConfig[];
}

export interface BridgeConfig {
  root: string;
  account: AccountConfig;
  project: ProjectConfig;
  accountFile: string;
  projectFile: string;
  stateFile: string;
  password: string;
  allowedRootsReal: string[];
  projectDirectoryReal: string;
  workerDirectoriesReal: Map<string, string>;
}

async function readJson<T>(path: string, schema: { parse(value: unknown): T }): Promise<T> {
  const raw = await readFile(path, "utf8");
  const parsed: unknown = JSON.parse(raw);
  return schema.parse(parsed);
}

async function realDirectory(path: string, label: string): Promise<string> {
  if (!isAbsolute(path)) throw new Error(`${label} must be an absolute path`);
  try {
    return await realpath(path);
  } catch {
    throw new Error(`${label} does not exist or is not accessible: ${path}`);
  }
}

function ensureInsideRoots(
  path: string,
  roots: string[],
  label: string,
  allowRootItself = false,
): void {
  if (!isPathWithinAllowedRoots(path, roots, allowRootItself)) {
    const relation = allowRootItself ? "inside or equal to" : "a strict descendant of";
    throw new Error(`${label} must be ${relation} one configured account allowedRoot`);
  }
}

function pathsOverlap(a: string, b: string): boolean {
  return isPathInside(a, b) || isPathInside(b, a);
}

export async function loadConfig(projectIdInput?: string): Promise<BridgeConfig> {
  const projectId = projectIdInput ?? process.env.BRIDGE_PROJECT_ID;
  if (!projectId || !slug.safeParse(projectId).success) {
    throw new Error("A valid project ID is required. Start the bridge through scripts/run-bridge.sh <project-id>.");
  }

  const accountFile = resolve(root, "account.json");
  const projectFile = resolve(root, "projects", `${projectId}.json`);
  const account = await readJson<AccountConfig>(accountFile, AccountSchema);
  const project = await readJson<ProjectConfig>(projectFile, ProjectSchema);

  if (project.id !== projectId) throw new Error("Project ID does not match its project configuration filename.");

  const baseUrl = new URL(account.baseUrl);
  if (
    baseUrl.protocol !== "http:" ||
    baseUrl.hostname !== "127.0.0.1" ||
    baseUrl.username ||
    baseUrl.password ||
    (baseUrl.pathname !== "/" && baseUrl.pathname !== "") ||
    baseUrl.search ||
    baseUrl.hash
  ) {
    throw new Error("Account baseUrl must be a plain http://127.0.0.1:<port> URL without credentials, path, query, or fragment.");
  }

  const password = process.env.OPENCODE_PASSWORD;
  if (!password || password.trim().length < 16) {
    throw new Error("OPENCODE_PASSWORD is missing or unexpectedly short. Run scripts/capture-account-secret.sh as this account's Linux user.");
  }

  const allowedRootsReal = await Promise.all(
    account.allowedRoots.map((path, index) => realDirectory(path, `allowedRoots[${index}]`)),
  );
  const projectDirectoryReal = await realDirectory(project.directory, "Project directory");
  ensureInsideRoots(projectDirectoryReal, allowedRootsReal, "Project directory", true);
  const bridgeDirectoryReal = await realpath(root);
  if (pathsOverlap(projectDirectoryReal, bridgeDirectoryReal)) {
    throw new Error("Project directory must not overlap the Bridge installation directory.");
  }

  const workerDirectoriesReal = new Map<string, string>();
  const seenWorkerIds = new Set<string>();
  const seenWorkerDirectories = new Set<string>();

  for (const worker of project.workers) {
    if (seenWorkerIds.has(worker.id)) throw new Error(`Duplicate worker ID: ${worker.id}`);
    seenWorkerIds.add(worker.id);

    const workerDirectory = await realDirectory(worker.directory, `Worker ${worker.id} directory`);
    ensureInsideRoots(workerDirectory, allowedRootsReal, `Worker ${worker.id} directory`);

    if (pathsOverlap(projectDirectoryReal, workerDirectory) || pathsOverlap(bridgeDirectoryReal, workerDirectory)) {
      throw new Error(`Worker directory must not overlap the Manager project or Bridge installation directory: ${worker.directory}`);
    }
    for (const existing of seenWorkerDirectories) {
      if (pathsOverlap(existing, workerDirectory)) {
        throw new Error(`Worker directory overlaps another registered workspace: ${worker.directory}`);
      }
    }
    seenWorkerDirectories.add(workerDirectory);
    workerDirectoriesReal.set(worker.id, workerDirectory);
  }

  const stateFile = resolve(
    homedir(),
    ".local/state/opencode-orchestrator",
    account.id,
    project.id,
    "tasks.json",
  );

  return {
    root,
    account,
    project,
    accountFile,
    projectFile,
    stateFile,
    password,
    allowedRootsReal,
    projectDirectoryReal,
    workerDirectoriesReal,
  };
}

export async function saveProjectConfig(config: BridgeConfig): Promise<void> {
  const tmp = `${config.projectFile}.${process.pid}.tmp`;
  await mkdir(dirname(config.projectFile), { recursive: true, mode: 0o700 });
  await chmod(dirname(config.projectFile), 0o700);
  await writeFile(tmp, `${JSON.stringify(config.project, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, config.projectFile);
  await chmod(config.projectFile, 0o600);
}

export async function validateNewWorkerDirectory(config: BridgeConfig, directory: string): Promise<string> {
  const candidate = await realDirectory(directory, "Worker directory");
  ensureInsideRoots(candidate, config.allowedRootsReal, "Worker directory");
  const bridgeDirectoryReal = await realpath(config.root);
  if (pathsOverlap(candidate, config.projectDirectoryReal) || pathsOverlap(candidate, bridgeDirectoryReal)) {
    throw new Error("Worker directory must not overlap the Manager project or Bridge installation directory.");
  }
  for (const [workerId, existing] of config.workerDirectoriesReal) {
    if (pathsOverlap(existing, candidate)) {
      throw new Error(`Worker directory overlaps the workspace assigned to worker ${workerId}.`);
    }
  }
  return candidate;
}
