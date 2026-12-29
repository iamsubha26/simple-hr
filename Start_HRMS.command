#!/usr/bin/env bash
# ONE-CLICK ZERO-CONFIG LAUNCHER FOR macOS (Apple Silicon & Intel)
# Double-click this file from Finder on any Mac with this external SSD plugged in.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
MIN_MAJOR=18
NODE_LTS_VER="22.14.0"
RAW_ARCH="$(uname -m)"
ARCH_TAG="x64"
[ "$RAW_ARCH" = "arm64" ] && ARCH_TAG="arm64"
PORTABLE_DIR="$ROOT_DIR/vendor/node/darwin-$ARCH_TAG"

check_node() {
  local cand="$1"
  [ -x "$cand" ] || return 1
  local ver major
  ver="$("$cand" -v 2>/dev/null || true)"
  major="${ver#v}"
  major="${major%%.*}"
  if [[ "$major" =~ ^[0-9]+$ ]] && [ "$major" -ge "$MIN_MAJOR" ]; then
    NODE_BIN="$cand"
    return 0
  fi
  return 1
}

NODE_BIN=""
for c in \
  "$PORTABLE_DIR/bin/node" \
  "$ROOT_DIR/vendor/node/bin/node" \
  "/opt/homebrew/bin/node" \
  "/usr/local/bin/node" \
  "$(command -v node 2>/dev/null || true)"; do
  if [ -n "$c" ] && check_node "$c"; then
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "[HRMS] No Node.js v${MIN_MAJOR}+ found. Auto-downloading portable Node.js v${NODE_LTS_VER} (darwin-${ARCH_TAG})..."
  mkdir -p "$ROOT_DIR/runtime/tmp" "$ROOT_DIR/vendor/node"
  TAR_URL="https://nodejs.org/dist/v${NODE_LTS_VER}/node-v${NODE_LTS_VER}-darwin-${ARCH_TAG}.tar.gz"
  TAR_FILE="$ROOT_DIR/runtime/tmp/node-darwin-${ARCH_TAG}.tar.gz"
  if curl -fsSL "$TAR_URL" -o "$TAR_FILE" && tar -xzf "$TAR_FILE" -C "$ROOT_DIR/runtime/tmp"; then
    rm -rf "$PORTABLE_DIR"
    mv "$ROOT_DIR/runtime/tmp/node-v${NODE_LTS_VER}-darwin-${ARCH_TAG}" "$PORTABLE_DIR"
    rm -f "$TAR_FILE"
    check_node "$PORTABLE_DIR/bin/node" || true
  fi
fi

if [ -z "$NODE_BIN" ]; then
  echo "[HRMS] ERROR: Node.js v${MIN_MAJOR}+ not found. Install Node.js LTS or connect online once to auto-bootstrap."
  read -r -p "Press Enter to close..."
  exit 1
fi

export PATH="$(dirname "$NODE_BIN"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
exec "$NODE_BIN" "$ROOT_DIR/scripts/auto_launch.js"
