#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
CLI="$(command -v opencode || true)"
if [[ -z "$CLI" && -x /usr/local/bin/opencode ]]; then CLI="/usr/local/bin/opencode"; fi
if [[ -z "$CLI" || ! -x "$CLI" ]]; then
  printf 'OpenCode CLI not found for the current Linux user.\n' >&2
  exit 1
fi

ACCOUNT_FILE="$ROOT/account.json"
if [[ ! -r "$ACCOUNT_FILE" ]]; then
  printf 'Missing account configuration: %s\n' "$ACCOUNT_FILE" >&2
  exit 1
fi

EXPECTED_URL="$(node -e 'const a=require(process.argv[1]); process.stdout.write(a.baseUrl)' "$ACCOUNT_FILE")"
HOSTNAME="$("$CLI" service get hostname)"
PORT="$("$CLI" service get port)"
ACTUAL_URL="http://${HOSTNAME}:${PORT}"

if [[ "$EXPECTED_URL" != "$ACTUAL_URL" ]]; then
  printf 'Account URL mismatch. account.json=%s, current user service=%s\n' "$EXPECTED_URL" "$ACTUAL_URL" >&2
  printf 'Refusing to capture a credential from a different OpenCode account.\n' >&2
  exit 1
fi

PASSWORD="$("$CLI" service get password)"
if [[ ${#PASSWORD} -lt 16 ]]; then
  printf 'The OpenCode service password for this account is empty or unexpectedly short.\n' >&2
  exit 1
fi

umask 077
TMP_FILE="$(mktemp "$ROOT/.account.env.tmp.XXXXXX")"
trap 'rm -f "$TMP_FILE"' EXIT
printf 'OPENCODE_PASSWORD=%q\n' "$PASSWORD" > "$TMP_FILE"
chmod 600 "$TMP_FILE"
mv -f "$TMP_FILE" "$ROOT/.account.env"
chmod 700 "$ROOT"

unset PASSWORD
printf 'Current account credential captured into %s (permissions: 600).\n' "$ROOT/.account.env"
printf 'No password was printed. No OpenCode service was restarted or modified.\n'
