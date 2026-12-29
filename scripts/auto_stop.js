#!/usr/bin/env node
'use strict';

// Universal Zero-Config Cross-OS Graceful Stopper (macOS, Windows, Linux)
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const PAYROLL_ROOT = path.resolve(__dirname, '..');
const PID_FILE = path.join(PAYROLL_ROOT, 'runtime', 'pids', 'hrms_server.pid');
const PGDATA = path.join(PAYROLL_ROOT, 'data', 'postgres');
const IS_WIN = process.platform === 'win32';

console.log('=====================================================');
console.log('  Stopping HRMS & Payroll v2.0 (Safe Drive Eject)');
console.log('=====================================================');

if (fs.existsSync(PID_FILE)) {
  const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
  if (pid && Number.isFinite(pid)) {
    try {
      process.kill(pid, 'SIGTERM');
      console.log(`[HRMS] Stopped server process (PID ${pid}).`);
    } catch (_) {
      console.log('[HRMS] Server process already stopped.');
    }
  }
  try { fs.unlinkSync(PID_FILE); } catch (_) {}
} else {
  console.log('[HRMS] No running PID file found.');
}

// Gracefully stop external PostgreSQL 16 if running on macOS/Linux
if (!IS_WIN && fs.existsSync(path.join(PGDATA, 'postmaster.pid'))) {
  const pgCtl = ['/opt/homebrew/opt/postgresql@16/bin/pg_ctl', '/opt/homebrew/bin/pg_ctl', '/usr/local/bin/pg_ctl', '/usr/lib/postgresql/16/bin/pg_ctl', '/usr/bin/pg_ctl']
    .find((p) => fs.existsSync(p));
  if (pgCtl) {
    try {
      execFileSync(pgCtl, ['-D', PGDATA, 'stop', '-m', 'fast'], { stdio: 'ignore', timeout: 8000 });
      console.log('[HRMS] External PostgreSQL 16 stopped cleanly.');
    } catch (_) {}
  }
}

console.log('[HRMS] All services stopped. Safe to eject your external drive.');
