# OpenCode Account / Project Orchestrator Bridge 0.3.1

A project-scoped stdio MCP server for OpenCode 2.5.1. Each Linux account runs its own Bridge installation and connects only to that account's own OpenCode server. Every project gets its own Manager Session binding, Worker Registry, MCP registration, and persistent Task Registry.

## Architecture decision

This Bridge is intentionally **single-account and single-project per MCP process**:

- `account.json` fixes the owning account and its own loopback OpenCode server.
- `projects/<project-id>.json` fixes exactly one project and its Worker Registry.
- OpenCode loads the MCP registration from that project's local configuration (never `--global`).
- Workers are separate OpenCode sessions on the **same OpenCode server as that account's Manager**, so they use the Providers/OAuth connected to that account.
- Another account's OpenCode server, credentials, projects, and task store are not addressable from this Bridge instance.
- Dot remains an account-level ChatGPT capability outside this MCP process. This Bridge does not claim to control or connect Dot to OpenCode sessions.

For multiple ChatGPT accounts, install/configure one copy per Linux account. Example:
- `amirlin2` / account 1 / OpenCode `127.0.0.1:49374`
- `oc-worker1` / account 2 / OpenCode `127.0.0.1:49375`

The second account is **not** a Worker of the first account. It is its own independent Manager ecosystem.

## Three levels

| Level | Stored identity / responsibility |
|---|---|
| Account | `accountId`, account label, own OpenCode endpoint, allowed filesystem roots, account credential |
| Project | `projectId`, project directory, source (local/GitHub), bound `managerSessionId`, project-specific Worker Registry |
| Task | `jobId`, account/project/manager/worker IDs, Worker session, lifecycle status, result, acceptance evidence |

A separate MCP process and Task Registry per project prevents one project's tool instance from selecting another project's workers or jobs.

## Project initialization: GitHub or local

The `opencode-orchestrator` command is installed once per Linux account. From the Bridge directory:

```bash
./bin/install-cli.sh
opencode-orchestrator --help
```

The installer creates `~/.local/bin/opencode-orchestrator` as a symlink to this Bridge installation. It refuses to overwrite an existing regular file or an unrelated symlink. Ensure `~/.local/bin` is in `PATH`.

### Option A — Clone from GitHub

Accepts `OWNER/REPO`, HTTPS URLs, and SSH URLs:

```bash
opencode-orchestrator project init --github Adiuse/sub2api-plus
opencode-orchestrator project init --github Adiuse/sub2api-plus --branch develop
opencode-orchestrator project init --github https://github.com/Adiuse/sub2api-plus.git --destination /home/amirlin2/Projects/sub2api-work
```

By default, the repository is cloned under the first `account.json` `allowedRoots` directory using the repository name. The destination parent must already exist, and an existing destination is never overwritten.

For private repositories, the command prefers an authenticated GitHub CLI session (`gh auth status` / `gh repo clone`). If `gh` is unavailable or not authenticated, it falls back to `git clone` using the supplied clone transport; this requires working Git credentials or SSH configuration. Authenticate interactively with `gh auth login` or configure SSH before cloning private repositories. Do not put access tokens in repository URLs or command arguments. GitHub credentials remain managed by `gh`/Git and are not copied into Bridge configuration.

### Option B — Register an existing local directory

```bash
opencode-orchestrator project init --local /home/amirlin2/Projects/Sub2API+
```

Local initialization does not copy, move, reset, or checkout project files. The only intended project-side change is the project-local OpenCode MCP configuration when automatic registration is enabled. If it is a Git repository, the command records the current branch and sanitized `origin` URL. Non-Git directories are also accepted, but Git worktree-based Worker provisioning will require initializing Git or cloning a repository first.

### Optional project metadata

```bash
opencode-orchestrator project init --github Adiuse/sub2api-plus \
  --id sub2api --name "Sub2API Plus" --branch main
```

Project IDs are stable slugs. If an ID already exists, initialization stops rather than overwriting the existing project configuration.

### What project init does

1. Validates the source and account `allowedRoots` boundary. A project may equal an explicitly configured allowedRoot; Worker directories remain strict descendants.
2. Clones GitHub repositories only when `--github` is used; local directories are left in place.
3. Detects Git remote and branch metadata where available.
4. Creates `projects/<project-id>.json` with an empty Worker Registry.
5. Creates the per-project Task Registry under `~/.local/state/opencode-orchestrator/<account-id>/<project-id>/tasks.json`.
6. Registers `orchestrator-<project-id>` as a **project-local MCP server** (unless `--no-register-mcp` is supplied).
7. For Git repositories, refuses to modify tracked OpenCode configuration. If OpenCode creates/changes an untracked project config, it adds that path to `.git/info/exclude` so account-local Bridge paths are not accidentally committed.

If MCP registration fails after the project config is created, the project and clone are retained. Resolve the reported issue and retry:

```bash
opencode-orchestrator project register <project-id>
```

`--no-register-mcp` creates the project and Task Registry without registering MCP; use `project register` later.

## Account configuration and credentials

Keep the existing `node_modules` and `package-lock.json`. Runtime dependencies remain:
- `@opencode/client@2.5.1`
- `@modelcontextprotocol/sdk@1.32.2`
- `zod@3.25.76`
- TypeScript `5.9.3`, `tsx`, Node types.

