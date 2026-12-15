import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const projectId = process.env.BRIDGE_PROJECT_ID;
if (!projectId) throw new Error("Set BRIDGE_PROJECT_ID for the smoke test.");

const childEnv: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) {
  if (value !== undefined) childEnv[key] = value;
}
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [
    resolve(root, "node_modules/tsx/dist/cli.mjs"),
    resolve(root, "src/index.ts"),
  ],
  env: childEnv,
  stderr: "inherit",
});
const client = new Client({ name: "opencode-orchestrator-smoke-test", version: "0.2.0" });

try {
  await client.connect(transport);
  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name).sort();
  const required = [
    "account_info", "project_info", "project_manager_candidates", "project_bind_manager",
    "worker_registry", "worker_register", "worker_unregister",
    "worker_health", "worker_list", "worker_dispatch", "worker_status",
    "worker_wait", "worker_result", "worker_cancel", "task_accept",
  ];
  const missing = required.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`Missing MCP tools: ${missing.join(", ")}`);

  const [account, project, workers, health] = await Promise.all([
    client.callTool({ name: "account_info", arguments: {} }),
    client.callTool({ name: "project_info", arguments: {} }),
    client.callTool({ name: "worker_registry", arguments: {} }),
    client.callTool({ name: "worker_health", arguments: {} }),
  ]);
  if (account.isError || project.isError || workers.isError || health.isError) {
    throw new Error("One or more account/project/worker health checks failed.");
  }
  process.stdout.write(`${JSON.stringify({
    mcpConnected: true,
    toolCount: names.length,
    tools: names,
    account,
    project,
    workers,
    health,
  }, null, 2)}\n`);
} finally {
  await client.close();
}
