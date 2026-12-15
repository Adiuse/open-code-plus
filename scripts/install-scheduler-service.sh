#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
[[ "${1:-}" == "" || "${1:-}" == --replace ]] || { echo "Usage: $0 [--replace]" >&2; exit 2; }
NODE="$(command -v node)"
CLI="$(command -v opencode)"
for path in "$ROOT" "$NODE" "$CLI"; do
  [[ "$path" != *$'\n'* && "$path" != *'"'* && "$path" != *'%'* && "$path" != *\\* && "$path" != *':'* ]] || { echo 'Unsupported installation path' >&2; exit 1; }
done
[[ -r "$ROOT/account.json" && -r "$ROOT/.account.env" && -x "$ROOT/node_modules/.bin/tsx" ]] || { echo 'Configure account, capture account secret, and npm ci first.' >&2; exit 1; }
"$NODE" -e 'require("node:sqlite")' >/dev/null
mkdir -p "$HOME/.config/systemd/user"
UNIT="$HOME/.config/systemd/user/opencode-session-scheduler.service"
umask 077
[[ ! -L "$UNIT" && ( ! -e "$UNIT" || -O "$UNIT" ) ]] || { echo 'Unsafe existing service file' >&2; exit 1; }
TMP="$(mktemp "$HOME/.config/systemd/user/.scheduler.XXXXXX")"
trap 'rm -f -- "$TMP"' EXIT
cat > "$TMP" <<UNITFILE
[Unit]
Description=OpenCode Session Scheduler (account-local)
After=network.target
[Service]
Type=simple
UMask=0077
Environment="PATH=$(dirname "$NODE"):$(dirname "$CLI"):/usr/local/bin:/usr/bin:/bin"
WorkingDirectory="$ROOT"
ExecStart=/bin/bash "$ROOT/scripts/run-scheduler.sh"
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
UNITFILE
if [[ -f "$UNIT" ]] && ! cmp -s "$TMP" "$UNIT"; then
  [[ "${1:-}" == --replace ]] || { echo 'Existing service differs. Review it and use --replace explicitly.' >&2; exit 1; }
  cp -p -- "$UNIT" "$UNIT.backup.$(date +%s)"
fi
mv -f -- "$TMP" "$UNIT"
systemctl --user daemon-reload
systemctl --user enable opencode-session-scheduler.service
systemctl --user restart opencode-session-scheduler.service
systemctl --user status opencode-session-scheduler.service --no-pager
