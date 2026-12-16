# OpenCode Session Scheduler (0.1.0)

Provider-independent, per-Linux-account scheduler. It sends a normal user prompt to an existing OpenCode 2.5.1 session. It does not execute tools, intentionally switch accounts or Providers, or access ChatGPT credentials. With strict Sub2API Plus discovery enabled it only makes an authenticated read-only Gateway model-manifest request; all prompts and tools still go through OpenCode. By default it follows current Session settings; explicit per-schedule Agent/model/reasoning choices can be matched or applied within the existing Provider. For the target ecosystem, configure the selected OpenCode session's provider to use the account-bound Sub2API Plus Gateway (see [Sub2API specification PR #5](https://github.com/Adiuse/sub2api-/pull/5)). The full Gateway/Browser Agent live acceptance remains a separate integration gate.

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

The native service listens only on 127.0.0.1, by default OpenCode port + 10 (e.g. 49384 for account 1 on port 49374). The Desktop discovers the service from its owner-private state. **No dashboard URL, browser launch, token retrieval, or recurring login is needed.** Account state lives in `~/.local/state/opencode-orchestrator/<account-id>/scheduler/` (owner-only directory; private SQLite). The legacy browser companion is disabled by default (see optional compatibility mode below).

### Run independently of the OpenCode window

 Stop any foreground scheduler before installing the service:

```bash
bash scripts/install-scheduler-service.sh
systemctl --user status opencode-session-scheduler.service
journalctl --user -u opencode-session-scheduler.service -n 40 --no-pager
```

To stop/start the service: `systemctl --user stop opencode-session-scheduler.service` / `systemctl --user start opencode-session-scheduler.service`. Stopping the service does not interrupt any OpenCode session. To keep it running across logout, the administrator can configure user lingering as appropriate for the host; the installer does not change it. The machine (and OpenCode server) must be up to deliver on time. The installer preserves a differing existing unit unless invoked with `--replace` after review; it backs up the old unit. The unit includes the discovered local Node and OpenCode CLI directories in PATH. No wake-from-suspend or power-on feature is provided. If the default HTTP port conflicts, set `OPENCODE_SCHEDULER_PORT` via a user unit override; the native plugin discovers the current port automatically from the owner file. Never expose the dashboard publicly. The optional multi-account portal described below is static-only; every authorized account service still authenticates and processes its own requests.

### Native OpenCode Desktop plugin — recommended

