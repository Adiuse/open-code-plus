# OpenCode Session Scheduler (0.1.0)

Provider-independent, per-Linux-account scheduler. It sends a normal user prompt to an existing OpenCode 2.5.1 session. It does not execute tools, change providers/models, access ChatGPT credentials, or make requests directly to Sub2API Plus. For the target ecosystem, configure the selected OpenCode session's provider to use the account-bound Sub2API Plus Gateway (see [Sub2API specification PR #5](https://github.com/Adiuse/sub2api-/pull/5)). The full Gateway/Browser Agent live acceptance remains a separate integration gate.

## Requirements and installation

- Linux, Node.js 24 LTS recommended (requires `node:sqlite` and Node 22.13+), OpenCode 2.5.1, `flock`, npm. Use separate Linux users for different accounts.
- Existing account-specific Bridge installation with `account.json`, registered `projects/<id>.json`, and `.account.env` captured **by that account's owner**. The project root and registered worker directories must be under the account's allowed roots and cannot overlap another registered project's scope. A Session must actually belong to an eligible directory; register the project first if necessary.
- Existing OpenCode server running for that account. The scheduler checks its URL against the current Linux user's OpenCode CLI service settings. It never uses the other account's server or credentials.

Run from the root of the PR branch as the intended Linux user, with no `sudo`:

```bash
npm ci
bash scripts/capture-account-secret.sh  # only if the existing secret is absent or outdated
# Optional first run in terminal (Ctrl+C stops only Scheduler):
bash scripts/run-scheduler.sh
```

The local management dashboard defaults to OpenCode port + 10:

| Linux user | OpenCode | Scheduler |
|---|---|---|
| `amirlin2` | `127.0.0.1:49374` | `http://127.0.0.1:49384/` |
| `oc-worker1` | `127.0.0.1:49375` | `http://127.0.0.1:49385/` |

Use a separate terminal, as the same Linux user, to retrieve the locally generated access token **only for login in your browser**:

```bash
bash scripts/run-scheduler.sh --token
```

Never paste the token into chat, Git, an OpenCode plugin config, or a URL. The server binds to loopback, uses an account-local access token and a separate random, server-revocable HttpOnly SameSite session cookie (8-hour lifetime; logout or service restart invalidates it), checks Origin and Host, and never needs the OpenCode password in the browser. Account-specific state lives in `~/.local/state/opencode-orchestrator/<account-id>/scheduler/` (owner-only directory; token and SQLite DB are private). No secrets are committed. If an account's Manager and Worker sessions reside on the same server, both may be selected when their directories are authorized; cross-account access remains prohibited.

### Run independently of the OpenCode window

 Stop any foreground scheduler before installing the service:

```bash
bash scripts/install-scheduler-service.sh
systemctl --user status opencode-session-scheduler.service
journalctl --user -u opencode-session-scheduler.service -n 40 --no-pager
```

To stop/start the service: `systemctl --user stop opencode-session-scheduler.service` / `systemctl --user start opencode-session-scheduler.service`. Stopping the service does not interrupt any OpenCode session. To keep it running across logout, the administrator can configure user lingering as appropriate for the host; the installer does not change it. The machine (and OpenCode server) must be up to deliver on time. The installer preserves a differing existing unit unless invoked with `--replace` after review; it backs up the old unit. The unit includes the discovered local Node and OpenCode CLI directories in PATH. No wake-from-suspend or power-on feature is provided. If the default HTTP port conflicts, set `OPENCODE_SCHEDULER_PORT` via a user unit override, and use the same URL in the GUI plugin. Never expose the dashboard publicly or proxy it across accounts.

### OpenCode desktop plugin entry point

