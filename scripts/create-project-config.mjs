#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [id, name, directory] = process.argv.slice(2);
if (!id || !name || !directory) {
  console.error("Usage: create-project-config.sh <project-id> <project-name> <absolute-project-directory>");
  process.exit(2);
}
const result = spawnSync(process.execPath, [path.join(root, "bin/opencode-orchestrator.mjs"), "project", "init", "--local", directory, "--id", id, "--name", name, "--no-register-mcp"], { stdio: "inherit" });
process.exit(result.status ?? 1);