The plugin contributes a real Desktop side panel, a composer **Scheduler** pill, commands **Open Session Scheduler** / **Manage Scheduler Accounts**, and an always-accessible Settings page. It uses the official [OpenCode GUI plugin SDK](https://opencode.ai/docs/build/plugins/gui/) 2.5.1, not a WebView, external browser or launcher. The full scheduler UI is rendered in the Desktop window. The same background service sends the messages when Desktop is closed.

Run once (or rebuild after a pull):

```bash
npm ci
npm ci --prefix scheduler/plugin
npm run scheduler:build-plugin
bash scripts/install-scheduler-service.sh
```

If the existing service unit differs, review it and use the installer's explicit `--replace` option only if appropriate. Register eligible projects using the existing project setup workflow; an empty registry cannot expose Sessions. In the **global** OpenCode `opencode.json(c)` for the same Linux user's Desktop, add this entry to the existing `plugins` array. Use the actual absolute repository path and `account.json` ID. Replace the old Scheduler entry (do not duplicate it); drop its previous `url` and `portalUrl`. Preserve all other configuration.

```json
{
  "plugins": [{
    "package": "/home/amirlin2/Projects/opencode-orchestrator-bridge/scheduler/plugin",
    "options": {"accountId": "account-1"}
  }]
}
```

No credentials belong in the OpenCode config. The optional `accountId` can be omitted when exactly one owner-private account state directory exists. If several local account state directories exist, configure it explicitly; the plugin refuses to guess. Completely restart Desktop after the GUI bundle rebuild/config change. Open a Session and click **Scheduler** above the composer to display the side panel, or find **Session Scheduler** in Settings even without a Session. The service is enabled by systemd at user login independently of Desktop. Existing schedules/history and account settings remain in the original database; no migration/copy of account data is required.

- The main process automatically reads the current owner's private `native-owner.json` (0600, rotated each service start); neither the persistent browser token nor OpenCode/Gateway credentials are passed to the renderer. The owner RPC is AES-256-GCM encrypted and account-bound even on loopback. No credential is sent in plaintext, used in a URL, or copied into OpenCode config.
- The panel has three sections (Schedules, History and Accounts), a central account selector and summary, independent account-specific drafts and saved scheduling data, unlimited schedule entries subject to disk/resource limits, verified project/Session discovery, per-schedule Agent/Model/Reasoning options, live Gateway-aware catalog, explicit activity policy, recurrence/timezone and safe occurrence actions. The open Session is preselected only when its server origin and unique registered Session match the selected account. A stable creation ID and transactional canonical-request receipt recover an identical committed draft even if its due time passed or the catalog became unavailable. On transient failure, drafts are hidden until the account is verified again; uncertain saves can retry unchanged, not as a new schedule. Pages of five records, newest first with keyset cursors, bound transfers. Search/filter matches loaded rows; Load more retrieves additional rows. Export explicitly confirms disclosure of schedule text and traverses all account pages with an 8 MiB budget (not an atomic cross-page snapshot). History is fetched separately. The engine is unchanged; `match` is the safer default; explicitly choose `apply` to change Session settings only when idle. Actual SDK activity checks are optimistic, not an atomic transaction with manual composer activity.
- For another Linux user/account, first open Scheduler in that account's own Desktop, open **Accounts**, and generate a one-use invitation. Copy it privately to the central Desktop's **One-time invitation** field, then click **Connect account**. Repeat once per account. The invitation expires in five minutes and does not carry the owner password/token. A unique per-link derived key is persisted only in the receiving Desktop's owner-private `~/.local/state/opencode-orchestrator/.desktop-links/<account-id>.json` and the granting service's private SQLite. Links survive both restarts; revocation works from the granting Desktop (the granted access list in **Accounts**) or receiving Desktop (**Disconnect**). A lost enrollment response retains the derived key so that the connection can be checked; if it did not succeed, explicitly forget it and request a new invitation. Forgetting a local key does not itself revoke the owner grant; revoke separately in the owner panel. No central dispatch proxy, shared account data store or account switching is introduced. Use distinct globally unique account IDs and ports; the recipient must be trusted to manage all schedules and view schedule text in that account.
- If the second account runs only an OpenCode server (both servers are shown in one Desktop), no second Desktop window is needed. Under that second Linux **owner**, with its own separate Bridge installation, scheduler service running, and Node 24, run `node scheduler/native-invite.mjs` (or append the explicit local account ID when multiple private state directories exist). Paste the resulting private one-use invitation in the central Desktop's **Accounts → One-time invitation → Connect account**. Do not copy it to chat/logs or run as root. The grant is durable until explicitly revoked; the command does not print the OpenCode password, browser token, or owner key. After enrollment the account selector immediately shows the authorized account, with the selected value preserved across refreshes. Seeing an OpenCode server in the app alone is not permission to schedule on its owner's behalf.
- If the connected account displays no verified projects or Sessions, register the actual existing Session directory in that account's own Bridge registry. For scheduling alone, `node bin/opencode-orchestrator.mjs project init --local /absolute/project/directory --no-register-mcp` leaves the project's MCP configuration untouched. The directory must be within that account's explicit `allowedRoots`, existing and non-overlapping with other registered scopes. Register worker directories with their correct scope if appropriate. Click Refresh after registration. Never use another account's roots or credentials.
- Audit and failure boundaries: no plaintext native request/response, no browser token in IPC, exact account/port, protected local credentials, replay/clock-window checks, authenticated response and revocation fencing. Private files protect at rest by OS permissions, not disk encryption. Same-UID processes and root are trusted; don't copy the link directory or SQLite across Linux users. Native grants are limited to the explicit service, not GitHub or ChatGPT access. Disconnecting or closing the dashboard never deletes or pauses schedules.

**Live verification:** the exact SDK bundle is built, type-checked and exercised in a simulated Desktop JS/DOM host; real OpenCode Desktop (including the experimental host loader) and real Gateway/Browser Agent acceptance still need the target Linux host.

## Optional legacy browser dashboard (not used by Desktop)

The browser companion and portal remain available only for backward compatibility. Set `OPENCODE_SCHEDULER_LEGACY_BROWSER=1` in the user service environment to enable the owner browser UI; a nonzero existing portal port also opts in unless explicitly disabled with `0`. Restart the service, then retrieve the old browser token with `bash scripts/run-scheduler.sh --token` only if you choose to use that UI. Never share that token. The legacy dashboard remains separate from native Desktop credentials.

Keep one Scheduler, SQLite DB, registered project set, OpenCode server and Linux owner **per account**. The browser portal is a single static UI, not a central dispatch engine, credential proxy or shared database. It supports any number of explicitly enrolled account-local services (practical resource limits apply), an account selector, aggregate schedule metadata, and per-account drafts, history, CRUD and execution settings. Account IDs and local ports are explicitly entered; one port cannot be assigned to two accounts. There is no account discovery by port scanning and no account selection inside a shared OpenCode server. Distinct accounts on one shared OpenCode server or Provider identities not represented by separate account services are not a supported isolation boundary.

1. Choose one unused local portal port, e.g. `49400`. **As each account's owner**, opt that account's Scheduler in to that exact port. For a service installation:

   ```bash
   systemctl --user edit opencode-session-scheduler.service
   ```

   Add to the unit override:
   ```ini
   [Service]
   Environment=OPENCODE_SCHEDULER_PORTAL_PORT=49400
   ```

   Then `systemctl --user daemon-reload` and `systemctl --user restart opencode-session-scheduler.service`. For foreground use: `OPENCODE_SCHEDULER_PORTAL_PORT=49400 bash scripts/run-scheduler.sh`. Keep the account's normal Scheduler port distinct (e.g. 49384, 49385, or 49386 only if the third account actually uses OpenCode 49376). Do not use sudo or share `.account.env`. The service rejects collisions with its own ports; all account and portal ports on the host must be distinct.

2. Start the optional portal once, as a trusted local user in the updated repository:
   ```bash
   OPENCODE_SCHEDULER_PORTAL_PORT=49400 npm run scheduler:portal
   ```
   Open **http://127.0.0.1:49400/**. This command runs a foreground static asset server; closing it or the browser does **not** stop scheduled work. You can reopen it later. The native Desktop panel never uses this URL or starts the portal.

3. In the **local dashboard of each authorized account** (not the central portal), log in with the normal private Scheduler access token. Click **کد اتصال مرکزی** to generate a one-time pairing code. Enter the displayed account ID, Scheduler port and pairing code in the portal's **+ اتصال حساب** form. Repeat for the third or any additional account. The permanent access token is never accepted by the portal login. The code expires after 5 minutes and is consumed on first successful use.

4. Select the destination account before adding/editing its schedules; every form displays its owning account. The aggregate overview displays only schedule metadata and can refresh all connected accounts; switching accounts preserves account-scoped drafts. Use the independent logout/remove buttons to revoke that account's connection without changing its schedules. The local account dashboard also provides **لغو اتصال‌های مرکزی** to invalidate all outstanding portal grants and unused pairing codes. Closing/reloading the portal loses in-memory grants and drafts; reconnect using fresh codes. Account services and existing schedules continue. Grants expire after 8 hours, or earlier on revocation/account-service restart.

Only the exact explicitly configured loopback origin can use cross-origin API authorization. Portal requests omit cookies and use separate revocable random grants; no access token, grant, account DB or OpenCode password is stored by the static portal server or browser local storage. The same account service checks every destination, status and authorization; the browser validates the service account identity before sending a pairing code and when reading responses. As with other loopback services, run the portal from the trusted repository and verify the actual process/port before entering codes; a hostile local process that can impersonate a local origin is outside this browser trust boundary. Do not expose it on LAN/Internet, forward its port or disable CORS checks. No change to existing account passwords, project scopes or provider binding is needed.

## Agent, model and reasoning per schedule

Each schedule has optional `selection`: `{agent, model: {providerID,id,variant?}, policy}` (agent/model may be null; both null means use the current Session settings). Agent options come from the verified project's `agent.list` (primary/all, non-hidden); models come from enabled chat models in the existing Session Provider via `model.list`; variants are the actual model's advertised IDs. Choosing a model with no explicit variant selects its default, not an arbitrary assumed reasoning level. To choose only a reasoning variant, choose the current model explicitly and then its advertised variant. Unsupported/deleted options are rejected, not substituted. No account or Provider switch/fallback is allowed. In generic mode the list is explicitly marked OpenCode-only. For Sub2API Plus, use the account-local strict Gateway verification below.

- **Match-only (default for explicit choices):** dispatch only when current Session settings already match; never call a switch endpoint. A mismatch becomes `blocked_configuration`.
- **Apply when idle (explicit opt-in):** set the requested Agent and/or model/variant in the existing Session using the installed SDK's separate `session.switchAgent` and `session.switchModel` endpoints. Preserve unselected settings; only an advertised same-Provider agent-default transition is accepted during Agent selection. An unadvertised or foreign-Provider transition blocks the occurrence instead of sending a prompt. Changes persist in the Session as user-authorized settings; do not automatically restore settings (that could overwrite a later user action). OpenCode's Agent and tool permissions remain authoritative. Review the privileges of Build vs Plan before scheduling.

A read-only preflight validates destination, current config, active state, inbox and latest message; re-read after a configurable quiet interval (default 1s). The database transitions to `configuring` and records the intended config before any mutation. Check revision, enabled/deleted state, shutdown, known quota hold and the Session's settings/activity before each SDK switch, then verify the exact expected state and latest message after it. Record every requested/verified switch and final configuration in durable history. Check once more immediately before the atomic local dispatch claim and queued prompt; no interrupt, no replay after an ambiguous submit. If pause/edit/delete, activity or a network failure races with configuration, stop issuing switches/prompts, retain `blocked_configuration` for manual review (even if the original schedule was deleted). Restart during a configuration claim also requires review. Abandon clears that occurrence's review hold without sending; explicit retry revalidates the live state from the beginning. Earlier configuration-dependent deliveries must finish observation before a later scheduled message can change the same session. Actual attributable assistant Agent/model/variant are separately observed throughout the turn; any observed mismatch or a guarded terminal outcome without configuration evidence requires review before later sends. Acknowledgment does not resend or erase the actual outcome.

**Important concurrency boundary:** OpenCode 2.5.1's prompt API does not include Agent/model/variant or an expected-state compare-and-swap. `switchAgent`, `switchModel` and `prompt` are separate calls. The Scheduler serializes its own claims, performs optimistic checks/quiet-period verification, fails closed on detected interference, records any partial changes, and never blindly rolls them back. It cannot provide an atomic transaction with a manually operated OpenCode client or external Bridge. A race in the remaining gap is possible; the observed execution settings are reported separately and future delivery held for review if inconsistent. Prefer match-only where mutating shared sessions is undesirable. Actual Desktop/Gateway race acceptance and any stronger server-side conditional operation/lease remain required before claiming absolute interference-free operation.

## Strict Sub2API Plus capability discovery (per account)

For the Sub2API Plus deployment, enable this mode on **each** independently running account service. It is not a new shared routing layer. The account owner first configures one dedicated Gateway API-key group with only the intended Browser Agent account, with cross-account routing/fallback disabled; the OpenCode Provider must use this same key and Gateway. A pooled or composite multi-account group does not meet the isolation requirement. The Scheduler cannot prove group membership or ultimate browser identity using a model manifest; verify that configuration and the live Gateway traces as the administrator.

1. With the service stopped, create its owner-only configuration in `$HOME/.local/state/opencode-orchestrator/<account-id>/scheduler/gateway.json`. Set mode `0600` (or `0400`), owner = the Linux account running Scheduler; do not use a symlink, commit the file, paste its actual key into the portal, or share it across accounts. Use your actual values in place of these placeholders:

   ```json
   {
     "schemaVersion": 1,
     "accountId": "account-1",
     "providerID": "sub2api-plus",
     "baseUrl": "https://your-gateway.example/v1",
     "apiKey": "REPLACE_WITH_THIS_ACCOUNTS_GATEWAY_KEY"
   }
   ```

   HTTPS or HTTP on literal `127.0.0.1` is supported, with base path `/v1` or `/backend-api/codex`; no redirects, URL credentials, arbitrary paths or plain HTTP on a network. Use a user-controlled TLS endpoint or local secure tunnel for a network Gateway. The private config uses only the existing **Gateway API key**, never ChatGPT credentials or administrator tokens.

2. Make strict mode mandatory in this account's service override (not the central portal):

   ```ini
   [Service]
   Environment=OPENCODE_SCHEDULER_GATEWAY_REQUIRED=1
   ```

   Run `systemctl --user daemon-reload` and `systemctl --user restart opencode-session-scheduler.service`. A valid private file enables strict discovery even without this environment variable; setting the variable prevents a missing file from silently disabling it at restart. A config change requires service restart. Generic non-Gateway usage without the file remains supported.

3. In the account-local or central dashboard, select a verified Session and update execution options. The service uses the actual SDK `provider.get` (project scope) to match the configured Provider ID, exact base URL and exact API key from explicit Provider settings or authorization header. If SDK hides/redacts that key, does not expose the base URL, uses an incompatible authorization identity, or exposes unsupported routing headers, strict discovery refuses to send any manifest request or scheduled prompt. Do not weaken this check or expose keys through a new public endpoint; use a compatible private Provider configuration or an upstream account-bound attestation when available. Model/variant overlays that override routing are excluded.

4. The service performs only GET `/backend-api/codex/models` with that exact key; no generation request, no redirect, bounded response and deadline. It intersects enabled SDK chat model `modelID` (the actual Gateway alias) with manifest `slug`, `visibility=list`, `supported_in_api=true`, and `supported_reasoning_levels[].effort`. It reads the actual variant settings/body for `reasoningEffort`, `reasoning_effort`, or `reasoning.effort`, not the visible Variant name. Conflicting wire fields, duplicate aliases, missing/unsupported levels, alternate credentials and unavailable manifests fail closed. Model defaults are shown only when supported; when the default is unverified, the user must explicitly choose a verified variant. UI identifies Gateway-advertised versus OpenCode-only options.

5. A saved explicit Variant includes the server-validated `selection.gatewayEffort` in the same version-3 JSON snapshot. At dispatch, the service checks the manifest again and refuses a changed or removed effort, even if the Variant ID stayed identical. For apply-when-idle, it checks the actual configuration and obtains a fresh manifest again before the final activity fence. Strict inherited settings also use a guarded configuration/observation claim. Previously saved explicit variants without this new pin need editing/re-saving after strict mode is enabled. If a pinned effort is no longer available, explicitly reselect a supported variant after reviewing the change; no auto-substitution or automatic replay. Manifest errors become reviewable configuration blocks, not repeated generation attempts.

**Scope of proof:** Sub2API Plus `feat/v7-web-api-compatibility` currently exposes a group-scoped Codex models manifest; its handler can synthesize metadata from configured mappings or fallback metadata. The intersection proves only that both OpenCode and the authenticated Gateway group advertise the selected effort, not that the Browser Agent executes that semantic effort or that the group contains exactly one upstream account. The actual reasoning request/output and identity must be verified via non-sensitive traces in the live test. The browser portal, HTTP API, schedule export, SQLite history, and logs never receive the raw Gateway manifest, provider headers or key. No SDK dependencies changed. All actual prompts still go to the original OpenCode Session via its existing Provider.

## Behavior and safety

- Add as many independent schedules as required. Pick a verified project/session, date, time and explicit IANA timezone; once, interval (minutes, minimum 5), daily or weekly. The default UI interval is 300 minutes (5 hours), not a usage-limit reset guarantee.
- Edit, pause/resume, cancel/delete, and view delivery history. The SQLite v3 schema protects each schedule/occurrence with a unique ID and transaction; v1/v2 databases migrate in place without changing their original occurrence or request IDs. Back up the DB while the service is stopped before upgrading. An unsent preflight uses `checking`, and an explicit choice uses a durable `configuring` phase; only a revision-checked atomic transition to `dispatching` increments the actual submission counter. A service lock prevents multiple active service processes in one account. Schedule revision prevents lost edits. Completed sends are never rolled back through the UI.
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
| `OPENCODE_SCHEDULER_LEGACY_BROWSER` | 0 unless portal opted in | 0 or 1 |
| `OPENCODE_SCHEDULER_PORTAL_PORT` | 0, disabled on account service | 0 or 1024–65535, distinct from OpenCode and Scheduler ports (portal process defaults to 49400) |
| `OPENCODE_SCHEDULER_SELECTION_QUIET_MS` | 1000 | 0–10000 |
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
npm run scheduler:typecheck-plugin
```

Optional reproducible renderer and compiled main IPC smoke (test-only dependency outside shipped plugin):

```bash
npm install --prefix .test-tmp --no-save jsdom@27.0.1
JSDOM_MODULE="$PWD/.test-tmp/node_modules/jsdom/lib/api.js" node --conditions=browser tests/scheduler-native-ui-smoke.mjs
```

Tests also include an actual loopback mock Gateway HTTP manifest, redirect rejection, three account services with 12 Session destinations and 24 schedules, revocation racing storage/catalog access, and Gateway capability removal or remapping. Tests exercise schedule creation, recurrence/timezones, persistence, crash recovery, idempotency boundary, busy queue, usage limit, auth/CSRF, different account DBs, project ownership, HTTP CRUD, one-time pairing/revocation, a three-account portal with identical project/Session IDs, explicit selection catalog/variants, concurrent manual activity, pause/delete during configuration, v2→v3 database migration, observation mismatch and the installed SDK switch/prompt contract. Use an isolated test project for live smoke testing: schedule a harmless prompt for the next minute, close the OpenCode GUI, verify the existing session receives exactly one user message, and inspect history. Then set the provider to Sub2API Plus on the same account, schedule a harmless file-read prompt and confirm Gateway/Browser Agent trace and local OpenCode tool permissions. Test quota errors and account failure without retrying a delivered prompt or switching accounts. Real OpenCode Desktop, user-service deployment, and real Sub2API Plus Browser Agent integration require the user's environment; they have not been asserted as passing based on local mock tests.

Full clause-by-clause static and local acceptance audit: [Persian audit matrix](../docs/architecture/opencode-session-scheduler-audit-fa.md). The live acceptance gates and the limits of the SDK contract are explicitly listed there.

Dependency security: the audit upgraded Zod, Vite, Solid and Seroval, but the pinned GUI SDK dependency chain still reports upstream advisories (see audit matrix). Do not interpret a successful bundle build as a production-security clearance.

Multi-account/selection acceptance matrix: [Persian architecture extension and audit](../docs/architecture/opencode-session-scheduler-fa.md#۱۳-توسعه-چند-حساب-و-تنظیمات-اجرا), [updated static audit](../docs/architecture/opencode-session-scheduler-audit-fa.md). The previous GUI SDK dependency advisories remain; no SDK or dependency version changed for this extension.

Native Desktop architecture and acceptance matrix: [Persian native audit](../docs/architecture/opencode-session-scheduler-desktop-fa.md).

The complementary native UI re-audit is recorded in the [Desktop audit matrix](../docs/architecture/opencode-session-scheduler-desktop-fa.md#بازممیزی-تکمیلی-و-بهینهسازی-رابط). The compiled Solid DOM and scoped CSS were exercised in JSDOM; the actual Desktop layout still needs a visual check.
