'use strict';

// PostgreSQL 16 ACID Persistence Layer + Atomic Zero-Config JSON Fallback,
// Cross-OS Portable (macOS / Windows / Linux), In-Memory Cache with mtime Invalidation,
// Immutable Audit Log, Payroll Run State Machine (DRAFT -> REVIEWED -> APPROVED -> LOCKED -> PAID),
// and Point-in-Time Backups (pg_dump + JSON snapshots strictly inside PAYROLL_ROOT).

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { encryptEmployeePII, decryptEmployeePII, maskEmployeePII } = require('./security');

const IS_WIN = process.platform === 'win32';
const PAYROLL_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(PAYROLL_ROOT, 'data');
const STORE_PATH = path.join(DATA_DIR, 'hrms_store.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const AUDIT_LOG_PATH = path.join(DATA_DIR, 'audit_log.jsonl');

const PGSOCK = process.env.PGSOCK || path.join(PAYROLL_ROOT, 'runtime', 'pg_sock');
const PGHOST = IS_WIN ? (process.env.PGHOST || '127.0.0.1') : PGSOCK;
const PGPORT = process.env.PGPORT || '5433';
const PGDATABASE = process.env.PGDATABASE || 'hrms_payroll';
const PGUSER = process.env.PGUSER || 'hrms_admin';

function findBinary(name, extraCandidates = []) {
  const exe = IS_WIN ? `${name}.exe` : name;
  const candidates = [
    ...extraCandidates,
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, exe))
  ];
  return candidates.find((p) => {
    try { return fs.existsSync(p) && fs.statSync(p).isFile(); } catch (_) { return false; }
  }) || null;
}

const PSQL_BIN = findBinary('psql', IS_WIN
  ? [
      'C:\\Program Files\\PostgreSQL\\16\\bin\\psql.exe',
      'C:\\Program Files\\PostgreSQL\\17\\bin\\psql.exe',
      path.join(PAYROLL_ROOT, 'vendor', 'postgres', 'bin', 'psql.exe')
    ]
  : [
      path.join(PAYROLL_ROOT, 'vendor', 'postgres', 'bin', 'psql'),
      '/opt/homebrew/opt/postgresql@16/bin/psql',
      '/opt/homebrew/bin/psql',
      '/usr/local/bin/psql',
      '/usr/lib/postgresql/16/bin/psql',
      '/usr/bin/psql'
    ]);

const PGDUMP_BIN = findBinary('pg_dump', IS_WIN
  ? [
      'C:\\Program Files\\PostgreSQL\\16\\bin\\pg_dump.exe',
      'C:\\Program Files\\PostgreSQL\\17\\bin\\pg_dump.exe',
      path.join(PAYROLL_ROOT, 'vendor', 'postgres', 'bin', 'pg_dump.exe')
    ]
  : [
      path.join(PAYROLL_ROOT, 'vendor', 'postgres', 'bin', 'pg_dump'),
      '/opt/homebrew/opt/postgresql@16/bin/pg_dump',
      '/opt/homebrew/bin/pg_dump',
      '/usr/local/bin/pg_dump',
      '/usr/lib/postgresql/16/bin/pg_dump',
      '/usr/bin/pg_dump'
    ]);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

// Zero-config bootstrap: if hrms_store.json does not exist on a brand-new machine, seed clean empty store
// First-time users will be guided to create their Company & Branches immediately upon launch.
if (!fs.existsSync(STORE_PATH)) {
  const initialStore = {
    meta: {
      company_name: 'Simple HR',
      version: '3.7.0',
      currency: 'INR',
      setup_completed: false,
      active_company_id: null,
      created_at: new Date().toISOString()
    },
    companies: [],
    company_workspaces: {},
    policies: { pf_basic_ratio: 0.5, shift_start: '10:00', grace_minutes: 15, branches: [] },
    employees: [],
    payroll_months: {},
    increments: [],
    leaves: [],
    arrears_loans: [],
    fnf_settlements: [],
    tax_declarations: {},
    biometric_imports: [],
    biometric_devices: [],
    biometric_pending_devices: [],
    biometric_live_punches: [],
    qa_qc_gates: []
  };
  fs.writeFileSync(STORE_PATH, JSON.stringify(initialStore, null, 2), 'utf8');
}

