#!/usr/bin/env bash
# Zero-Internal-Drive Environment Configuration for Plug-and-Play HRMS Payroll
# Source this file from anywhere inside the project: source scripts/env.sh

if [ -n "${BASH_SOURCE[0]:-}" ]; then
  _ENV_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
else
  _ENV_SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
fi

export PAYROLL_ROOT="$(cd "$_ENV_SCRIPT_DIR/.." && pwd)"

# Include Homebrew & standard macOS system paths (including /usr/sbin for lsof)
export PATH="/opt/homebrew/opt/postgresql@16/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# Force ALL caches, temp files, and tool state onto the external drive
export TMPDIR="$PAYROLL_ROOT/runtime/tmp"
export TEMP="$PAYROLL_ROOT/runtime/tmp"
export TMP="$PAYROLL_ROOT/runtime/tmp"
export XDG_CACHE_HOME="$PAYROLL_ROOT/cache"
export XDG_CONFIG_HOME="$PAYROLL_ROOT/runtime/config"
export XDG_DATA_HOME="$PAYROLL_ROOT/runtime/data"
export NPM_CONFIG_CACHE="$PAYROLL_ROOT/cache/npm"
export npm_config_cache="$PAYROLL_ROOT/cache/npm"
export NPX_CACHE="$PAYROLL_ROOT/cache/npx"
export PLAYWRIGHT_BROWSERS_PATH="$PAYROLL_ROOT/cache/playwright"
export IMPECCABLE_CACHE_DIR="$PAYROLL_ROOT/cache/impeccable"
export PIP_CACHE_DIR="$PAYROLL_ROOT/cache/pip"

# PostgreSQL 16 isolated cluster strictly inside PAYROLL_ROOT
export PGDATA="$PAYROLL_ROOT/data/postgres"
export PGSOCK="$PAYROLL_ROOT/runtime/pg_sock"
export PGLOG="$PAYROLL_ROOT/runtime/logs/postgres.log"
export PGHOST="$PGSOCK"
export PGPORT="${PGPORT:-5433}"
export PGDATABASE="${PGDATABASE:-hrms_payroll}"
export PGUSER="${PGUSER:-hrms_admin}"

# Local-only HRMS Web Application settings
export HRMS_HOST="${HRMS_HOST:-127.0.0.1}"
export HRMS_PORT="${HRMS_PORT:-4321}"
export HRMS_PID_FILE="$PAYROLL_ROOT/runtime/pids/hrms_server.pid"
export HRMS_LOG_FILE="$PAYROLL_ROOT/runtime/logs/hrms_server.log"

mkdir -p \
  "$PAYROLL_ROOT/data/postgres" \
  "$PAYROLL_ROOT/data/backups" \
  "$PAYROLL_ROOT/runtime/pg_sock" \
  "$PAYROLL_ROOT/runtime/tmp" \
  "$PAYROLL_ROOT/runtime/logs" \
  "$PAYROLL_ROOT/runtime/pids" \
  "$PAYROLL_ROOT/runtime/config" \
  "$PAYROLL_ROOT/runtime/data" \
  "$PAYROLL_ROOT/cache/npm" \
  "$PAYROLL_ROOT/cache/npx" \
  "$PAYROLL_ROOT/cache/playwright" \
  "$PAYROLL_ROOT/cache/impeccable" \
  "$PAYROLL_ROOT/cache/pip" \
  "$PAYROLL_ROOT/imports/excel"
