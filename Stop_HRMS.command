#!/usr/bin/env bash
# ONE-CLICK SAFE STOPPER FOR macOS (Run before ejecting external SSD)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
RAW_ARCH="$(uname -m)"
ARCH_TAG="x64"
[ "$RAW_ARCH" = "arm64" ] && ARCH_TAG="arm64"

NODE_BIN=""
for c in \
  "$ROOT_DIR/vendor/node/darwin-$ARCH_TAG/bin/node" \
  "$ROOT_DIR/vendor/node/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$(command -v node 2>/dev/null || true)"; do
  if [ -n "$c" ] && [ -x "$c" ]; then
    ver="$("$c" -v 2>/dev/null || true)"
    major="${ver#v}"; major="${major%%.*}"
    if [[ "$major" =~ ^[0-9]+$ ]] && [ "$major" -ge 18 ]; then
      NODE_BIN="$c"
      break
    fi
  fi
done

if [ -n "$NODE_BIN" ]; then
  exec "$NODE_BIN" "$ROOT_DIR/scripts/auto_stop.js"
fi

PID_FILE="$ROOT_DIR/runtime/pids/hrms_server.pid"
if [ -f "$PID_FILE" ]; then
  kill "$(cat "$PID_FILE")" 2>/dev/null || true
  rm -f "$PID_FILE"
fi
echo "[HRMS] Stopped. Safe to eject your external drive."