The GUI part uses the official [OpenCode GUI plugin SDK](https://opencode.ai/docs/build/plugins/gui/) and is bundled for 2.5.1. The experimental GUI plugin contributes an **Open Session Scheduler** command and a composer pill that opens the local management companion in the user's browser. The browser companion supplies the full editable multi-schedule form with a plus button; the scheduler is not tied to the GUI plugin lifecycle. The GUI launcher is not a native in-window dashboard, and has not been loaded in the user's actual OpenCode Desktop here.

Build reproducibly before installation or after changing plugin source:

```bash
npm ci --prefix scheduler/plugin
npm run scheduler:build-plugin
```

Add the following entry to the existing OpenCode configuration's `plugins` array (preserve its existing entries). Replace the absolute path and port for the current user's installation. Do not copy config or a secret from the other account:

```json
{
  "plugins": [{
    "package": "/absolute/path/to/opencode-orchestrator-bridge/scheduler/plugin",
    "options": {"url": "http://127.0.0.1:49384/"}
  }]
}
```

The GUI distribution is generated by Vite; build it locally (do not hand edit it). Reload OpenCode and invoke **Open Session Scheduler**. The dashboard also works directly at the URL without the GUI part or any particular Provider.

## Behavior and safety

- Add as many independent schedules as required. Pick a verified project/session, date, time and explicit IANA timezone; once, interval (minutes, minimum 5), daily or weekly. The default UI interval is 300 minutes (5 hours), not a usage-limit reset guarantee.
- Edit, pause/resume, cancel/delete, and view delivery history. The SQLite v2 schema protects each schedule/occurrence with a unique ID and transaction; v1 databases migrate in place without changing their original request IDs. Back up the DB while the service is stopped before upgrading. An unsent preflight uses `checking`, and only a revision-checked atomic transition to `dispatching` increments the actual submission counter. A service lock prevents multiple active service processes in one account. Schedule revision prevents lost edits. Completed sends are never rolled back through the UI.
- Busy or queued inbox: wait and check again, no interrupt. `delivery: queue` prevents steering an already-running session in the busy race. The actual SDK accepts a caller-selected message ID; an exact acknowledged ID, session and message payload, or a matching existing inbox/message in that session during reconciliation, confirms delivery. If a timeout/crash cannot be reconciled, retain `delivery_unknown`; only cancel/abandon it, never auto-replay it.
- A delivered user prompt is distinct from model/tool success. The service checks the session message history for the corresponding idle outcome; an attributable limit failure is shown separately and blocks future scheduled sends to that session and the same known provider within the account pending a reported retry delay or explicit acknowledgment. A hold from an explicitly rejected 429 is also retained even when its unsent schedule is abandoned or deleted; acknowledge a confirmed reset in history to release it early. Already in-flight parallel requests cannot be recalled; a missing provider identifier limits the hold to the observed session. An unknown outcome is not claimed successful. Other providers may expose different error shapes; no quota reset is inferred. Authentication/destination/pre-dispatch errors require remediation; unavailable/rate limits use bounded backoff (default six failed checks/submissions before explicit user retry; busy checks do not consume this budget), and uncertain submit errors are never automatically retried. No account or provider switch.
- Catch-up policy is explicit: skip or latest-only within a configurable grace window (default companion 15 min). Normal timer ticks may deliver within 30 seconds; long outages coalesce older recurrence entries into one missed history entry, rather than a burst. Invalid/ambiguous initial local wall time is rejected; daily/weekly recurrence skips a nonexistent or ambiguous DST wall time, preserving weekday/local wall-clock semantics. An interval is elapsed minutes in UTC. Calendar inputs are limited to years 2000–2100. Coalesced older calendar slots are represented by a summary record rather than a separate row for every missed slot.
- The DB contains scheduling text and metadata; OS owner-only permissions protect it, not encryption at rest. The local dashboard is for the account owner. Raw prompt/credential fields are not written to operational logs; history lists non-sensitive status metadata, request/message identifiers, attempt counts, and supports pagination. The account-private registry history remains readable if a project is removed; a deleted/moved destination cannot be dispatched or selected as an eligible session. Optional terminal-message redaction removes the stored body after the configured age but retains identity and history metadata; it is disabled by default, does not erase SQLite backup/WAL copies or active schedule definitions, and is not secure erasure. Copy settings explicitly confirms that scheduling text may be included and never includes credentials. Back up or remove the account-specific state directory only while service is stopped, with understanding that pending work/history would be lost.
- `systemd` unit installation is opt-in. The service can operate with no GUI. Scheduler does not grant tool permissions or create new OpenCode sessions. Review unattended prompt permissions in OpenCode before scheduling destructive work.

## Resource and operational settings

Set these variables in the same account’s foreground environment or the user systemd unit override. Restart Scheduler for changes. These are execution and discovery budgets, not a fixed number of schedules.

| Environment variable | Default | Allowed |
|---|---:|---|
| `OPENCODE_SCHEDULER_PORT` | OpenCode port + 10 | 1024–65535, not OpenCode port |
| `OPENCODE_SCHEDULER_POLL_MS` | 5000 | 1000–30000 |
| `OPENCODE_SCHEDULER_BATCH` | 30 | 1–200 |
| `OPENCODE_SCHEDULER_CONCURRENCY` | 2 | 1–8 |
| `OPENCODE_SCHEDULER_MAX_FAILURES` | 6 | 1–12 |
| `OPENCODE_SCHEDULER_MAX_MESSAGE_BYTES` | 65536 | 1024–262144 |
| `OPENCODE_SCHEDULER_API_TIMEOUT_MS` | 10000 | 1000–60000 |
| `OPENCODE_SCHEDULER_SESSION_PAGES` | 100 | 1–1000 |
| `OPENCODE_SCHEDULER_HISTORY_PAGES` | 20 | 1–100 |
| `OPENCODE_SCHEDULER_OBSERVE_HOURS` | 24 | 1–168 |
| `OPENCODE_SCHEDULER_REDACT_DAYS` | 0, disabled | 0–3650 |

The engine checks due work independently of network waits, limits in-flight submissions, fairly rotates history reconciliation (10 per minute) and outcome observation (10 per tick), and preserves unknown delivery on incomplete evidence. Normal polling introduces a delay; no real-time SLA is promised. One pending occurrence per schedule bounds recurrence backlog without imposing a schedule count cap. DB size, local disk resources and session count remain practical limits (history uses pages of 100). A persistent write failure stops the service safely for recovery. Unknown deliveries can be abandoned, not replayed; a known provider rejection can be retried only under the bounded policy or explicitly after remediation. On pause/re-enable, queued unsent work obeys the configured missed policy.

## Tests and verification

```bash
npm test
npm run typecheck
npm run build
npm run test:scheduler
npm run scheduler:build-plugin
```

Tests exercise schedule creation, recurrence/timezones, persistence, crash recovery, idempotency boundary, busy queue, usage limit, auth/CSRF, different account DBs, project ownership, HTTP CRUD and the installed SDK contract. Use an isolated test project for live smoke testing: schedule a harmless prompt for the next minute, close the OpenCode GUI, verify the existing session receives exactly one user message, and inspect history. Then set the provider to Sub2API Plus on the same account, schedule a harmless file-read prompt and confirm Gateway/Browser Agent trace and local OpenCode tool permissions. Test quota errors and account failure without retrying a delivered prompt or switching accounts. Real OpenCode Desktop, user-service deployment, and real Sub2API Plus Browser Agent integration require the user's environment; they have not been asserted as passing based on local mock tests.

Full clause-by-clause static and local acceptance audit: [Persian audit matrix](../docs/architecture/opencode-session-scheduler-audit-fa.md). The live acceptance gates and the limits of the SDK contract are explicitly listed there.

Dependency security: the audit upgraded Zod, Vite, Solid and Seroval, but the pinned GUI SDK dependency chain still reports upstream advisories (see audit matrix). Do not interpret a successful bundle build as a production-security clearance.
