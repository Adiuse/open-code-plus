#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ID="${1:-}"

if [[ ! "$PROJECT_ID" =~ ^[a-z0-9][a-z0-9_-]{1,62}$ ]]; then
  printf 'Usage: %s <project-id>\n' "$0" >&2
  exit 2
fi

SECRET_FILE="$ROOT/.account.env"
PROJECT_FILE="$ROOT/projects/$PROJECT_ID.json"

if [[ ! -r "$SECRET_FILE" ]]; then
  printf 'Account secret file is missing: %s\nRun scripts/capture-account-secret.sh as this Linux user.\n' "$SECRET_FILE" >&2
  exit 1
fi
SECRET_MODE="$(stat -c '%a' "$SECRET_FILE")"
if [[ "$SECRET_MODE" != "600" && "$SECRET_MODE" != "400" ]]; then
  printf 'Account secret file permissions must be 600 or 400; current mode is %s.\n' "$SECRET_MODE" >&2
  exit 1
fi
if [[ ! -r "$PROJECT_FILE" ]]; then
  printf 'Project configuration not found: %s\n' "$PROJECT_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$SECRET_FILE"
set +a

export BRIDGE_PROJECT_ID="$PROJECT_ID"
cd "$ROOT"
exec "$ROOT/node_modules/.bin/tsx" "$ROOT/src/index.ts"
