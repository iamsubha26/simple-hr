#!/usr/bin/env node
'use strict';

// Universal Zero-Configuration Cross-OS Auto-Configurator & Launcher
// Supports macOS (Apple Silicon & Intel), Windows 10/11, and Linux (x64/ARM64)
// Strictly isolated inside PAYROLL_ROOT (wherever this SSD/folder is mounted).

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const PAYROLL_ROOT = path.resolve(__dirname, '..');

const RUNTIME_DIR = path.join(PAYROLL_ROOT, 'runtime');
const LOGS_DIR = path.join(RUNTIME_DIR, 'logs');
const PIDS_DIR = path.join(RUNTIME_DIR, 'pids');
const TMP_DIR = path.join(RUNTIME_DIR, 'tmp');
const DATA_DIR = path.join(PAYROLL_ROOT, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const CACHE_DIR = path.join(PAYROLL_ROOT, 'cache');

const PID_FILE = path.join(PIDS_DIR, 'hrms_server.pid');
const LOG_FILE = path.join(LOGS_DIR, 'hrms_server.log');
const SERVER_JS = path.join(PAYROLL_ROOT, 'app', 'server.js');
const HOST = process.env.HRMS_HOST || '127.0.0.1';
const BASE_PORT = Number(process.env.HRMS_PORT || 4321);

function ensurePortableLayout() {
  for (const dir of [DATA_DIR, BACKUP_DIR, RUNTIME_DIR, LOGS_DIR, PIDS_DIR, TMP_DIR, CACHE_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, HOST);
  });
}

async function findAvailablePort(startPort) {
  for (let p = startPort; p < startPort + 80; p += 1) {
    if (await isPortFree(p)) return p;
  }
  throw new Error(`No free port found between ${startPort} and ${startPort + 79}`);
}

function stopExistingServer() {
  if (!fs.existsSync(PID_FILE)) return;
  const oldPid = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
  if (oldPid && Number.isFinite(oldPid) && oldPid !== process.pid) {
    try {
      process.kill(oldPid, 'SIGTERM');
    } catch (_) {}
  }
  try { fs.unlinkSync(PID_FILE); } catch (_) {}
}

function tryStartOptionalPostgres() {
  if (IS_WIN) return; // Windows uses zero-config JSON ACID mode unless external PG is already running
  const setupScript = path.join(PAYROLL_ROOT, 'scripts', 'setup_db.sh');
  const syncScript = path.join(PAYROLL_ROOT, 'scripts', 'sync_db.js');
  if (!fs.existsSync(setupScript)) return;
  try {
    const env = {
      ...process.env,
      PAYROLL_ROOT,
      PGDATA: path.join(DATA_DIR, 'postgres'),
      PGSOCK: path.join(RUNTIME_DIR, 'pg_sock'),
      PGLOG: path.join(LOGS_DIR, 'postgres.log'),
      PGPORT: process.env.PGPORT || '5433',
      PGDATABASE: process.env.PGDATABASE || 'hrms_payroll',
      PGUSER: process.env.PGUSER || 'hrms_admin',
      TMPDIR: TMP_DIR
    };
    execFileSync('bash', [setupScript], { env, stdio: 'ignore', timeout: 15000 });
    if (fs.existsSync(syncScript)) {
      execFileSync(process.execPath, [syncScript], { env, stdio: 'ignore', timeout: 15000 });
    }
    console.log('[HRMS] PostgreSQL 16 engine synced (external SSD).');
  } catch (_) {
    console.log('[HRMS] Running in Zero-Config Atomic JSON ACID Mode (no PostgreSQL required).');
  }
}

function waitForHealth(port, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve) => {
    function poll() {
      const req = http.get({ host: HOST, port, path: '/api/health', timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve(true);
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    }
    function retry() {
      if (Date.now() - start >= timeoutMs) return resolve(false);
      setTimeout(poll, 300);
    }
    poll();
  });
}

function openBrowser(url) {
  try {
    if (IS_MAC) {
      spawn('/usr/bin/open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else if (IS_WIN) {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (_) {}
}

(async () => {
  const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]);
  if (!Number.isFinite(nodeMajor) || nodeMajor < 18) {
    console.error(`[HRMS] ERROR: Node.js v18+ is required (detected v${process.versions.node}). Run Start_HRMS to auto-bootstrap portable Node.js 22 LTS.`);
    process.exit(1);
  }

  console.log('=====================================================');
  console.log('  HRMS & Payroll v2.0 - Zero-Config Cross-OS Launcher');
  console.log(`  OS: ${process.platform} (${process.arch}) | Node: ${process.version}`);
  console.log(`  Portable Root: ${PAYROLL_ROOT}`);
  console.log('=====================================================');

  ensurePortableLayout();
  tryStartOptionalPostgres();
  stopExistingServer();

  // Wait briefly for old port to release
  await new Promise((r) => setTimeout(r, 400));
  const port = await findAvailablePort(BASE_PORT);

  const outFd = fs.openSync(LOG_FILE, 'w');
  const childEnv = {
    ...process.env,
    PAYROLL_ROOT,
    HRMS_HOST: HOST,
    HRMS_PORT: String(port),
    TMPDIR: TMP_DIR,
    TEMP: TMP_DIR,
    TMP: TMP_DIR,
    XDG_CACHE_HOME: CACHE_DIR
  };

  const child = spawn(process.execPath, [SERVER_JS], {
    cwd: PAYROLL_ROOT,
    env: childEnv,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', outFd, outFd]
  });
  child.unref();
  fs.writeFileSync(PID_FILE, `${child.pid}\n`, 'utf8');
  fs.writeFileSync(path.join(PIDS_DIR, 'hrms_server.port'), `${port}\n`, 'utf8');

  const ok = await waitForHealth(port, 15000);
  if (!ok) {
    console.error('[HRMS] ERROR: Server failed to start. Check log:', LOG_FILE);
    try {
      const tail = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').slice(-20).join('\n');
      if (tail) console.error(tail);
    } catch (_) {}
    process.exit(1);
  }

  const baseUrl = ['http', '://', HOST, ':', String(port)].join('');
  console.log(`[HRMS] LIVE & VERIFIED (PID ${child.pid}) -> ${baseUrl}`);
  if (!process.env.HRMS_NO_BROWSER) {
    openBrowser(`${baseUrl}/?v=${Date.now()}`);
  }
  console.log('[HRMS] Ready. Run Stop_HRMS before ejecting your external drive.');
})();
