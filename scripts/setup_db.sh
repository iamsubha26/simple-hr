#!/usr/bin/env bash
# Auto-initializes, configures, starts, and migrates PostgreSQL 16 inside PAYROLL_ROOT
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/env.sh"

if ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "ERROR: PostgreSQL 16 binaries not found. Expected in /opt/homebrew/opt/postgresql@16/bin or /opt/homebrew/bin."
  exit 1
fi

# 1. Initialize external PostgreSQL cluster on first run
if [ ! -f "$PGDATA/PG_VERSION" ]; then
  echo "[DB] Initializing isolated PostgreSQL 16 cluster at: $PGDATA"
  initdb -D "$PGDATA" -U "$PGUSER" --encoding=UTF8 --locale=C >/dev/null

  cat >> "$PGDATA/postgresql.conf" <<EOF

# --- Plug-and-Play External Drive Overrides (ZERO internal drive storage) ---
listen_addresses = '127.0.0.1'
port = ${PGPORT}
unix_socket_directories = '${PGSOCK}'
logging_collector = off
external_pid_file = '${PAYROLL_ROOT}/runtime/pids/postgres.pid'
EOF
  echo "[DB] Cluster initialized and isolated to external drive."
else
  # Update dynamic socket/pid paths in case drive mount path changed across Macs
  TMP_CONF="$PAYROLL_ROOT/runtime/tmp/postgresql.conf.tmp"
  grep -v -E "^(unix_socket_directories|external_pid_file|port|listen_addresses) =" "$PGDATA/postgresql.conf" > "$TMP_CONF"
  cat >> "$TMP_CONF" <<EOF
listen_addresses = '127.0.0.1'
port = ${PGPORT}
unix_socket_directories = '${PGSOCK}'
external_pid_file = '${PAYROLL_ROOT}/runtime/pids/postgres.pid'
EOF
  mv "$TMP_CONF" "$PGDATA/postgresql.conf"
fi

# 2. Start PostgreSQL if not already running
if pg_ctl -D "$PGDATA" status >/dev/null 2>&1; then
  echo "[DB] PostgreSQL 16 is already running on port $PGPORT (socket: $PGSOCK)."
else
  echo "[DB] Starting PostgreSQL 16 on 127.0.0.1:$PGPORT..."
  pg_ctl -D "$PGDATA" -l "$PGLOG" -w start >/dev/null
  echo "[DB] PostgreSQL 16 started."
fi

# 3. Ensure database exists
if ! psql -h "$PGSOCK" -p "$PGPORT" -U "$PGUSER" -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${PGDATABASE}'" | grep -q 1; then
  echo "[DB] Creating database '${PGDATABASE}'..."
  psql -h "$PGSOCK" -p "$PGPORT" -U "$PGUSER" -d postgres -c "CREATE DATABASE ${PGDATABASE};" >/dev/null
fi

# 4. Apply schema idempotently
echo "[DB] Applying schema migrations from database/schema.sql..."
psql -h "$PGSOCK" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -v ON_ERROR_STOP=1 -f "$PAYROLL_ROOT/database/schema.sql" >/dev/null
echo "[DB] Schema ready. Database '${PGDATABASE}' is live inside external drive."
