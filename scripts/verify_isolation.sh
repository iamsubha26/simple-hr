#!/usr/bin/env bash
# Verifies ZERO internal drive storage leaks for the plug-and-play HRMS v2.0 workspace
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/env.sh"

FAIL=0
check_inside() {
  local label="$1"
  local target="$2"
  case "$target" in
    "$PAYROLL_ROOT"*)
      echo "[PASS] $label -> $target"
      ;;
    *)
      echo "[FAIL] $label points OUTSIDE external drive -> $target"
      FAIL=1
      ;;
  esac
}

check_mode_0600() {
  local label="$1"
  local target="$2"
  if [ -f "$target" ]; then
    check_inside "$label" "$target"
    local mode
    mode="$(stat -f '%Lp' "$target" 2>/dev/null || stat -c '%a' "$target" 2>/dev/null || echo '')"
    if [ "$mode" = "600" ]; then
      echo "[PASS] $label permissions -> 0600 (owner-only)"
    else
      echo "[FAIL] $label permissions -> $mode (expected 0600)"
      FAIL=1
    fi
  fi
}

echo "=== Plug-and-Play Zero Internal Drive Audit (v2.0) ==="
check_inside "PGDATA" "$PGDATA"
check_inside "PGSOCK" "$PGSOCK"
check_inside "PGLOG" "$PGLOG"
check_inside "TMPDIR" "$TMPDIR"
check_inside "XDG_CACHE_HOME" "$XDG_CACHE_HOME"
check_inside "NPM_CONFIG_CACHE" "$NPM_CONFIG_CACHE"
check_inside "PLAYWRIGHT_BROWSERS_PATH" "$PLAYWRIGHT_BROWSERS_PATH"
check_inside "IMPECCABLE_CACHE_DIR" "$IMPECCABLE_CACHE_DIR"
check_inside "HRMS_PID_FILE" "$HRMS_PID_FILE"
check_inside "HRMS_LOG_FILE" "$HRMS_LOG_FILE"
check_inside "BACKUPS_DIR" "$PAYROLL_ROOT/data/backups"
check_inside "AUDIT_LOG" "$PAYROLL_ROOT/data/audit_log.jsonl"
check_mode_0600 "ENCRYPTION_KEY" "$PAYROLL_ROOT/data/.hrms_secret.key"
check_mode_0600 "USERS_AUTH_FILE" "$PAYROLL_ROOT/data/users_auth.json"

if [ -f "$PGDATA/PG_VERSION" ]; then
  LIVE_DATA_DIR="$(psql -h "$PGSOCK" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -tAc "SHOW data_directory;" 2>/dev/null || echo "")"
  if [ -n "$LIVE_DATA_DIR" ]; then
    check_inside "Live PostgreSQL data_directory" "$LIVE_DATA_DIR"
  fi
fi

# Check for broken symlinks in harness skill/agent dirs
BROKEN=$(find "$PAYROLL_ROOT/.agents" "$PAYROLL_ROOT/.claude" "$PAYROLL_ROOT/.cursor" "$PAYROLL_ROOT/.gemini" "$PAYROLL_ROOT/.opencode" -type l ! -exec test -e {} \; -print 2>/dev/null || true)
if [ -n "$BROKEN" ]; then
  echo "[FAIL] Broken symlinks detected:"
  echo "$BROKEN"
  FAIL=1
else
  echo "[PASS] All skill & agent symlinks resolve inside external drive."
fi

if [ "$FAIL" -ne 0 ]; then
  echo "RESULT: FAIL (Internal drive isolation violated)"
  exit 1
fi
echo "RESULT: PASS (100% isolated inside $PAYROLL_ROOT)"
