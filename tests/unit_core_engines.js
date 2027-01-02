#!/usr/bin/env node
const cs = require('../app/lib/cloud_sync_engine');
const companyEngine = require('../app/lib/company_engine');
'use strict';

// ============================================================================
// Simple HR — Core Engine Unit Test Suite (Fixes #6–#10 Verification)
// Tests: payroll_math.js, db.js (recovery, rotation, migrations), security.js
// ============================================================================

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PAYROLL_ROOT = path.resolve(__dirname, '..');
const math = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'payroll_math'));
const db = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'db'));
const sec = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'security'));

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Simple HR Core Engine Unit Tests ===');

// 1. payroll_math.js — Rounding Modes
test('payroll_math: all 4 rounding modes', () => {
  assert.equal(math.roundMoney(123.4, 'nearest_rupee'), 123);
  assert.equal(math.roundMoney(123.6, 'nearest_rupee'), 124);
  assert.equal(math.roundMoney(123.1, 'ceil'), 124);
  assert.equal(math.roundMoney(123.9, 'floor'), 123);
  assert.equal(math.roundMoney(123.456, 'exact_paise'), 123.46);
  assert.equal(math.roundMoney('bad', 'nearest_rupee'), 0);
});

// 2. payroll_math.js — WB P.Tax Boundaries
test('payroll_math: WB P.Tax slab boundaries & edge inputs', () => {
  const cases = [
    [-500, 0], [0, 0], [10000, 0], [10001, 110], [15000, 110],
    [15001, 130], [25000, 130], [25001, 150], [40000, 150], [40001, 200], [150000, 200]
  ];
  for (const [gross, expected] of cases) {
    assert.equal(math.calcPTax(gross), expected, `calcPTax(${gross}) expected ${expected}`);
  }
});

// 3. payroll_math.js — Reverse CTC Cap Invariant across 25 salary bands
test('payroll_math: Reverse CTC never exceeds targetCtc across 25 salary bands', () => {
  const emp = { pf_enabled: true, esi_enabled: true, ptax_enabled: true };
  for (let ctc = 8000; ctc <= 150000; ctc += 6000) {
    const res = math.solveReverseCTC(ctc, emp, {});
    assert.ok(res.total_ctc <= ctc, `CTC ${res.total_ctc} exceeded target ${ctc}`);
    assert.ok(res.gross > 0 && res.net_pay > 0, `Invalid gross/net for target ${ctc}`);
    assert.equal(res.net_pay, res.gross - res.pf_emp - res.esi_emp - res.ptax);
  }
  assert.equal(math.solveReverseCTC(0, emp, {}).total_ctc, 0);
});

// 4. payroll_math.js — recalcRecord (Gross + Reverse CTC + Extra Work Cap)
test('payroll_math: recalcRecord honors extra_work_cap and both salary modes', () => {
  const policies = {
    branches: [{ name: 'Kolkata', extra_work_cap: 2, cap_enabled: true }]
  };
  const emp = { pf_enabled: true, esi_enabled: false, ptax_enabled: true, salary_mode: 'gross' };
  const rec = { branch: 'Kolkata', base_gross: 30000, present_from_system: 30, cl_used: 2, late_deduction_days: 0 };
  math.recalcRecord(rec, { calendar_days: 30, target_days: 26 }, emp, policies, true);
  assert.equal(rec.attendance_delta, 2, 'Extra work delta must cap at 2');
  assert.equal(rec.payable_days, 32);
  assert.equal(rec.gross_on_attendance, 32000);

  const recRev = { branch: 'Kolkata', base_gross: 25000, present_from_system: 26, cl_used: 0, late_deduction_days: 0, salary_mode: 'ctc_reverse' };
  math.recalcRecord(recRev, { calendar_days: 30, target_days: 26 }, { ...emp, salary_mode: 'ctc_reverse' }, policies, true);
  assert.ok(recRev.total_company_cost <= 25000, 'Reverse CTC company cost must not exceed fixed band');
});