const PAYROLL_STATES = ['draft', 'reviewed', 'approved', 'locked', 'paid'];
const VALID_TRANSITIONS = {
  draft: ['reviewed'],
  reviewed: ['approved', 'draft'],
  approved: ['locked', 'reviewed'],
  locked: ['paid'],
  paid: []
};

// In-memory read cache (invalidated on mtime change or saveStoreACID) + PG health cache (5s TTL)
let _storeCache = null;
let _storeCacheMtime = 0;
let _pgStatusCache = null;
let _pgStatusCheckedAt = 0;

function sqlStr(v) {
  return v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
}

function checkPostgres(force = false) {
  const now = Date.now();
  if (!force && _pgStatusCache && (now - _pgStatusCheckedAt) < 5000) {
    return _pgStatusCache;
  }
  if (!PSQL_BIN || (!IS_WIN && !fs.existsSync(PGSOCK))) {
    _pgStatusCache = { connected: false, data_directory: path.join(DATA_DIR, 'postgres'), engine: 'json_acid_fallback' };
    _pgStatusCheckedAt = now;
    return _pgStatusCache;
  }
  try {
    const dir = execFileSync(
      PSQL_BIN,
      ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-t', '-A', '-c', "SELECT current_setting('data_directory');"],
      { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    _pgStatusCache = {
      connected: Boolean(dir),
      data_directory: dir || path.join(DATA_DIR, 'postgres'),
      engine: dir ? 'postgresql_16' : 'json_acid_fallback'
    };
  } catch (_) {
    _pgStatusCache = { connected: false, data_directory: path.join(DATA_DIR, 'postgres'), engine: 'json_acid_fallback' };
  }
  _pgStatusCheckedAt = now;
  return _pgStatusCache;
}

function runPgSql(sql) {
  const pg = checkPostgres();
  if (!pg.connected) return { ok: false, skipped: true };
  const tmpSql = path.join(PAYROLL_ROOT, 'runtime', 'tmp', `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.sql`);
  fs.mkdirSync(path.dirname(tmpSql), { recursive: true });
  fs.writeFileSync(tmpSql, sql, 'utf8');
  try {
    const out = execFileSync(
      PSQL_BIN,
      ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-t', '-A', '-f', tmpSql],
      { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    return { ok: true, stdout: out.trim() };
  } catch (err) {
    return { ok: false, error: err.stderr ? err.stderr.toString() : err.message };
  } finally {
    try { fs.unlinkSync(tmpSql); } catch (unlinkErr) { if (unlinkErr.code !== 'ENOENT') console.warn('[DB] Failed to clean temp SQL file:', unlinkErr.message); }
  }
}

function atomicWriteFile(targetPath, content) {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    // Windows fallback when antivirus/indexer briefly locks destination file
    if (IS_WIN && (err.code === 'EPERM' || err.code === 'EBUSY')) {
      fs.copyFileSync(tmpPath, targetPath);
      try { fs.unlinkSync(tmpPath); } catch (unlinkErr) { if (unlinkErr.code !== 'ENOENT') console.warn('[DB] Failed to clean Windows temp mirror:', unlinkErr.message); }
    } else {
      try { fs.unlinkSync(tmpPath); } catch (unlinkErr) { if (unlinkErr.code !== 'ENOENT') console.warn('[DB] Failed to clean failed temp mirror:', unlinkErr.message); }
      throw err;
    }
  }
}

// ---------- Corrupted Store Auto-Recovery & Quarantine ----------
function recoverFromLatestBackup(storePath = STORE_PATH, backupDir = BACKUP_DIR) {
  try {
    if (fs.existsSync(storePath)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const quarantinePath = path.join(backupDir, `hrms_store.corrupt.${stamp}.json`);
      fs.copyFileSync(storePath, quarantinePath);
      console.warn(`[DB RECOVERY] Quarantined unreadable store to ${path.basename(quarantinePath)}`);
    }
  } catch (qErr) {
    console.warn('[DB RECOVERY] Quarantine warning:', qErr.message);
  }
  if (!fs.existsSync(backupDir)) return null;
  const candidates = fs.readdirSync(backupDir)
    .filter((f) => (f.startsWith('autosave_') || f.startsWith('snapshot_')) && f.endsWith('.json'))
    .sort()
    .reverse();
  for (const file of candidates) {
    const full = path.join(backupDir, file);
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        const recovered = ensureStoreDefaults(parsed);
        recovered.meta.recovered_from_backup = file;
        recovered.meta.recovered_at = new Date().toISOString();
        atomicWriteFile(storePath, JSON.stringify(recovered, null, 2));
        console.warn(`[DB RECOVERY] Automatically recovered store from ${file}`);
        return recovered;
      }
    } catch (bErr) {
      console.warn(`[DB RECOVERY] Skipped unreadable backup ${file}:`, bErr.message);
    }
  }
  return null;
}

// ---------- Store Read / Write (ACID PG16 + Atomic Mirror + Cache) ----------
function readRawStore() {
  try {
    const st = fs.statSync(STORE_PATH);
    if (_storeCache && _storeCacheMtime === st.mtimeMs) {
      return JSON.parse(JSON.stringify(_storeCache));
    }
    const raw = ensureStoreDefaults(JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')));
    _storeCache = raw;
    _storeCacheMtime = st.mtimeMs;
    return JSON.parse(JSON.stringify(raw));
  } catch (readErr) {
    const pg = checkPostgres(true);
    if (pg.connected) {
      const res = runPgSql("SELECT payload_json::text FROM hrms_state_snapshots WHERE state_key = 'primary' LIMIT 1;");
      if (res.ok && res.stdout && res.stdout.startsWith('{')) {
        const parsed = ensureStoreDefaults(JSON.parse(res.stdout));
        _storeCache = parsed;
        return JSON.parse(JSON.stringify(parsed));
      }
    }
    if (fs.existsSync(STORE_PATH)) {
      console.warn('[DB] Primary store read failed; attempting automatic backup recovery:', readErr.message);
      const recovered = recoverFromLatestBackup(STORE_PATH, BACKUP_DIR);
      if (recovered) {
        _storeCache = recovered;
        return JSON.parse(JSON.stringify(recovered));
      }
    }
    return ensureStoreDefaults({});
  }
}

// ---------- Explicit Schema Versioning & Idempotent Migrations ----------
const CURRENT_SCHEMA_VERSION = 3;

const SCHEMA_MIGRATIONS = [
  {
    version: 1,
    name: 'core_collections_and_defaults',
    up(store) {
      store.meta = store.meta || {};
      store.companies = Array.isArray(store.companies) ? store.companies : [];
      store.company_workspaces = (store.company_workspaces && typeof store.company_workspaces === 'object') ? store.company_workspaces : {};
      store.policies = store.policies || {};
      store.employees = Array.isArray(store.employees) ? store.employees : [];
      store.payroll_months = store.payroll_months || {};
      store.increments = Array.isArray(store.increments) ? store.increments : [];
      store.leaves = Array.isArray(store.leaves) ? store.leaves : [];
      store.arrears_loans = Array.isArray(store.arrears_loans) ? store.arrears_loans : [];
      store.fnf_settlements = Array.isArray(store.fnf_settlements) ? store.fnf_settlements : [];
      store.tax_declarations = store.tax_declarations || {};
      store.biometric_imports = Array.isArray(store.biometric_imports) ? store.biometric_imports : [];
      store.biometric_devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
      store.biometric_pending_devices = Array.isArray(store.biometric_pending_devices) ? store.biometric_pending_devices : [];
      store.biometric_live_punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
      store.qa_qc_gates = Array.isArray(store.qa_qc_gates) ? store.qa_qc_gates : [];
    }
  },
  {
    version: 2,
    name: 'normalize_payroll_month_states',
    up(store) {
      for (const [ym, m] of Object.entries(store.payroll_months || {})) {
        if (!PAYROLL_STATES.includes(m.status)) {
          m.status = m.status === 'verified' ? 'approved' : 'draft';
        }
        m.month = m.month || ym;
      }
    }
  },
  {
    version: 3,
    name: 'unified_math_and_schema_audit',
    up(store) {
      store.meta = store.meta || {};
      store.meta.math_engine = 'SimpleHRMath-v1';
      store.policies = store.policies || {};
      if (!store.policies.statutory_defaults) {
        store.policies.statutory_defaults = { epf_rate: 0.12, epf_cap: 15000, esic_ee_rate: 0.0075, esic_er_rate: 0.0325, esic_cap: 21000 };
      }
    }
  }
];

function migrateStoreSchema(store) {
  if (!store || typeof store !== 'object') store = {};
  store.meta = store.meta || {};
  const currentVer = Number(store.meta.schema_version || 0);
  if (!Array.isArray(store.meta.migration_history)) {
    store.meta.migration_history = [];
  }
  if (currentVer < CURRENT_SCHEMA_VERSION) {
    for (const mig of SCHEMA_MIGRATIONS) {
      if (mig.version > currentVer) {
        mig.up(store);
        store.meta.schema_version = mig.version;
        store.meta.migration_history.push({
          version: mig.version,
          name: mig.name,
          applied_at: new Date().toISOString()
        });
      }
    }
  }
  return store;
}

function ensureStoreDefaults(store) {
  store = migrateStoreSchema(store);
  store.meta = store.meta || {};
  store.companies = Array.isArray(store.companies) ? store.companies : [];
  store.company_workspaces = (store.company_workspaces && typeof store.company_workspaces === 'object') ? store.company_workspaces : {};
  store.policies = store.policies || {};
  store.employees = Array.isArray(store.employees) ? store.employees : [];
  store.payroll_months = store.payroll_months || {};
  store.increments = Array.isArray(store.increments) ? store.increments : [];
  store.leaves = Array.isArray(store.leaves) ? store.leaves : [];
  store.arrears_loans = Array.isArray(store.arrears_loans) ? store.arrears_loans : [];
  store.fnf_settlements = Array.isArray(store.fnf_settlements) ? store.fnf_settlements : [];
  store.tax_declarations = store.tax_declarations || {};
  store.biometric_imports = Array.isArray(store.biometric_imports) ? store.biometric_imports : [];
  store.biometric_devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  store.biometric_pending_devices = Array.isArray(store.biometric_pending_devices) ? store.biometric_pending_devices : [];
  store.biometric_live_punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  store.branch_holidays = store.branch_holidays || {
    Tamluk: ['2026-01-26', '2026-05-01', '2026-08-15', '2026-10-02', '2026-10-19', '2026-10-20', '2026-12-25'],
    Contai: ['2026-01-26', '2026-05-01', '2026-08-15', '2026-10-02', '2026-10-19', '2026-10-20', '2026-12-25'],
    Kolkata: ['2026-01-26', '2026-05-01', '2026-08-15', '2026-10-02', '2026-10-19', '2026-10-20', '2026-12-25']
  };
  store.saved_views = Array.isArray(store.saved_views) ? store.saved_views : [
    { id: 'sv-1', module: 'employees', name: 'Active Staff', filters: { status: 'active' } },
    { id: 'sv-2', module: 'employees', name: 'ESI Covered', filters: { statutory: 'esi' } },
    { id: 'sv-3', module: 'employees', name: 'Missing Bank/IFSC', filters: { bank: 'missing' } },
    { id: 'sv-4', module: 'employees', name: 'Left / Pending FnF', filters: { status: 'left' } }
  ];
  store.qa_qc_gates = (Array.isArray(store.qa_qc_gates) ? store.qa_qc_gates : []).map((g) => {
    const item = g && typeof g === 'object' ? g : {};
    const score = Number(item.score_total ?? item.score ?? 0);
    const maxScore = Number(item.max_score || 100);
    return {
      ...item,
      gate_label: item.gate_label || item.gate_name || item.name || item.phase || 'Release Gate',
      score_total: Number.isFinite(score) ? score : 0,
      max_score: Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 100,
      status: item.status || (score >= 95 ? 'PASS' : 'REVIEW'),
      reviewed_by: item.reviewed_by || item.reviewer || 'QA/QC Gate',
    };
  });
  for (const [ym, m] of Object.entries(store.payroll_months)) {
    if (!PAYROLL_STATES.includes(m.status)) {
      m.status = m.status === 'verified' ? 'approved' : 'draft';
    }
    m.month = m.month || ym;
  }
  return store;
}

function getStoreForClient(session, { unmaskPii = false } = {}) {
  const store = ensureStoreDefaults(readRawStore());
  const isEss = session?.user?.role === 'ess';
  const empRef = session?.user?.employee_ref;

  const clone = JSON.parse(JSON.stringify(store));

  // Compute lightweight per-company stats before stripping inactive company workspaces
  const companyStats = {};
  for (const c of (clone.companies || [])) {
    const isAct = clone.meta?.active_company_id === c.id;
    const src = isAct ? clone : (clone.company_workspaces?.[c.id] || {});
    companyStats[c.id] = {
      employees_count: Array.isArray(src.employees) ? src.employees.length : 0,
      branches_count: Array.isArray(c.branches) ? c.branches.filter((b) => b.active !== false).length : 0,
      payroll_months_count: src.payroll_months && typeof src.payroll_months === 'object' ? Object.keys(src.payroll_months).length : 0
    };
  }
  clone.meta = clone.meta || {};
  clone.meta.company_stats = companyStats;
  delete clone.company_workspaces;

  if (isEss && empRef) {
    clone.employees = clone.employees.filter((e) => e.id === empRef);
    for (const ym of Object.keys(clone.payroll_months)) {
      clone.payroll_months[ym].records = (clone.payroll_months[ym].records || []).filter((r) => r.employee_id === empRef);
    }
    clone.increments = clone.increments.filter((i) => i.employee_id === empRef);
    clone.leaves = clone.leaves.filter((l) => l.employee_id === empRef);
    clone.arrears_loans = clone.arrears_loans.filter((a) => a.employee_id === empRef);
    clone.fnf_settlements = clone.fnf_settlements.filter((f) => f.employee_id === empRef);
  }

  clone.employees = clone.employees.map((e) => (unmaskPii ? decryptEmployeePII(e) : maskEmployeePII(e)));
  return clone;
}

function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map((item) => canonicalJson(item)).join(',') + ']';
  const keys = Object.keys(val).filter((k) => val[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

function validateLockedMonthsNotMutated(existingStore, incomingStore) {
  const existingMonths = existingStore.payroll_months || {};
  const incomingMonths = incomingStore.payroll_months || {};
  for (const [ym, oldM] of Object.entries(existingMonths)) {
    if (oldM.status === 'locked' || oldM.status === 'paid') {
      const newM = incomingMonths[ym];
      if (!newM) {
        return { ok: false, error: `Cannot delete ${oldM.status.toUpperCase()} payroll month ${ym}.` };
      }
      const oldJson = canonicalJson(oldM.records || []);
      const newJson = canonicalJson(newM.records || []);
      if (oldJson !== newJson) {
        return { ok: false, error: `Payroll month ${ym} is ${oldM.status.toUpperCase()} and cannot be modified. Super Admin must explicitly reopen it with an audit reason.` };
      }
    }
  }
  return { ok: true };
}

function saveStoreACID(incomingStore, actor = 'system', role = 'system', { bypassLockCheck = false, auditAction = 'store_save', auditReason = '' } = {}) {
  const existing = ensureStoreDefaults(readRawStore());
  const next = ensureStoreDefaults(JSON.parse(JSON.stringify(incomingStore)));

  if (!bypassLockCheck) {
    const lockCheck = validateLockedMonthsNotMutated(existing, next);
    if (!lockCheck.ok) return lockCheck;
  }

  // Encrypt PII fields while preserving existing encrypted values when UI submits masked strings
  const existingEmpMap = new Map(existing.employees.map((e) => [e.id, e]));
  next.employees = next.employees.map((e) => encryptEmployeePII(e, existingEmpMap.get(e.id)));

  // Preserve inactive company workspaces when browser submits /api/save (which strips company_workspaces)
  const validCompanyIds = new Set((next.companies || []).map((c) => c.id));
  const mergedWorkspaces = {};
  for (const [cid, ws] of Object.entries(existing.company_workspaces || {})) {
    if (validCompanyIds.has(cid)) mergedWorkspaces[cid] = ws;
  }
  for (const [cid, ws] of Object.entries(next.company_workspaces || {})) {
    if (validCompanyIds.has(cid) && ws && typeof ws === 'object') mergedWorkspaces[cid] = ws;
  }
  const activeId = next.meta?.active_company_id;
  if (activeId && validCompanyIds.has(activeId)) {
    mergedWorkspaces[activeId] = {
      employees: JSON.parse(JSON.stringify(next.employees || [])),
      payroll_months: JSON.parse(JSON.stringify(next.payroll_months || {})),
      increments: JSON.parse(JSON.stringify(next.increments || [])),
      leaves: JSON.parse(JSON.stringify(next.leaves || [])),
      arrears_loans: JSON.parse(JSON.stringify(next.arrears_loans || [])),
      fnf_settlements: JSON.parse(JSON.stringify(next.fnf_settlements || [])),
      tax_declarations: JSON.parse(JSON.stringify(next.tax_declarations || {})),
      biometric_devices: JSON.parse(JSON.stringify(next.biometric_devices || [])),
      biometric_pending_devices: JSON.parse(JSON.stringify(next.biometric_pending_devices || [])),
      biometric_imports: JSON.parse(JSON.stringify(next.biometric_imports || [])),
      biometric_live_punches: JSON.parse(JSON.stringify(next.biometric_live_punches || [])),
      policies: JSON.parse(JSON.stringify(next.policies || {}))
    };
  }
  next.company_workspaces = mergedWorkspaces;
  if (next.meta && next.meta.company_stats) delete next.meta.company_stats;

  next.meta = next.meta || {};
  next.meta.last_saved_at = new Date().toISOString();
  next.meta.last_saved_by = actor;

  // 1. Atomic write to external SSD JSON mirror (Windows + POSIX safe)
  atomicWriteFile(STORE_PATH, JSON.stringify(next, null, 2));
  try {
    _storeCache = JSON.parse(JSON.stringify(next));
    _storeCacheMtime = fs.statSync(STORE_PATH).mtimeMs;
  } catch (_) {
    _storeCache = null;
    _storeCacheMtime = 0;
  }

  // 2. Sync to PostgreSQL 16 ACID primary snapshot + normalized tables when live
  const pg = checkPostgres();
  if (pg.connected) {
    const sqlLines = [
      'BEGIN;',
      `INSERT INTO hrms_state_snapshots (state_key, payload_json, updated_by, updated_at)
       VALUES ('primary', ${sqlStr(JSON.stringify(next))}::jsonb, ${sqlStr(actor)}, NOW())
       ON CONFLICT (state_key) DO UPDATE SET payload_json = EXCLUDED.payload_json, updated_by = EXCLUDED.updated_by, updated_at = NOW();`
    ];
    for (const [ym, m] of Object.entries(next.payroll_months || {})) {
      const recs = m.records || [];
      const totGross = recs.reduce((s, r) => s + Number(r.gross_on_attendance || 0), 0).toFixed(2);
      const totDed = recs.reduce((s, r) => s + Number(r.pf_deduction || 0) + Number(r.esi_deduction || 0) + Number(r.ptax_deduction || 0) + Number(r.tds_deduction || 0) + Number(r.advance_deduction || 0), 0).toFixed(2);
      const totNet = recs.reduce((s, r) => s + Number(r.in_hand_bank || 0), 0).toFixed(2);
      sqlLines.push(`
        INSERT INTO payroll_runs (run_month, status, total_employees, total_gross, total_deduction, total_net_pay, notes)
        VALUES (${sqlStr(ym)}, ${sqlStr(m.status || 'draft')}, ${recs.length}, ${totGross}, ${totDed}, ${totNet}, ${sqlStr(m.source_file || '')})
        ON CONFLICT (run_month) DO UPDATE SET
          status = EXCLUDED.status,
          total_employees = EXCLUDED.total_employees,
          total_gross = EXCLUDED.total_gross,
          total_deduction = EXCLUDED.total_deduction,
          total_net_pay = EXCLUDED.total_net_pay;
      `);
    }
    sqlLines.push('COMMIT;');
    runPgSql(sqlLines.join('\n'));
  }

  // 3. Rolling autosave backup (at most 1 per minute, keep latest 15)
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const snapPath = path.join(BACKUP_DIR, `autosave_${stamp}.json`);
    const existingSnaps = fs.readdirSync(BACKUP_DIR).filter((f) => f.startsWith('autosave_') && f.endsWith('.json')).sort();
    const last = existingSnaps[existingSnaps.length - 1];
    if (!last || last.slice(0, 25) !== `autosave_${stamp}`.slice(0, 25)) {
      fs.copyFileSync(STORE_PATH, snapPath);
      existingSnaps.push(path.basename(snapPath));
      while (existingSnaps.length > 15) {
        const oldest = existingSnaps.shift();
        fs.unlinkSync(path.join(BACKUP_DIR, oldest));
      }
    }
  } catch (backupErr) {
    console.warn('[DB] Rolling autosave backup warning:', backupErr.message);
  }

  // 4. Append immutable audit log entry
  appendAudit({
    actor,
    role,
    action: auditAction,
    entity_type: 'store',
    entity_id: 'primary',
    reason: auditReason,
    details: { employees: next.employees.length, months: Object.keys(next.payroll_months).length }
  });

  return { ok: true, last_saved_at: next.meta.last_saved_at, engine: pg.engine };
}

// ---------- Payroll Run State Machine ----------
function transitionPayrollMonth(ym, targetStatus, { actor, role, reason = '' }) {
  const store = ensureStoreDefaults(readRawStore());
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: `Payroll month ${ym} not found` };

  const current = mobj.status || 'draft';
  const next = String(targetStatus || '').toLowerCase();
  if (!PAYROLL_STATES.includes(next)) {
    return { ok: false, error: `Invalid target status: ${next}` };
  }

  const isReopen = (current === 'locked' || current === 'paid') && next === 'draft';
  if (isReopen) {
    if (role !== 'super_admin') {
      return { ok: false, error: 'Only Super Admin can reopen a LOCKED or PAID payroll month.' };
    }
    if (!String(reason || '').trim() || String(reason).trim().length < 5) {
      return { ok: false, error: 'A clear audit reason (min 5 chars) is mandatory to reopen a locked/paid month.' };
    }
  } else {
    const allowed = VALID_TRANSITIONS[current] || [];
    if (!allowed.includes(next)) {
      return { ok: false, error: `Invalid transition: ${current.toUpperCase()} -> ${next.toUpperCase()}. Allowed: ${allowed.join(', ') || 'none'}` };
    }
  }

  if (next === 'locked') {
    createBackupSnapshot(`prelock_${ym}`, actor);
  }

  mobj.status = next;
  mobj.workflow = mobj.workflow || {};
  mobj.workflow[`${next}_by`] = actor;
  mobj.workflow[`${next}_at`] = new Date().toISOString();
  if (isReopen) mobj.workflow.reopen_reason = reason;
  if (next === 'paid') {
    for (const r of (mobj.records || [])) {
      if (r.payment_status === 'pending') r.payment_status = 'paid';
    }
  }

  const res = saveStoreACID(store, actor, role, {
    bypassLockCheck: true,
    auditAction: isReopen ? 'payroll_reopen' : `payroll_status_${next}`,
    auditReason: reason || `Transitioned ${ym} from ${current} to ${next}`
  });
  if (!res.ok) return res;

  appendAudit({
    actor,
    role,
    action: isReopen ? 'payroll_reopen' : 'payroll_state_transition',
    entity_type: 'payroll_month',
    entity_id: ym,
    reason,
    details: { from: current, to: next, records: (mobj.records || []).length }
  });

  return { ok: true, month: ym, from: current, to: next, workflow: mobj.workflow };
}

// ---------- Immutable Append-Only Audit Log (with 10 MB Size Rotation) ----------
const MAX_AUDIT_LOG_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_AUDIT_ROTATIONS = 5;

function rotateAuditLogIfNeeded(logPath = AUDIT_LOG_PATH, maxBytes = MAX_AUDIT_LOG_BYTES) {
  try {
    if (!fs.existsSync(logPath)) return false;
    const st = fs.statSync(logPath);
    if (st.size < maxBytes) return false;
    for (let i = MAX_AUDIT_ROTATIONS - 1; i >= 1; i--) {
      const src = `${logPath}.${i}`;
      const dst = `${logPath}.${i + 1}`;
      if (fs.existsSync(src)) fs.renameSync(src, dst);
    }
    fs.renameSync(logPath, `${logPath}.1`);
    return true;
  } catch (rotErr) {
    console.warn('[DB] Audit log rotation warning:', rotErr.message);
    return false;
  }
}

function appendAudit({ actor = 'system', role = 'system', action, entity_type, entity_id = '', reason = '', details = {} }) {
  const entry = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: new Date().toISOString(),
    actor,
    role,
    action,
    entity_type,
    entity_id: String(entity_id || ''),
    reason: String(reason || ''),
    details
  };
  try {
    rotateAuditLogIfNeeded(AUDIT_LOG_PATH, MAX_AUDIT_LOG_BYTES);
    fs.appendFileSync(AUDIT_LOG_PATH, JSON.stringify(entry) + '\n', 'utf8');
  } catch (auditErr) {
    console.warn('[DB] Failed to append audit log:', auditErr.message);
  }

  const pg = checkPostgres();
  if (pg.connected) {
    runPgSql(`
      INSERT INTO audit_logs (actor, actor_role, action, entity_type, entity_id, reason, details_json)
      VALUES (${sqlStr(actor)}, ${sqlStr(role)}, ${sqlStr(action)}, ${sqlStr(entity_type)}, ${sqlStr(entity_id)}, ${sqlStr(reason)}, ${sqlStr(JSON.stringify(details))}::jsonb);
    `);
  }
  return entry;
}

function readAuditLogs({ limit = 150, entity_type = '', entity_id = '' } = {}) {
  if (!fs.existsSync(AUDIT_LOG_PATH)) return [];
  const lines = fs.readFileSync(AUDIT_LOG_PATH, 'utf8').trim().split('\n').filter(Boolean);
  const parsed = [];
  for (let i = lines.length - 1; i >= 0 && parsed.length < limit; i--) {
    try {
      const row = JSON.parse(lines[i]);
      if (entity_type && row.entity_type !== entity_type) continue;
      if (entity_id && row.entity_id !== entity_id) continue;
      parsed.push(row);
    } catch (parseErr) {
      console.warn('[DB] Skipped malformed audit log line:', parseErr.message);
    }
  }
  return parsed;
}

// ---------- Point-in-Time Backups & One-Click Restore ----------
function createBackupSnapshot(label = 'manual', actor = 'system') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeLabel = String(label).replace(/[^a-zA-Z0-9_-]/g, '_');
  const jsonName = `snapshot_${safeLabel}_${stamp}.json`;
  const jsonPath = path.join(BACKUP_DIR, jsonName);
  fs.copyFileSync(STORE_PATH, jsonPath);

  let sqlName = null;
  const pg = checkPostgres();
  if (pg.connected && PGDUMP_BIN) {
    try {
      sqlName = `pgdump_${safeLabel}_${stamp}.sql`;
      const sqlPath = path.join(BACKUP_DIR, sqlName);
      execFileSync(PGDUMP_BIN, ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-f', sqlPath], {
        timeout: 15000,
        stdio: 'ignore'
      });
    } catch (_) {
      sqlName = null;
    }
  }

  appendAudit({ actor, role: 'super_admin', action: 'backup_created', entity_type: 'backup', entity_id: jsonName, details: { sqlName } });
  return { ok: true, json_file: jsonName, pg_dump_file: sqlName, created_at: new Date().toISOString() };
}

