#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_DIR="$HOME/.local/bin"
TARGET="$TARGET_DIR/opencode-orchestrator"
SOURCE="$ROOT/bin/opencode-orchestrator.mjs"

mkdir -p "$TARGET_DIR"
chmod 700 "$SOURCE"

if [[ -L "$TARGET" ]]; then
  CURRENT="$(readlink -f "$TARGET" || true)"
  if [[ "$CURRENT" == "$SOURCE" ]]; then
    printf 'Already installed: %s\n' "$TARGET"
    exit 0
  fi
  printf 'Refusing to replace an existing symlink: %s -> %s\n' "$TARGET" "$CURRENT" >&2
  exit 1
fi
if [[ -e "$TARGET" ]]; then
  printf 'Refusing to overwrite existing file: %s\n' "$TARGET" >&2
  exit 1
fi

ln -s "$SOURCE" "$TARGET"
printf 'Installed: %s -> %s\n' "$TARGET" "$SOURCE"
printf 'Verify with: opencode-orchestrator --help\n'
