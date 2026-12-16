#!/usr/bin/env bash
set -euo pipefail
umask 077
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ACCOUNT_ID="$(node -e 'const a=require(process.argv[1]); if(!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(a.id))process.exit(2); console.log(a.id)' "$ROOT/account.json")"
STATE="$HOME/.local/state/opencode-orchestrator/$ACCOUNT_ID/scheduler"
mkdir -p "$STATE"
[[ ! -L "$STATE" && -O "$STATE" ]] || { echo 'Unsafe state directory' >&2; exit 1; }
chmod 700 "$STATE"
[[ ! -L "$STATE/service.lock" && ( ! -e "$STATE/service.lock" || -O "$STATE/service.lock" ) ]] || { echo 'Unsafe scheduler lock' >&2; exit 1; }
if [[ "${1:-}" == --token ]]; then exec node --import tsx "$ROOT/scheduler/serve.mjs" --token; fi
SECRET="$ROOT/.account.env"
[[ -f "$SECRET" && -O "$SECRET" && ! -L "$SECRET" ]] || { echo 'Run scripts/capture-account-secret.sh first as the account owner.' >&2; exit 1; }
MODE="$(stat -c '%a' "$SECRET")"
[[ "$MODE" == 600 || "$MODE" == 400 ]] || { echo 'Unsafe account secret permissions' >&2; exit 1; }
CLI="$(command -v opencode || true)"
[[ -n "$CLI" ]] || { echo 'OpenCode CLI not found for this Linux account.' >&2; exit 1; }
EXPECTED="$(node -e 'console.log(new URL(require(process.argv[1]).baseUrl).origin)' "$ROOT/account.json")"
ACTUAL="http://$("$CLI" service get hostname):$("$CLI" service get port)"
[[ "$EXPECTED" == "$ACTUAL" ]] || { echo 'Account server binding does not match the current Linux user.' >&2; exit 1; }
set -a
source "$SECRET"
set +a
export OPENCODE_SCHEDULER_LOCKED=1
exec flock --no-fork --nonblock "$STATE/service.lock" node --import tsx "$ROOT/scheduler/serve.mjs"