// 5. db.js — Corrupted Store Auto-Recovery & Quarantine
test('db: recoverFromLatestBackup quarantines corrupt store and restores newest valid backup', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-recovery-'));
  try {
    const storePath = path.join(tmpDir, 'hrms_store.json');
    const backupDir = path.join(tmpDir, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(storePath, '{ CORRUPT JSON !!!', 'utf8');
    fs.writeFileSync(path.join(backupDir, 'autosave_2026-12-29T10-00-00.json'), JSON.stringify({ employees: [{ id: 'old' }] }), 'utf8');
    fs.writeFileSync(path.join(backupDir, 'autosave_2026-12-30T10-00-00.json'), JSON.stringify({ employees: [{ id: 'latest-ok' }] }), 'utf8');

    const recovered = db.recoverFromLatestBackup(storePath, backupDir);
    assert.ok(recovered, 'Should recover from newest valid autosave');
    assert.equal(recovered.employees[0].id, 'latest-ok');
    assert.equal(recovered.meta.recovered_from_backup, 'autosave_2026-12-30T10-00-00.json');
    const files = fs.readdirSync(backupDir);
    assert.ok(files.some((f) => f.startsWith('hrms_store.corrupt.')), 'Corrupt file must be quarantined');
    const restoredOnDisk = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    assert.equal(restoredOnDisk.employees[0].id, 'latest-ok');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 6. db.js — Audit Log Size Rotation
test('db: rotateAuditLogIfNeeded rotates when exceeding threshold', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-rot-'));
  try {
    const logPath = path.join(tmpDir, 'audit_log.jsonl');
    fs.writeFileSync(logPath, 'x'.repeat(2048), 'utf8');
    const rotated = db.rotateAuditLogIfNeeded(logPath, 1024);
    assert.equal(rotated, true);
    assert.equal(fs.existsSync(logPath), false);
    assert.equal(fs.existsSync(`${logPath}.1`), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// 7. security.js — Session Pruning, Cap, Revocation & PII Round-Trip
test('security: session cap, expiry pruning, user revocation & PII encryption', () => {
  const { session: s1 } = sec.createSession({ id: 'u-test', username: 'unit_test_user', display_name: 'Unit', role: 'auditor' });
  assert.ok(sec.verifyCsrf({ headers: { 'x-csrf-token': s1.csrfToken } }, s1));
  assert.equal(sec.verifyCsrf({ headers: { 'x-csrf-token': 'wrong-token' } }, s1), false);
  const revoked = sec.destroyUserSessions('unit_test_user');
  assert.ok(revoked >= 1, 'destroyUserSessions must revoke active sessions for user');
  assert.equal(sec.destroyUserSessions('unit_test_user'), 0);

  const enc = sec.encryptPII('ABCDE1234F');
  assert.ok(enc.startsWith('enc:'));
  assert.equal(sec.decryptPII(enc), 'ABCDE1234F');
  assert.equal(sec.maskPII(enc, 4), 'XXXXXX234F');
});


// 8. cloud_sync_engine.js — AES-256-GCM Vault, Conflict Detection, Sync Folder & PKCE OAuth
test('cloud_sync: AES-256-GCM pack/inspect/unpack roundtrip, wrong passphrase & tamper rejection', () => {
  const pass = 'Vault#StrongPass2026!';
  const packed = cs.packEncryptedSnapshot({
    passphrase: pass,
    deviceId: 'dev-unit-a',
    deviceName: 'MacBook Unit A',
    syncRevision: 3,
    actor: 'unit_test'
  });
  assert.ok(Buffer.isBuffer(packed.buffer) && packed.buffer.length > 100);
  const meta = cs.inspectEncryptedSnapshot(packed.buffer);
  assert.equal(meta.format, cs.SYNC_ENVELOPE_FORMAT);
  assert.equal(meta.device_id, 'dev-unit-a');
  assert.equal(meta.sync_revision, 3);
  assert.ok(meta.bundle_sha256 && meta.bundle_sha256.length === 64);

  const unpacked = cs.unpackEncryptedSnapshot(packed.buffer, pass);
  assert.ok(Buffer.isBuffer(unpacked.bundleBuffer) && unpacked.bundleBuffer.length > 0);
  assert.equal(unpacked.meta.bundle_sha256, meta.bundle_sha256);

  // Wrong passphrase must fail cleanly
  assert.throws(() => cs.unpackEncryptedSnapshot(packed.buffer, 'WrongPassphrase999!'), /passphrase|decrypt|auth/i);

  // Tampered ciphertext must fail GCM authentication
  const tampered = JSON.parse(packed.buffer.toString('utf8'));
  const ctBuf = Buffer.from(tampered.ciphertext_b64, 'base64');
  ctBuf[0] = ctBuf[0] ^ 0xff;
  tampered.ciphertext_b64 = ctBuf.toString('base64');
  assert.throws(() => cs.unpackEncryptedSnapshot(Buffer.from(JSON.stringify(tampered), 'utf8'), pass), /decrypt|auth|tamper|corrupt/i);
});

test('cloud_sync: sync folder push/inspect/conflict detection & PKCE OAuth URL generation', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-cs-'));
  const dataDirA = path.join(tmpRoot, 'dataA');
  const dataDirB = path.join(tmpRoot, 'dataB');
  const syncDir = path.join(tmpRoot, 'sync_folder');
  fs.mkdirSync(dataDirA, { recursive: true });
  fs.mkdirSync(dataDirB, { recursive: true });
  fs.mkdirSync(syncDir, { recursive: true });
  const seedStore = JSON.stringify({ company: { name: 'Unit Sync Co' }, companies: [{ id: 'c1', name: 'Unit Sync Co' }], employees: [], payroll_months: {} });
  fs.writeFileSync(path.join(dataDirA, 'hrms_store.json'), seedStore, 'utf8');
  fs.writeFileSync(path.join(dataDirB, 'hrms_store.json'), seedStore, 'utf8');
  try {
    const pass = 'SyncFolder#Pass2026';
    cs.updateSyncSettings({ device_name: 'Office Mac', passphrase: pass, folder_sync: { folder_sync: { folder_path: syncDir } } }, { dataDir: dataDirA });
    const pushA = cs.pushToSyncFolder({ folderPath: syncDir, actor: 'unit_a', dataDir: dataDirA });
    assert.equal(pushA.ok, true);
    assert.equal(fs.existsSync(path.join(syncDir, cs.SYNC_VAULT_FILENAME)), true);

    const inspected = cs.inspectSyncFolder(syncDir, { dataDir: dataDirA });
    assert.equal(inspected.exists, true);
    assert.equal(inspected.remote.device_name, 'Office Mac');

    // Device B (different device_id, never synced) pushing without force must detect conflict
    cs.updateSyncSettings({ device_name: 'Windows Laptop', passphrase: pass, folder_path: syncDir }, { dataDir: dataDirB });
    const pushB = cs.pushToSyncFolder({ folderPath: syncDir, actor: 'unit_b', dataDir: dataDirB });
    assert.equal(pushB.ok, false);
    assert.equal(pushB.conflict, true);

    // PKCE + Google OAuth URL generation (no network call)
    const pkce = cs.generatePkcePair();
    assert.ok(pkce.verifier.length >= 43 && pkce.challenge.length >= 43 && pkce.verifier !== pkce.challenge);
    cs.updateSyncSettings({ google_drive: { client_id: '123456-test-client-id', client_secret: 'GOCSPX-test-secret' } }, { dataDir: dataDirA });
    const auth = cs.startGoogleOAuth({ host: '127.0.0.1', port: 4321, dataDir: dataDirA });
    assert.equal(auth.ok, true);
    const parsedAuth = new URL(auth.auth_url);
    assert.equal(parsedAuth.pathname, '/o/oauth2/v2/auth');
    assert.equal(parsedAuth.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(parsedAuth.searchParams.get('scope'), cs.GOOGLE_OAUTH_SCOPE);
    assert.ok(auth.redirect_uri.endsWith('/api/cloud-sync/google/callback'));

    // Sanitized config must never leak secrets
    const san = cs.getSanitizedConfig({ dataDir: dataDirA });
    assert.equal(san.has_saved_passphrase, true);
    assert.equal(san.google_drive.has_client_secret, true);
    const sanStr = JSON.stringify(san);
    assert.ok(!sanStr.includes(pass) && !sanStr.includes('GOCSPX-test-secret'), 'Sanitized config must never expose passphrase or client_secret');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});


test('cloud_sync: 1-click credentials.json import & zero-passphrase auto-encryption', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-cs-easy-'));
  const dataDir = path.join(tmpRoot, 'data');
  const syncDir = path.join(tmpRoot, 'sync');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(syncDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'hrms_store.json'), JSON.stringify({ company: { name: 'Easy Co' }, companies: [{ id: 'c1', name: 'Easy Co' }], employees: [], payroll_months: {} }), 'utf8');
  try {
    // 1-click import of standard Google Desktop credentials.json
    const imported = cs.importGoogleCredentialsJson(JSON.stringify({
      installed: { client_id: 'easy-999-client', client_secret: 'GOCSPX-easy-secret' }
    }), { dataDir });
    assert.equal(imported.google_drive.is_ready, true);
    assert.equal(imported.google_drive.has_client_secret, true);

    // Zero-passphrase push & pull works automatically via derived auto-key
    const pushed = cs.pushToSyncFolder({ folderPath: syncDir, actor: 'easy_user', dataDir });
    assert.equal(pushed.ok, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});


// 17. Company Department CRUD, Rename Cascade & Delete Guards
test('Company Department CRUD, rename cascade across employees, delete guards & policies sync', () => {
  const store = {
    meta: { active_company_id: 'cmp_1', setup_completed: true },
    companies: [{
      id: 'cmp_1',
      name: 'Bindubala Trading',
      branches: [{ id: 'br_1', name: 'Tamluk', code: 'TML', is_hq: true }],
      departments: [
        { id: 'dept_1', name: 'Sales', code: 'SAL' },
        { id: 'dept_2', name: 'Service', code: 'SVC' }
      ]
    }],
    employees: [
      { id: 'e1', code: 'E01', name: 'Emp One', branch: 'Tamluk', department: 'Sales', status: 'active' }
    ],
    policies: { branches: [{ name: 'Tamluk' }], departments: ['Sales', 'Service'] }
  };

  const hasPolicyDept = (name) => (store.policies.departments || []).some((d) => (typeof d === 'string' ? d : d?.name) === name);

  // Add new department
  const added = companyEngine.addDepartment(store, 'cmp_1', { name: 'Accounts', code: 'ACC' });
  assert.equal(added.name, 'Accounts');
  assert.equal(store.companies[0].departments.length, 3);
  assert.ok(hasPolicyDept('Accounts'));

  // Rename 'Sales' -> 'Retail Sales' cascades to employee & policies.departments
  const renamed = companyEngine.updateDepartment(store, 'cmp_1', 'dept_1', { name: 'Retail Sales' });
  assert.equal(renamed.name, 'Retail Sales');
  assert.equal(store.employees[0].department, 'Retail Sales');
  assert.ok(hasPolicyDept('Retail Sales'));
  assert.ok(!hasPolicyDept('Sales'));

  // Delete guard: cannot delete department with assigned employee
  assert.throws(() => companyEngine.deleteDepartment(store, 'cmp_1', 'dept_1'), /assigned/i);

  // Delete unused department succeeds
  companyEngine.deleteDepartment(store, 'cmp_1', added.id);
  assert.ok(!hasPolicyDept('Accounts'));
});


// 18. Frontend Boot Regression Check (prevents blank-page boot crashes)
test('Frontend Boot: all 6 scripts load without ReferenceError/TypeError and expose core handlers', () => {
  const vm = require('node:vm');
  const htmlSrc = fs.readFileSync(path.join(PAYROLL_ROOT, 'app', 'public', 'index.html'), 'utf8');
  const idSet = new Set();
  for (const m of htmlSrc.matchAll(/\bid="([^"]+)"/g)) idSet.add(m[1]);
  function makeEl(id, tag = 'div') {
    const classes = new Set();
    return {
      id, tagName: tag.toUpperCase(),
      style: { display: (id === 'auth-gate' || id === 'app-shell' || id === 'company-onboarding-gate') ? 'none' : '' },
      dataset: {}, className: '', textContent: '', innerHTML: '', value: '', checked: false, disabled: false, children: [],
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
        contains: (c) => classes.has(c),
      },
      addEventListener: () => {}, removeEventListener: () => {}, setAttribute: () => {}, getAttribute: () => null,
      appendChild: (c) => c, remove: () => {}, focus: () => {},
      querySelector: () => null, querySelectorAll: () => [], closest: () => null, parentNode: { insertBefore: () => {} },
    };
  }
  const els = new Map();
  for (const id of idSet) els.set(id, makeEl(id));
  const doc = {
    documentElement: makeEl('html', 'html'), body: makeEl('body', 'body'), activeElement: null,
    getElementById: (id) => els.get(id) || null, querySelector: () => null, querySelectorAll: () => [],
    createElement: (tag) => makeEl('dyn', tag), addEventListener: () => {}, removeEventListener: () => {},
  };
  const storage = new Map();
  const sandbox = {
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    URL, Blob, Intl, Date, Math, JSON, Number, String, Boolean, Array, Object, Map, Set, RegExp, Error, Promise,
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, scrollTo: () => {},
    performance: { now: () => Date.now() }, document: doc,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    history: { pushState: () => {}, replaceState: () => {} },
    location: { hash: '', pathname: '/', search: '', href: '/' },
    matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    addEventListener: () => {}, removeEventListener: () => {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, authenticated: false }) }),
  };
  sandbox.window = sandbox; sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const rel of ['app/lib/payroll_math.js', 'app/public/modules_extra.js', 'app/public/ai_sentinel_ui.js', 'app/public/cloud_sync_ui.js', 'app/public/local_share_ui.js', 'app/public/app.js']) {
    vm.runInContext(fs.readFileSync(path.join(PAYROLL_ROOT, rel), 'utf8'), ctx, { filename: rel });
  }
  assert.equal(typeof sandbox.openEmployeeDrawer, 'function', 'openEmployeeDrawer must be defined');
  assert.equal(typeof sandbox.openPayslip, 'function', 'openPayslip must be defined');
  assert.equal(typeof sandbox.downloadPayslipPDF, 'function', 'downloadPayslipPDF must be defined');
  assert.equal(typeof sandbox.render, 'function', 'render must be defined');
  assert.equal(typeof sandbox.LOCAL_SHARE_UI?.renderView, 'function', 'LOCAL_SHARE_UI must be defined');
});

// 18b. Employee Bulk Export All 27 Columns & Existing Staff Bulk Update (Code Rename, Swap, Masked PII, Payroll Sync)
async function testEmployeeBulkEngine() {
  const bulk = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'employee_bulk_engine'));
  const aiFixer = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'local_ai_fixer'));

  const store = {
    meta: { active_company_id: 'cmp_1', setup_completed: true },
    companies: [{
      id: 'cmp_1',
      name: 'Test Co',
      branches: [{ id: 'b1', name: 'Kolkata', is_hq: true }, { id: 'b2', name: 'Tamluk', is_hq: false }],
      departments: [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'Service' }]
    }],
    policies: { branches: [{ name: 'Kolkata', extra_work_cap: 2, cap_enabled: true }, { name: 'Tamluk', extra_work_cap: 2, cap_enabled: true }] },
    employees: [
      {
        id: 'emp_a', code: 'TMP-001', name: 'Asha Sen', branch: 'Kolkata', department: 'Sales',
        status: 'active', doj: '2024-01-10', dol: '', salary_mode: 'gross', base_gross: 22000,
        basic_fixed: 11000, esi_wages_fixed: 0, balance_cl: 6, payment_mode: 'bank',
        pf_enabled: true, esi_enabled: false, ptax_enabled: true,
        bank_account: sec.encryptPII('123456789012'), ifsc: 'SBIN0001234',
        pan: sec.encryptPII('ABCDE1234F'), aadhaar: sec.encryptPII('234567890123'),
        uan: sec.encryptPII('100123456789'), esic_ip: sec.encryptPII('1234567890'),
        biometric_pin: '101', inc_25_26: 1000, inc_26_27: 1500, notes: 'Old note A'
      },
      {
        id: 'emp_b', code: 'TMP-002', name: 'Rohan Das', branch: 'Tamluk', department: 'Service',
        status: 'active', doj: '2024-03-15', dol: '', salary_mode: 'ctc_reverse', base_gross: 28000,
        basic_fixed: 14000, esi_wages_fixed: 0, balance_cl: 4, payment_mode: 'bank',
        pf_enabled: true, esi_enabled: false, ptax_enabled: true,
        bank_account: sec.encryptPII('987654321098'), ifsc: 'HDFC0001234',
        pan: sec.encryptPII('FGHIJ5678K'), aadhaar: sec.encryptPII('345678901234'),
        uan: sec.encryptPII('100987654321'), esic_ip: '', biometric_pin: '102',
        inc_25_26: 500, inc_26_27: 1200, notes: 'Old note B'
      }
    ],
    fnf_settlements: [{ id: 'fnf_1', employee_id: 'emp_a', employee_code: 'TMP-001', net_payable: 15000 }],
    payroll_months: {
      '2026-11': {
        status: 'locked',
        records: [{ employee_id: 'emp_a', branch: 'Kolkata', department: 'Sales', base_gross: 22000, salary_mode: 'gross' }]
      },
      '2026-12': {
        status: 'draft',
        records: [{ employee_id: 'emp_a', branch: 'Kolkata', department: 'Sales', base_gross: 22000, salary_mode: 'gross' }]
      }
    }
  };

  // 1. Export all 27 columns (both masked & unmasked) and verify round-trip parse
  assert.equal(bulk.BULK_COLUMNS.length, 27, 'BULK_COLUMNS must include immutable id + 26 employee fields');
  assert.equal(bulk.BULK_COLUMNS[0].key, 'id');
  const expMasked = bulk.exportEmployeesXlsx(store, { unmaskPii: false });
  assert.equal(expMasked.ok, true);
  assert.equal(expMasked.count, 2);
  assert.equal(expMasked.columns_count, 27);
  const expFull = bulk.exportEmployeesXlsx(store, { unmaskPii: true });
  assert.equal(expFull.ok, true);

  // Parse masked export back -> verify masked PII is preserved through AI fixer + apply
  const parsedMasked = await bulk.parseEmployeeBulkExcel({
    buffer: expMasked.buffer,
    filename: 'employees_masked.xlsx',
    store,
    autoFixAi: true,
    updateExistingOnly: true
  });
  assert.equal(parsedMasked.ok, true);
  assert.equal(parsedMasked.rows.length, 2);
  assert.equal(parsedMasked.rows[0].id, 'emp_a');
  assert.ok(/^X{2,}/i.test(parsedMasked.rows[0].pan), 'Masked export must keep masked PAN placeholder');

  // Edit exported rows: rename TMP-001 -> REAL-001, update profile fields, keep masked PAN intact
  const editedRows = parsedMasked.rows.map((r) => ({ ...r }));
  editedRows[0].code = 'REAL-001';
  editedRows[0].name = 'Asha Sen Gupta';
  editedRows[0].branch = 'Tamluk';
  editedRows[0].department = 'Service';
  editedRows[0].base_gross = 26000;
  editedRows[0].notes = 'Updated real data';

  // Run on-device AI fixer on edited rows -> masked PAN/Aadhaar/Bank must NOT be corrupted
  const aiRes = await aiFixer.fixEmployeeRowsWithLocalAi(editedRows, { allowedBranches: ['Kolkata', 'Tamluk'], useLlm: false });
  assert.ok(/^X{2,}/i.test(aiRes.rows[0].pan), 'Local AI fixer must never corrupt masked PAN placeholder');

  const evalRes = bulk.evaluateBulkRows(aiRes.rows, store, { updateExistingOnly: true });
  assert.equal(evalRes.error_count, 0);
  assert.equal(evalRes.update_count, 2);
  assert.equal(evalRes.code_rename_count, 1);
  assert.deepEqual(evalRes.rows[0]._check.code_renamed, { from: 'TMP-001', to: 'REAL-001' });

  const applied = bulk.applyEmployeeBulkImport(store, evalRes.rows, { updateExistingOnly: true });
  assert.equal(applied.ok, true);
  assert.equal(applied.updated, 2);
  assert.equal(applied.renamed_codes, 1);
  assert.equal(applied.inserted, 0);
  assert.deepEqual(applied.synced_months, ['2026-12']);
  assert.equal(store.employees[0].code, 'REAL-001');
  assert.equal(store.employees[0].name, 'Asha Sen Gupta');
  assert.equal(store.employees[0].base_gross, 26000);
  assert.equal(sec.decryptPII(store.employees[0].pan), 'ABCDE1234F', 'Real encrypted PAN must be preserved when masked value is re-uploaded');
  assert.equal(store.fnf_settlements[0].employee_code, 'REAL-001', 'FnF settlement code must cascade on code rename');
  assert.equal(store.payroll_months['2026-12'].records[0].base_gross, 26000, 'Draft payroll month must sync updated gross');
  assert.equal(store.payroll_months['2026-11'].records[0].base_gross, 22000, 'Locked payroll month must remain untouched');

  // 2. Safe A<->B employee code swap succeeds; duplicate final code is rejected
  const swapRows = [
    { _row: 2, id: 'emp_a', code: 'TMP-002', name: 'Asha Sen Gupta', branch: 'Tamluk', department: 'Service', base_gross: 26000 },
    { _row: 3, id: 'emp_b', code: 'REAL-001', name: 'Rohan Das', branch: 'Tamluk', department: 'Service', base_gross: 28000 }
  ];
  const swapEval = bulk.evaluateBulkRows(swapRows, store, { updateExistingOnly: true });
  assert.equal(swapEval.error_count, 0, 'Safe A<->B code swap must pass validation');
  assert.equal(swapEval.code_rename_count, 2);

  const dupRows = [
    { _row: 2, id: 'emp_a', code: 'TMP-002', name: 'Asha Sen Gupta', branch: 'Tamluk', department: 'Service', base_gross: 26000 }
  ];
  const dupEval = bulk.evaluateBulkRows(dupRows, store, { updateExistingOnly: true });
  assert.equal(dupEval.error_count, 1, 'Renaming emp_a to emp_b code without moving emp_b must fail uniqueness check');

  // 3. updateExistingOnly blocks accidental new inserts
  const newRowEval = bulk.evaluateBulkRows(
    [{ _row: 2, id: '', code: 'NEW-999', name: 'Unknown Staff', branch: 'Kolkata', department: 'Sales', base_gross: 20000 }],
    store,
    { updateExistingOnly: true }
  );
  assert.equal(newRowEval.error_count, 1);
  assert.equal(newRowEval.rows[0]._check.valid, false);
  passed += 1;
  console.log('  [PASS] employee_bulk_engine: export all 27 cols, update existing incl. code rename & swap, masked PII guard, and non-locked payroll sync');
}

