#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
NODE="$(command -v node)"
[[ "$ROOT" != *$'\n'* && "$ROOT" != *'"'* && "$ROOT" != *'%'* ]] || { echo 'Unsupported installation path' >&2; exit 1; }
[[ -r "$ROOT/account.json" && -r "$ROOT/.account.env" && -x "$ROOT/node_modules/.bin/tsx" ]] || { echo 'Configure account, capture account secret, and npm ci first.' >&2; exit 1; }
"$NODE" -e 'require("node:sqlite")' >/dev/null
mkdir -p "$HOME/.config/systemd/user"
UNIT="$HOME/.config/systemd/user/opencode-session-scheduler.service"
umask 077
cat > "$UNIT" <<UNITFILE
[Unit]
Description=OpenCode Session Scheduler (account-local)
After=network.target
[Service]
Type=simple
UMask=0077
Environment="PATH=$(dirname "$NODE"):/usr/local/bin:/usr/bin:/bin"
WorkingDirectory="$ROOT"
ExecStart=/bin/bash "$ROOT/scripts/run-scheduler.sh"
Restart=on-failure
RestartSec=10
[Install]
WantedBy=default.target
UNITFILE
systemctl --user daemon-reload
systemctl --user enable --now opencode-session-scheduler.service
systemctl --user status opencode-session-scheduler.service --no-pager