`account.json` is non-secret. For the current Manager account, verify:
- `id` is a stable slug such as `account-1`
- `baseUrl` is `http://127.0.0.1:49374`
- `allowedRoots` contains the account's project/worktree parent, e.g. `/home/amirlin2/Projects`
- If a project is stored outside those parent directories, add that exact project directory as another `allowedRoots` entry. An explicitly listed allowedRoot may itself be the Manager project root; Worker workspaces must still be strict descendants of an allowedRoot and must not overlap the Manager project.

For another Linux account, use a separate Bridge installation and its own `account.json`, e.g. account 2 points to `http://127.0.0.1:49375` and to that user's own project root.

Capture the current account's OpenCode service password once per Linux account:

```bash
./scripts/capture-account-secret.sh
```

Run as the Linux user that owns the account's OpenCode server. Do not use `sudo` and do not read another user's password. The script compares `account.json`'s URL with the current user's configured OpenCode service hostname/port, writes `.account.env` with mode `600`, does not print the password, and does not restart the service.

## Bind the Manager Session

After opening the project in OpenCode and creating a Session:
1. Call `project_manager_candidates`.
2. Select the session whose directory is exactly the current project root.
3. Call `project_bind_manager` with that session ID.

The Bridge refuses dispatch until a Manager Session is bound and verifies the selected session's actual directory.

## Register Workers

Workers use separate OpenCode sessions on the same account server, but each must have a dedicated existing workspace directory. Prefer separate Git worktrees or independent clones. Example:

```text
/home/amirlin2/Projects/
  sub2api-plus/                         # Manager project root
  .worktrees/sub2api-plus/backend/      # dedicated Backend worktree
  .worktrees/sub2api-plus/frontend/     # dedicated Frontend worktree
  .worktrees/sub2api-plus/qa/           # dedicated QA worktree
```

From the project's Manager Session, call `worker_register` for each existing directory. Example:

```json
{
  "workerId": "backend",
  "name": "Backend",
  "role": "backend",
  "directory": "/home/amirlin2/Projects/.worktrees/sub2api-plus/backend",
  "agent": "build"
}
```

`agent` is optional and must match an Agent configured in this account's OpenCode environment. `model` is optional and must refer to a Provider/Model available to this same account. Each Worker is limited to one active job at a time; different Workers can run concurrently in their separate directories.

## Task lifecycle

1. `worker_dispatch(workerId, task)` creates a persistent `jobId`, creates a Worker session in that Worker's dedicated directory, applies its optional Agent/Model, and queues the task.
2. `worker_status(jobId)` checks task state.
3. `worker_wait(jobId)` waits for completion.
4. `worker_result(jobId)` retrieves output.
5. The Manager reviews code and test evidence.
6. `task_accept(jobId, decision, evidence, reason?)` records explicit acceptance or rejection. Acceptance requires evidence; rejection requires a reason.

Other tools:
- `account_info`
- `project_info` (includes source metadata)
- `project_manager_candidates`
- `project_bind_manager`
- `worker_registry`
- `worker_list`
- `worker_register`
- `worker_unregister`
- `worker_health`
- `worker_dispatch`
- `worker_status`
- `worker_wait`
- `worker_result`
- `worker_cancel`
- `task_accept`

Job records persist across Bridge restarts. A completed job is not automatically accepted.

## Workspace boundary

This version validates that Worker directories:
- exist,
- are under the account's configured `allowedRoots`,
- are different from the Manager project root,
- are unique within the project.

This is an application-level workspace boundary, not a kernel sandbox. A process running under the same Linux user can still have OS-level access to other files allowed to that user. Do not treat prompt instructions or path validation as a substitute for OS isolation.

## Local validation

After account configuration, project initialization, and secret capture:

```bash
set -a; source .account.env; set +a
BRIDGE_PROJECT_ID=<project-id> npm run smoke
npm run typecheck
npm test
npm run build
```

The smoke test checks MCP tool discovery and authenticated Account/Project/Worker health. It does not dispatch a model task and does not consume model usage.

## Migration note from 0.1.0 / 0.2.0

The old 0.1.0 MVP connected Manager account 1 (`49374`) to Linux user `oc-worker1`'s OpenCode server (`49375`). That cross-account Worker link is incompatible with the agreed architecture.

In 0.2.0 and later, each account Bridge connects only to its own server:
- account 1 Bridge -> `49374`
- account 2 Bridge -> `49375`

The second account is not a Worker of the first account. Each account is its own independent Manager ecosystem, and each project inside that account has its own Manager Session and Worker Registry.

## OpenCode Session Scheduler

The optional account-local Session Scheduler delivers scheduled messages to existing OpenCode sessions, with a durable background service and an native OpenCode Desktop side panel and Settings page. It is provider-independent and targets Sub2API Plus as a separately verified end-to-end integration. The native multi-account dashboard automatically connects to the current Linux user’s service and connects to other explicitly authorized account-local services using one-time pairing (persistent, revocable links); each schedule can independently select its Agent, model and reasoning variant within its existing Provider. For Sub2API Plus, enable account-local strict manifest discovery to intersect actual OpenCode model/Variant settings with the authenticated Gateway group's advertised capabilities; no raw metadata or key reaches the Desktop renderer. The SDK switch and prompt endpoints are not atomic; the Scheduler uses durable configuration claims and optimistic activity checks, and blocks conflicts for review. See [installation and operation](scheduler/README.md) and [architecture (Persian)](docs/architecture/opencode-session-scheduler-fa.md).

Native Desktop setup and security audit: [architecture and test matrix (Persian)](docs/architecture/opencode-session-scheduler-desktop-fa.md). No recurring token entry or external browser is needed.
