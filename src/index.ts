import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { createOpenCodeClient } from "./client.js";
import { TaskStore } from "./store.js";
import { Orchestrator } from "./worker.js";

const config = await loadConfig();
const api = createOpenCodeClient(config);
const store = new TaskStore(config.stateFile);
const orchestrator = new Orchestrator(config, api, store);

const server = new McpServer({
  name: `opencode-orchestrator-${config.account.id}-${config.project.id}`,
  version: "0.3.0",
});

function success(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[bridge:${config.account.id}:${config.project.id}] ${message}`);
  return { content: [{ type: "text" as const, text: `Orchestrator error: ${message}` }], isError: true };
}

async function invoke<T>(operation: () => Promise<T> | T) {
  try { return success(await operation()); } catch (error) { return failure(error); }
}

server.registerTool(
  "account_info",
  { title: "Account identity", description: "Return the immutable ChatGPT/OpenCode account identity and the project scope of this Bridge instance." },
  async () => invoke(() => orchestrator.accountInfo()),
);

server.registerTool(
  "project_info",
  { title: "Project information", description: "Return the single project bound to this project-scoped MCP Bridge instance." },
  async () => invoke(() => orchestrator.projectInfo()),
);

server.registerTool(
  "project_manager_candidates",
  {
    title: "List Manager Session candidates",
    description: "List sessions whose OpenCode working directory is exactly this project root, so the user can bind the correct Manager Session.",
  },
  async () => invoke(() => orchestrator.managerCandidates()),
);

server.registerTool(
  "project_bind_manager",
  {
    title: "Bind Manager Session",
    description: "Bind the OpenCode Manager Session for this project. The session must belong to this exact project directory.",
    inputSchema: { sessionID: z.string().trim().min(2).max(200) },
  },
  async ({ sessionID }: { sessionID: string }) => invoke(() => orchestrator.bindManagerSession(sessionID)),
);

server.registerTool(
  "worker_registry",
  { title: "List project Workers", description: "List the Workers registered only for this account and this project." },
  async () => invoke(() => orchestrator.workerRegistry()),
);

server.registerTool(
  "worker_register",
  {
    title: "Register project Worker",
    description: "Register a Worker with its own existing dedicated workspace directory. Worker directories must be unique and inside this account's allowed roots.",
    inputSchema: {
      workerId: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/),
      name: z.string().trim().min(1).max(80),
      role: z.string().trim().min(1).max(80),
      directory: z.string().trim().min(1),
      agent: z.string().trim().min(1).max(80).optional(),
      model: z.object({
        providerID: z.string().trim().min(1).max(100),
        id: z.string().trim().min(1).max(150),
      }).optional(),
    },
  },
  async (input: { workerId: string; name: string; role: string; directory: string; agent?: string; model?: { providerID: string; id: string } }) => invoke(() => orchestrator.registerWorker(input)),
);

server.registerTool(
  "worker_unregister",
  {
    title: "Remove project Worker",
    description: "Remove a Worker from this project's registry. Workers with active jobs cannot be removed.",
    inputSchema: { workerId: z.string().min(2).max(64) },
  },
  async ({ workerId }: { workerId: string }) => invoke(() => orchestrator.unregisterWorker(workerId)),
);

server.registerTool(
  "worker_health",
  { title: "OpenCode account health", description: "Check the authenticated OpenCode server belonging to this account. It never connects to another account's server." },
  async () => invoke(() => orchestrator.health()),
);

server.registerTool(
  "worker_list",
  { title: "List project jobs", description: "List persisted jobs for this project only." },
  async () => invoke(() => orchestrator.listJobs()),
);

server.registerTool(
  "worker_dispatch",
  {
    title: "Dispatch project task",
    description: "Create a fresh Worker session on this same account's OpenCode server, in the selected Worker workspace. Returns a persistent job ID. Use worker_wait and worker_result afterward.",
    inputSchema: {
      workerId: z.string().trim().min(2).max(64),
      task: z.string().trim().min(1).max(16_000),
    },
  },
  async ({ workerId, task }: { workerId: string; task: string }) => invoke(() => orchestrator.dispatch(workerId, task)),
);

server.registerTool(
  "worker_status",
  { title: "Project job status", description: "Check a persisted job belonging to this exact account and project.", inputSchema: { jobId: z.string().min(5).max(200) } },
  async ({ jobId }: { jobId: string }) => invoke(() => orchestrator.status(jobId)),
);

server.registerTool(
  "worker_wait",
  {
    title: "Wait for project job",
    description: "Wait for the Worker session associated with this project job. This does not fetch the result.",
    inputSchema: { jobId: z.string().min(5).max(200), timeoutMs: z.number().int().min(1_000).max(600_000).optional() },
  },
  async ({ jobId, timeoutMs }: { jobId: string; timeoutMs?: number }) => invoke(() => orchestrator.wait(jobId, timeoutMs)),
);

server.registerTool(
  "worker_result",
  { title: "Get project job result", description: "Fetch the latest Worker output for a job belonging to this exact account and project." , inputSchema: { jobId: z.string().min(5).max(200) } },
  async ({ jobId }: { jobId: string }) => invoke(() => orchestrator.result(jobId)),
);

server.registerTool(
  "worker_cancel",
  { title: "Cancel project job", description: "Interrupt the Worker session for this project job. This does not revert filesystem changes.", inputSchema: { jobId: z.string().min(5).max(200) } },
  async ({ jobId }: { jobId: string }) => invoke(() => orchestrator.cancel(jobId)),
);

server.registerTool(
  "task_accept",
  {
    title: "Record task acceptance",
    description: "Record explicit acceptance or rejection of a completed Worker job. Acceptance requires evidence; rejection requires a reason.",
    inputSchema: {
      jobId: z.string().min(5).max(200),
      decision: z.enum(["accepted", "rejected"]),
      evidence: z.array(z.string().trim().min(1).max(1000)).max(20).default([]),
      reason: z.string().trim().max(2000).optional(),
    },
  },
  async (input: { jobId: string; decision: "accepted" | "rejected"; evidence: string[]; reason?: string }) => invoke(() => orchestrator.accept(input)),
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[bridge] account=${config.account.id} project=${config.project.id} connected over stdio`);