function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.json') || f.endsWith('.sql'))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return {
        filename: f,
        type: f.endsWith('.sql') ? 'pg_dump' : (f.startsWith('snapshot_') ? 'manual_snapshot' : 'autosave'),
        size_bytes: st.size,
        modified_at: st.mtime.toISOString()
      };
    })
    .sort((a, b) => b.modified_at.localeCompare(a.modified_at));
}

function restoreBackupSnapshot(filename, actor = 'system', role = 'super_admin') {
  const safe = path.basename(String(filename || ''));
  if (!safe.endsWith('.json')) return { ok: false, error: 'Only .json snapshots can be restored via one-click restore.' };
  const target = path.join(BACKUP_DIR, safe);
  if (!fs.existsSync(target)) return { ok: false, error: 'Backup file not found.' };

  createBackupSnapshot('pre_restore', actor);
  const restored = JSON.parse(fs.readFileSync(target, 'utf8'));
  const res = saveStoreACID(restored, actor, role, {
    bypassLockCheck: true,
    auditAction: 'backup_restored',
    auditReason: `Restored snapshot ${safe}`
  });
  return { ...res, restored_file: safe };
}

function invalidateStoreCache() {
  _storeCache = null;
  _storeCacheMtime = 0;
}

module.exports = {
  PAYROLL_ROOT,
  DATA_DIR,
  STORE_PATH,
  BACKUP_DIR,
  AUDIT_LOG_PATH,
  PAYROLL_STATES,
  VALID_TRANSITIONS,
  CURRENT_SCHEMA_VERSION,
  SCHEMA_MIGRATIONS,
  migrateStoreSchema,
  MAX_AUDIT_LOG_BYTES,
  rotateAuditLogIfNeeded,
  recoverFromLatestBackup,
  checkPostgres,
  readRawStore,
  invalidateStoreCache,
  ensureStoreDefaults,
  getStoreForClient,
  validateLockedMonthsNotMutated,
  saveStoreACID,
  transitionPayrollMonth,
  appendAudit,
  readAuditLogs,
  createBackupSnapshot,
  listBackups,
  restoreBackupSnapshot
};