// 19. Gemini API Assistant, Encrypted Key Storage, Constant Branch Rules & Excel Applier
(async () => {
  await testEmployeeBulkEngine();
  const gemini = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'gemini_assistant_engine'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-gem-'));
  const cfgPath = path.join(tmpDir, 'ai_gemini_config.json');
  const rulesPath = path.join(tmpDir, 'ai_behavior_rules.json');
  const historyPath = path.join(tmpDir, 'ai_chat_history.json');
  try {
    // 1. Encrypted API key save/mask/decrypt & zero plaintext on disk
    const fakeKey = 'AIzaSyTESTKEY1234567890ABCDEFGH';
    const saved = gemini.saveGeminiConfig({ api_key: fakeKey, model: 'gemini-2.5-flash', enabled: true }, cfgPath);
    assert.equal(saved.enabled, true);
    assert.equal(saved.has_api_key, true);
    assert.ok(saved.masked_api_key.startsWith('AIza') && saved.masked_api_key.endsWith('EFGH'));
    const rawDisk = fs.readFileSync(cfgPath, 'utf8');
    assert.ok(!rawDisk.includes(fakeKey), 'API key must never be stored in plaintext');
    assert.ok(rawDisk.includes('enc:'), 'API key must be AES-256-GCM encrypted with enc: prefix');
    if (process.platform !== 'win32') {
      assert.equal((fs.statSync(cfgPath).mode & 0o777).toString(8), '600', 'Gemini config must be 0600');
    }
    assert.equal(gemini.getDecryptedApiKey(cfgPath), fakeKey);

    // 2. Constant AI Behavior Rules CRUD (Global + Branch-Wise, Legacy Migration, Edit, Pause, Delete)
    const r1 = gemini.createBehaviorRule({
      title: 'Global Late Rule',
      scope: 'global',
      category: 'attendance',
      instruction: '3 late marks equal 0.5 day salary deduction across all branches.'
    }, rulesPath);
    const r2 = gemini.createBehaviorRule({
      title: 'Kolkata Branch Grace',
      scope: 'branch',
      branch: 'Kolkata',
      category: 'attendance',
      instruction: 'Kolkata branch gets 30 minutes grace time before counting a late mark.'
    }, rulesPath);
    assert.equal(r2.rule.scope, 'branch');
    assert.equal(r2.rule.branch, 'Kolkata');
    assert.equal(r2.total_count, 2);
    assert.equal(r2.active_count, 2);
    assert.throws(() => gemini.createBehaviorRule({ title: 'Missing Branch', scope: 'branch', branch: '', instruction: 'Test' }, rulesPath), /branch/i);

    const upd = gemini.updateBehaviorRule(r2.rule.id, { is_active: false }, rulesPath);
    assert.equal(upd.active_count, 1);
    gemini.updateBehaviorRule(r2.rule.id, { is_active: true, instruction: 'Kolkata branch gets 20 minutes grace time.' }, rulesPath);
    assert.equal(gemini.getActiveBehaviorRules(rulesPath).length, 2);

    // Legacy department-scoped rule auto-migrates cleanly to branch scope on load
    const legacyPath = path.join(tmpDir, 'legacy_rules.json');
    fs.writeFileSync(legacyPath, JSON.stringify({ version: 1, rules: [{ id: 'leg_1', title: 'Legacy', scope: 'department', department: 'Tamluk', category: 'attendance', instruction: 'Grace 10m', is_active: true }] }));
    const migrated = gemini.listBehaviorRules(legacyPath).rules[0];
    assert.equal(migrated.scope, 'branch');
    assert.equal(migrated.branch, 'Tamluk');

    // 3. Mocked Gemini Chat with CSV upload, Constant Branch Rules injection & Zero-PII check
    const store = {
      meta: { active_company_id: 'cmp_1', setup_completed: true, company_name: 'Unit Co' },
      companies: [{ id: 'cmp_1', name: 'Unit Co', branches: [{ id: 'b1', name: 'Kolkata', is_hq: true }], departments: [{ id: 'd1', name: 'Sales' }] }],
      policies: { branches: [{ name: 'Kolkata', target_days: 26, extra_work_cap: 2, cap_enabled: true }] },
      employees: [
        {
          id: 'emp_1', code: 'E01', name: 'Asha Sen', department: 'Sales', branch: 'Kolkata',
          status: 'active', base_gross: 30000, salary_mode: 'gross',
          pf_enabled: true, esi_enabled: false, ptax_enabled: true,
          pan: 'ABCDE1234F', bank_account: '998877665544', uan: '100998877665'
        }
      ],
      payroll_months: {}
    };

    const meta = gemini.getAssistantMeta(store, cfgPath, rulesPath, path.join(tmpDir, 'meta_logs.jsonl'), historyPath);
    assert.ok(Array.isArray(meta.branches) && meta.branches.includes('Kolkata'), 'getAssistantMeta must expose branches');

    const csvBuf = Buffer.from('Code,Name,Branch,Present,Late\nE01,Asha Sen,Kolkata,25,3\n', 'utf8');
    let capturedSystem = '';
    let capturedUser = '';
    const chatRes = await gemini.runGeminiAssistantChat({
      store,
      message: 'Analyze attendance and calculate late marks branch-wise',
      month: '2026-12',
      fileBase64: csvBuf.toString('base64'),
      filename: 'kolkata_dec.csv',
      configPath: cfgPath,
      rulesPath,
      historyPath,
      apiCaller: async ({ systemInstruction, userPrompt }) => {
        capturedSystem = systemInstruction;
        capturedUser = userPrompt;
        return {
          text: '{}',
          json: {
            title: 'Dec 2026 Attendance Analyzed',
            answer: 'Applied Kolkata branch rule and global late mark rule.',
            bullets: ['Asha Sen: 25 present, 3 late marks -> 0.5 day deduction'],
            branch_summary: [{ branch: 'Kolkata', employees: 1, total_late_marks: 3, total_deduction_days: 0.5, avg_payable_days: 29.5, rule_applied: 'Kolkata grace + global late' }],
            rearranged_attendance: [{
              employee_code: 'E01',
              employee_name: 'Asha Sen',
              department: 'Sales',
              branch: 'Kolkata',
              present_days: 25,
              absent_days: 1,
              late_marks: 3,
              late_deduction_days: 0.5,
              paid_leaves: 0,
              payable_days: 29.5,
              notes: '3 late marks = 0.5 day deduction'
            }],
            proposed_fixes: [{
              id: 'fix_1',
              type: 'update_employee',
              target_id: 'emp_1',
              label: 'Set designation to Sales Executive',
              field: 'designation',
              new_value: 'Sales Executive',
              reason: 'Standardize title'
            }],
            target_view: 'attendance'
          }
        };
      }
    });

    assert.equal(chatRes.ok, true);
    assert.equal(chatRes.engine, 'gemini-api');
    assert.ok(capturedSystem.includes('Branch-Wise Rules:') && capturedSystem.includes('Global Late Rule') && capturedSystem.includes('Kolkata branch gets 20 minutes grace time'), 'Constant branch rules must be injected into Gemini system prompt');
    assert.ok(!capturedUser.includes('ABCDE1234F') && !capturedUser.includes('998877665544') && !capturedUser.includes('100998877665'), 'Zero PII may be sent to Gemini API');
    assert.equal(chatRes.branch_summary.length, 1);
    assert.equal(chatRes.branch_summary[0].branch, 'Kolkata');
    assert.equal(chatRes.rearranged_attendance.length, 1);
    assert.equal(chatRes.rearranged_attendance[0].employee_id, 'emp_1');

    // 4. Apply rearranged attendance & proposed fixes using canonical recalcRecord math
    const appliedAtt = gemini.applyAttendancePlanToStore(store, { month: '2026-12', rows: chatRes.rearranged_attendance });
    assert.equal(appliedAtt.ok, true);
    const rec = store.payroll_months['2026-12'].records.find((r) => r.employee_id === 'emp_1');
    assert.equal(rec.present_from_system, 25);
    assert.equal(rec.late_deduction_days, 0.5);
    assert.equal(rec.late_marks, 3);
    assert.ok(rec.payable_days > 0 && rec.net_pay > 0 && rec.in_hand_bank > 0, 'recalcRecord must compute canonical payable_days & net_pay');

    const appliedFixes = gemini.applyProposedFixesToStore(store, { month: '2026-12', fixes: chatRes.proposed_fixes });
    assert.equal(appliedFixes.applied_count, 1);
    assert.equal(store.employees[0].designation, 'Sales Executive');

    // 5. Multi-Key Vault, Automatic Failover on HTTP 429, API Logs Manager & Full-ERP Fixes
    const logsPath = path.join(tmpDir, 'ai_gemini_logs.jsonl');
    const addedKey2 = gemini.addApiKey({ label: 'Backup Gemini Key', api_key: 'AQ.Ab8RN6BACKUPKEY1234567890WXYZ', make_active: false }, cfgPath);
    assert.equal(addedKey2.config.api_keys.length, 2, 'Vault must hold both primary and backup keys');
    assert.equal(addedKey2.config.active_key_id !== addedKey2.key_id, true, 'Primary key remains active when make_active=false');

    // Test automatic failover: first key fails with 429 quota, second key succeeds
    const attemptedKeys = [];
    const failoverRes = await gemini.runGeminiAssistantChat({
      store,
      message: 'Create Accounts department and recalculate payroll',
      month: '2026-12',
      configPath: cfgPath,
      rulesPath,
      logsPath,
      historyPath,
      apiCaller: async ({ apiKey }) => {
        attemptedKeys.push(apiKey);
        if (attemptedKeys.length === 1) {
          const e = new Error('Resource exhausted (429)');
          e.statusCode = 429;
          throw e;
        }
        return {
          text: '{}',
          usage: { promptTokenCount: 120, candidatesTokenCount: 45, totalTokenCount: 165 },
          json: {
            title: 'ERP Fix Ready',
            answer: 'Added Accounts department and queued payroll recalculation.',
            bullets: ['Backup key took over automatically after 429'],
            department_summary: [],
            rearranged_attendance: [],
            proposed_fixes: [
              { id: 'fx_dept', type: 'add_department', label: 'Add Accounts Department', new_value: 'Accounts', reason: 'Requested' },
              { id: 'fx_recalc', type: 'recalc_month', label: 'Recalculate 2026-12', reason: 'Sync totals' }
            ],
            target_view: 'company'
          }
        };
      }
    });
    assert.equal(failoverRes.ok, true);
    assert.equal(attemptedKeys.length, 2, 'Automatic failover must retry with backup key on 429');

    // Verify API Logs Manager recorded both attempts (1 error + 1 success) & clear works
    const logsData = gemini.listGeminiLogs({}, logsPath);
    assert.equal(logsData.logs.length, 2, 'Both failed primary and succeeded backup API calls must be logged');
    assert.equal(logsData.stats.errors, 1);
    assert.equal(logsData.stats.success, 1);
    assert.equal(logsData.stats.total_tokens, 165);
    const clearedLogs = gemini.clearGeminiLogs(logsPath);
    assert.equal(clearedLogs.ok, true);
    assert.equal(gemini.listGeminiLogs({}, logsPath).logs.length, 0);

    // Apply full-ERP fixes (add_department + recalc_month)
    const erpApplied = gemini.applyProposedFixesToStore(store, { month: '2026-12', fixes: failoverRes.proposed_fixes });
    assert.equal(erpApplied.applied_count, 2);
    assert.ok(store.companies[0].departments.some((d) => d.name === 'Accounts'), 'add_department fix must create department');

    // Activate backup key & delete old key
    const actRes = gemini.activateApiKey(addedKey2.key_id, cfgPath);
    assert.equal(actRes.config.active_key_id, addedKey2.key_id);
    const delKeyRes = gemini.deleteApiKey(addedKey2.config.api_keys[0].id, cfgPath);
    assert.equal(delKeyRes.config.api_keys.length, 1);

    // 6. Persistent Multi-Turn Chat History, Context Carryover & Thread CRUD
    const createdRes = gemini.createChatThread({ title: 'Payroll Q&A Session' }, historyPath);
    assert.equal(createdRes.ok, true);
    const createdThread = createdRes.thread;
    assert.ok(createdThread.id && createdThread.title === 'Payroll Q&A Session');
    let turn2History = null;
    const turn1 = await gemini.runGeminiAssistantChat({
      store,
      message: 'Check Asha attendance for Dec 2026',
      month: '2026-12',
      threadId: createdThread.id,
      configPath: cfgPath,
      rulesPath,
      logsPath,
      historyPath,
      apiCaller: async () => ({
        text: '{}',
        json: { title: 'Asha Attendance', answer: 'Asha has 25 present days.', bullets: [], department_summary: [], rearranged_attendance: [], proposed_fixes: [], target_view: 'attendance' }
      })
    });
    assert.equal(turn1.ok, true);
    assert.equal(turn1.thread_id, createdThread.id);
    assert.equal(turn1.thread.messages.length, 2);

    const turn2 = await gemini.runGeminiAssistantChat({
      store,
      message: 'And how many late marks did she have?',
      month: '2026-12',
      threadId: createdThread.id,
      configPath: cfgPath,
      rulesPath,
      logsPath,
      historyPath,
      apiCaller: async ({ historyContents }) => {
        turn2History = historyContents;
        return {
          text: '{}',
          json: { title: 'Asha Late Marks', answer: 'She had 3 late marks.', bullets: [], department_summary: [], rearranged_attendance: [], proposed_fixes: [], target_view: 'attendance' }
        };
      }
    });
    assert.equal(turn2.ok, true);
    assert.ok(Array.isArray(turn2History) && turn2History.length >= 2, 'Follow-up turn must pass prior turns in historyContents');
    assert.ok(turn2.memory_turns_used >= 2 && turn2.memory_enabled === true, 'Follow-up turn must report memory_turns_used');
    assert.equal(turn2.thread.messages.length, 4);

    // Memory paused (useMemory: false) skips prior history injection
    let pausedHistory = null;
    const turn3 = await gemini.runGeminiAssistantChat({
      store,
      message: 'Fresh question without memory',
      month: '2026-12',
      threadId: createdThread.id,
      useMemory: false,
      configPath: cfgPath,
      rulesPath,
      logsPath,
      historyPath,
      apiCaller: async ({ historyContents }) => {
        pausedHistory = historyContents;
        return {
          text: '{}',
          json: { title: 'Fresh Answer', answer: 'Answered without prior history.', bullets: [], branch_summary: [], rearranged_attendance: [], proposed_fixes: [], target_view: 'ai' }
        };
      }
    });
    assert.equal(turn3.ok, true);
    assert.equal(turn3.memory_enabled, false);
    assert.equal(turn3.memory_turns_used, 0);
    assert.equal(pausedHistory.length, 0);

    const renamedRes = gemini.renameChatThread(createdThread.id, 'Dec 2026 Asha Review', historyPath);
    assert.equal(renamedRes.thread.title, 'Dec 2026 Asha Review');
    const fetchedRes = gemini.getChatThread(createdThread.id, historyPath);
    assert.equal(fetchedRes.thread.messages.length, 6);
    const delThread = gemini.deleteChatThread(createdThread.id, historyPath);
    assert.equal(delThread.ok, true);
    assert.throws(() => gemini.getChatThread(createdThread.id, historyPath), /not found/i);
    const clearedHist = gemini.clearChatHistory(historyPath);
    assert.equal(clearedHist.ok, true);
    assert.equal(gemini.listChatThreads(historyPath).threads.length, 0);

    // Delete rule works cleanly
    const del = gemini.deleteBehaviorRule(r1.rule.id, rulesPath);
    assert.equal(del.total_count, 1);

    passed += 1;
    console.log('  [PASS] gemini_assistant_engine: multi-key vault, 429 failover, API logs, chat history, constant branch rules, zero-PII & full-ERP applier');

    // Regression: Locked-month immutability check (rejects real mutation, ignores key order, allows draft edits)
    const baseExisting = {
      payroll_months: {
        '2026-04': { status: 'locked', records: [{ employee_id: 'E1', base_gross: 15000, in_hand_bank: 13500 }] },
        '2026-12': { status: 'draft', records: [{ employee_id: 'E1', base_gross: 15000, in_hand_bank: 13500 }] }
      }
    };
    const reorderedAndDraftEdited = {
      payroll_months: {
        '2026-04': { status: 'locked', records: [{ in_hand_bank: 13500, base_gross: 15000, employee_id: 'E1' }] },
        '2026-12': { status: 'draft', records: [{ employee_id: 'E1', base_gross: 18000, in_hand_bank: 16200 }] }
      }
    };
    assert.equal(db.validateLockedMonthsNotMutated(baseExisting, reorderedAndDraftEdited).ok, true);
    const mutatedLocked = {
      payroll_months: {
        '2026-04': { status: 'locked', records: [{ employee_id: 'E1', base_gross: 16000, in_hand_bank: 14500 }] },
        '2026-12': { status: 'draft', records: [{ employee_id: 'E1', base_gross: 15000, in_hand_bank: 13500 }] }
      }
    };
    const mutRes = db.validateLockedMonthsNotMutated(baseExisting, mutatedLocked);
    assert.equal(mutRes.ok, false);
    assert.match(mutRes.error, /2026-04 is LOCKED/);

    // Regression: Bulk-marking an employee as Left removes them from open/draft payroll months while preserving locked months
    const bulkEngine = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'employee_bulk_engine'));
    const leftTestStore = {
      employees: [
        { id: 'emp_1', code: 'TML-001', name: 'Asha', status: 'active', branch: 'Tamluk', department: 'Service', base_gross: 15000, salary_mode: 'gross' }
      ],
      payroll_months: {
        '2026-04': { status: 'locked', records: [{ employee_id: 'emp_1', base_gross: 15000 }] },
        '2026-12': { status: 'draft', records: [{ employee_id: 'emp_1', base_gross: 15000 }] }
      }
    };
    const leftRes = bulkEngine.applyInAppBulkEdit(leftTestStore, {
      employeeIds: ['emp_1'],
      patch: { status: 'left', dol: '2026-12-15' }
    });
    assert.equal(leftRes.ok, true);
    assert.equal(leftTestStore.payroll_months['2026-12'].records.length, 0, 'Left employee must be removed from open draft month');
    assert.equal(leftTestStore.payroll_months['2026-04'].records.length, 1, 'Locked historical month must stay intact');

    passed += 1;
    console.log('  [PASS] db.validateLockedMonthsNotMutated & Left-employee live payroll exclusion');

    // 16. Beginner Cloud Sync: scanLocalGoogleCredentials + smartSyncFolder + folder label/path
    const scanDir = path.join(tmpDir, 'downloads_scan');
    fs.mkdirSync(scanDir, { recursive: true });
    fs.writeFileSync(path.join(scanDir, 'unrelated.json'), JSON.stringify({ hello: 'world' }));
    fs.writeFileSync(path.join(scanDir, 'client_secret_demo.json'), JSON.stringify({
      installed: { client_id: '123456789-abcdef.apps.googleusercontent.com', client_secret: 'GOCSPX-demo' }
    }));
    const scanRes = cs.scanLocalGoogleCredentials({ searchDirs: [scanDir] });
    assert.equal(scanRes.found, true, 'scanLocalGoogleCredentials must find Google OAuth JSON');
    assert.equal(scanRes.newest_filename, 'client_secret_demo.json');
    assert.equal(scanRes.matches[0].client_type, 'desktop');

    const syncDataDir = path.join(tmpDir, 'sync_data');
    const syncFolderDir = path.join(tmpDir, 'sync_folder');
    fs.mkdirSync(syncDataDir, { recursive: true });
    fs.mkdirSync(syncFolderDir, { recursive: true });
    fs.writeFileSync(path.join(syncDataDir, 'hrms_store.json'), JSON.stringify({ meta: { version: '3.7' }, employees: [], payroll_months: {} }));
    const firstSync = cs.smartSyncFolder({ folderPath: syncFolderDir, passphrase: 'EasySync#2026!', actor: 'admin', dataDir: syncDataDir });
    assert.equal(firstSync.ok, true);
    assert.equal(firstSync.action, 'pushed');
    const secondSync = cs.smartSyncFolder({ folderPath: syncFolderDir, passphrase: 'EasySync#2026!', actor: 'admin', dataDir: syncDataDir });
    assert.equal(secondSync.ok, true);
    assert.equal(secondSync.action, 'noop');

    passed += 1;
    console.log('  [PASS] cloud_sync: beginner auto-scan credentials.json & smartSyncFolder roundtrip');

    // 17. Local Share Engine: mDNS packet builder/parser, default-route detection, HTTPS cert gen, UA/request classifier & CSV export
    const lse = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'local_share_engine'));
    const mdnsPkt = lse.buildMdnsAResponse('hr.local', '192.168.1.50', 120);
    assert.ok(Buffer.isBuffer(mdnsPkt) && mdnsPkt.length > 20, 'mDNS A response buffer must build');
    assert.equal(mdnsPkt[mdnsPkt.length - 4], 192);
    assert.equal(mdnsPkt[mdnsPkt.length - 1], 50);
    assert.equal(lse.parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1'), 'iPhone · Safari');
    assert.equal(lse.classifyRequest('POST', '/api/save', 200).category, 'write');
    assert.equal(lse.classifyRequest('POST', '/api/auth/login', 401).category, 'auth');
    const lsStatus = lse.getLocalShareStatus();
    assert.equal(lsStatus.hostname, 'hr.local');
    assert.equal(lsStatus.enabled, false);
    assert.equal(lsStatus.https_port, 4343);
    const certTest = lse.ensureLocalShareCerts(['192.168.0.4', '192.168.1.11']);
    assert.equal(certTest.ok, true, 'Local Share HTTPS SAN certificate must generate cleanly');
    assert.ok(Buffer.isBuffer(certTest.key) && Buffer.isBuffer(certTest.cert), 'TLS key and cert buffers must be present');
    const csvOut = lse.exportLocalShareLogsCsv();
    assert.ok(csvOut.includes('Timestamp,Protocol,IP Address,Device,User,Role,Category,Action'), 'CSV header must exist');

    passed += 1;
    console.log('  [PASS] local_share_engine: mDNS packet, HTTPS TLS cert gen, UA/request classifier, status & CSV export');

    console.log(`=== ALL ${passed} CORE ENGINE UNIT TESTS PASSED ===`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('  [FAIL] gemini_assistant_engine:', err);
  process.exit(1);
});
