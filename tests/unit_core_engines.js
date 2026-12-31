#!/usr/bin/env node
const cs = require('../app/lib/cloud_sync_engine');
const ebkn = require('../app/lib/ebkn_protocol');
const bio = require('../app/lib/biometric_engine');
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


test('ebkn_protocol: ADMS plain-text ATTLOG parser, command queue & FkWeb ack', () => {
  const rows = ebkn.parseAdmsAttlogText('101\t2026-12-31 09:30:12\t0\t1\n102\t2026-12-31 09:35:00\t1\t15');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].pin, '101');
  assert.equal(rows[0].timestamp, '2026-12-31 09:30:12');
  assert.equal(rows[1].in_out_mode, 1);

  const q = ebkn.queueDeviceCommand('102022030000365', 'GetAllGLog');
  assert.ok(q && q.id);
  const popped = ebkn.popDeviceCommand('102022030000365');
  assert.equal(popped.type, 'GetAllGLog');
  assert.equal(ebkn.popDeviceCommand('102022030000365'), null);

  const ack = ebkn.buildFkWebAck({ ok: true, pendingCmd: popped });
  assert.equal(ack.cmd, 'GET_LOG_DATA');
});

test('biometric_hub: manual punch CRUD, daily cell remarks, AI audit, export & attendance sync', () => {
  const bio = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'biometric_engine'));
  const sentinel = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'ai_sentinel_engine'));
  const ym = '2026-12';
  const mockStore = {
    meta: { active_company_id: 'cmp-test' },
    policies: { lates_per_half_day: 3, branches: [{ name: 'Tamluk', cap_enabled: true, extra_work_cap: 2 }] },
    employees: [
      { id: 'emp-1', code: 'EMP01', name: 'Arijit Sen', branch: 'Tamluk', status: 'active', base_gross: 18000, biometric_pin: '101' }
    ],
    biometric_devices: [
      { id: 'BIO-1', name: 'Secureye 224', branch: 'Tamluk', serial_number: '102022030000365', ip: '192.168.29.224', port: 5005, active: true, last_ping_ok: true }
    ],
    biometric_live_punches: [],
    payroll_months: {
      [ym]: {
        status: 'draft',
        calendar_days: 31,
        records: [
          { employee_id: 'emp-1', code: 'EMP01', name: 'Arijit Sen', branch: 'Tamluk', base_gross: 18000, present_from_system: 0, late_count: 0, cl_used: 0 }
        ]
      }
    }
  };

  // 1. Add Manual Punch (In + Out) & List
  const p1 = bio.addManualPunch(mockStore, { employee_id: 'emp-1', timestamp: '2026-12-05T09:15:00', in_out_mode: 0, remark: '=SUM(A1)', actor: 'admin' });
  assert.equal(p1.ok, true);
  const p2 = bio.addManualPunch(mockStore, { employee_id: 'emp-1', timestamp: '2026-12-05T18:10:00', in_out_mode: 1, remark: 'Evening out', actor: 'admin' });
  assert.equal(p2.ok, true);
  const listed = bio.listManagedPunches(mockStore, { month: ym });
  assert.equal(listed.length, 2);

  // 2. Edit & Delete Punch
  const edited = bio.editManagedPunch(mockStore, p2.punch.id, { remark: 'Updated checkout' }, 'admin');
  assert.equal(edited.ok, true);
  assert.equal(edited.punch.remark, 'Updated checkout');
  const p3 = bio.addManualPunch(mockStore, { employee_id: 'emp-1', timestamp: '2026-12-06T09:20:00', in_out_mode: 0, actor: 'admin' });
  assert.equal(p3.ok, true);
  const del = bio.deleteManagedPunch(mockStore, p3.punch.id);
  assert.equal(del.ok, true);

  // 3. Daily Cell Remark & Grid
  const rem = bio.saveDailyCellRemark(mockStore, { month: ym, employee_id: 'emp-1', date: '2026-12-05', remark: 'Client visit approved', status_override: 'P', actor: 'admin' });
  assert.equal(rem.ok, true);
  const grid = bio.getDailyRemarksGrid(mockStore, ym);
  assert.equal(grid.total_remarks, 1);
  assert.equal(grid.rows[0].present_days, 1);

  // 4. Export XLSX, CSV (formula injection guarded) & JSON
  const expXlsx = bio.exportBiometricPunches(mockStore, { month: ym, format: 'xlsx' });
  assert.ok(Buffer.isBuffer(expXlsx.buffer) && expXlsx.buffer.slice(0, 2).toString('utf8') === 'PK');
  const expCsv = bio.exportBiometricPunches(mockStore, { month: ym, format: 'csv' });
  assert.ok(expCsv.buffer.toString('utf8').includes("'=SUM(A1)"));
  const expJson = bio.exportBiometricPunches(mockStore, { month: ym, format: 'json' });
  assert.equal(JSON.parse(expJson.buffer.toString('utf8')).punches.length, 2);

  // 5. Biometric AI Audit & AI Sentinel integration
  const aiAudit = bio.runBiometricAiAudit(mockStore, { month: ym });
  assert.equal(aiAudit.ok, true);
  assert.equal(typeof aiAudit.score, 'number');
  const sent = sentinel.runSentinelScan(mockStore, { activeMonth: ym, recordLearning: false });
  assert.equal(sent.ok, true);

  // 6. Sync Preview & Sync to Attendance Management
  const prev = bio.buildAttendanceSyncPreview(mockStore, ym);
  assert.equal(prev.employees_needing_sync, 1);
  const synced = bio.syncBiometricToAttendance(mockStore, { month: ym, actor: 'admin' });
  assert.equal(synced.ok, true);
  assert.equal(synced.synced_employees, 1);
  assert.equal(mockStore.payroll_months[ym].records[0].present_from_system, 1);

  // 7. Locked month protection (409)
  mockStore.payroll_months[ym].status = 'locked';
  const lockedRes = bio.syncBiometricToAttendance(mockStore, { month: ym, actor: 'admin' });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.status, 409);
});

// 13. Secureye / EBKN FkWeb Binary Hybrid JSON, Bitmask io_mode, Zero-Padded PIN & Wire Response Headers
test('Secureye/EBKN FkWeb binary hybrid JSON, bitmask io_mode, zero-padded PIN & HTTP response headers', () => {
  const ebkn = require('../app/lib/ebkn_protocol');
  const bio = require('../app/lib/biometric_engine');

  // 1. 4-byte LE length prefix + UTF-8 JSON + trailing binary JPEG bytes
  const jsonObj = {
    user_id: '00000001',
    io_time: '20261230091522',
    io_mode: 33554432, // Check-Out (2 << 24)
    verify_mode: 1
  };
  const jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const lenPrefix = Buffer.alloc(4);
  lenPrefix.writeUInt32LE(jsonBuf.length, 0);
  const fakeJpegTail = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const hybridBuf = Buffer.concat([lenPrefix, jsonBuf, fakeJpegTail]);

  const parsed = ebkn.parseFkWebPayload(hybridBuf, {
    request_code: 'realtime_glog',
    dev_id: '102022030000365',
    trans_id: '7788'
  });
  assert.equal(parsed.device_sn, '102022030000365');
  assert.equal(parsed.punches.length, 1);
  assert.equal(parsed.punches[0].pin, '1');
  assert.equal(parsed.punches[0].in_out_mode, 1);
  assert.equal(parsed.punches[0].timestamp, '2026-12-30 09:15:22');

  // 2. Bitmask io_mode & zero-padded PIN helpers
  assert.equal(ebkn.decodeFkIoMode(16777216), 0);
  assert.equal(ebkn.decodeFkIoMode(33554432), 1);
  assert.equal(ebkn.decodeFkIoMode(50331648), 2);
  assert.equal(ebkn.normalizeBiometricPin('00000007'), '7');
  assert.equal(ebkn.normalizeBiometricPin('CNT-001'), 'CNT-001');

  // 3. Zero-padded PIN matches employee with biometric_pin: "1"
  const matchEmp = bio.buildEmployeeMatcher([
    { id: 'emp-1', code: 'CNT-001', name: 'Subha', biometric_pin: '1', status: 'active' }
  ]);
  assert.equal(matchEmp('00000001', '').emp?.id, 'emp-1');
  assert.equal(matchEmp('001', '').emp?.id, 'emp-1');

  // 4. Wire-exact FkWeb & FKDataHS102 HTTP responses
  const fkResp = ebkn.buildFkWebHttpResponse({
    ok: true,
    transId: '7788',
    pendingCmd: { id: '9901', type: 'GetAllGLog' }
  });
  assert.equal(fkResp.headers.response_code, 'OK');
  assert.equal(fkResp.headers.cmd_code, 'GET_LOG_DATA');
  assert.equal(fkResp.headers.Connection, 'close');
  assert.ok(fkResp.body.length > 4);
  assert.equal(fkResp.body.readUInt32LE(0), fkResp.body.length - 4);

  const hsResp = ebkn.buildFkWebHttpResponse({ ok: true, isHs102: true, requestCode: 'realtime_glog' });
  assert.equal(hsResp.headers['Content-Type'], 'text/plain');
  assert.equal(hsResp.body.toString('utf8'), 'result=OK');
});

// 14. FKAttend / Secureye S-FB4K Binary TCP Port 5005 Active Pull (packet framing + 12-byte bitpacked records + 0xff padding)
test('FKAttend / Secureye S-FB4K binary TCP 5005 framing, 12B bitpacked records & 1024B block parser', () => {
  const packFkDate = (y, mo, d, h, mi) => ((y & 0x0fff) | ((mo & 0x0f) << 12) | ((d & 0x1f) << 16) | ((h & 0x1f) << 21) | ((mi & 0x3f) << 26)) >>> 0;
  const makeRec12 = (empId, ioMode, verifyByte, y, mo, d, h, mi) => {
    const b = Buffer.alloc(12, 0);
    b[0] = 0x10 | (ioMode & 0x0f);
    b[1] = verifyByte;
    b.writeUInt32LE(empId, 4);
    b.writeUInt32LE(packFkDate(y, mo, d, h, mi), 8);
    return b;
  };

  // Verify 16-byte FKAttend request packet framing (0x55 0xaa + 12B payload + 2B LE byte-sum checksum)
  const pingPkt = ebkn.buildFkAttendPacket([1, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(pingPkt.length, 16);
  assert.equal(pingPkt[0], 0x55);
  assert.equal(pingPkt[1], 0xaa);
  assert.equal(pingPkt[2], 1);
  assert.equal(pingPkt[3], 0x80);
  assert.equal(pingPkt.readUInt16LE(14), (0x55 + 0xaa + 1 + 0x80) & 0xffff);

  // Verify 20-byte LFWViaDev request packet framing (0x55 0xaa + 14B payload + 2B LE byte-sum checksum + 2B LE seq)
  const lfwPkt = ebkn.buildLfwAttendPacket([1, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 1);
  assert.equal(lfwPkt.length, 20);
  assert.equal(lfwPkt[0], 0x55);
  assert.equal(lfwPkt[1], 0xaa);
  assert.equal(lfwPkt.readUInt16LE(18), 1);
  assert.equal(lfwPkt.readUInt16LE(16), (0x55 + 0xaa + 1 + 0x80 + 1) & 0xffff);

  // Verify 12-byte bitpacked record decoding & 0xff-padded 1024B block parsing
  const recA = makeRec12(1, 0, 33, 2026, 12, 31, 9, 30);
  const recB = makeRec12(42, 1, 35, 2026, 12, 31, 18, 15);
  const block1024 = Buffer.alloc(1024, 0xff);
  recA.copy(block1024, 0);
  recB.copy(block1024, 12);

  const parsed = ebkn.parseFkAttendRecordsBuffer(block1024, 2);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].pin, '1');
  assert.equal(parsed[0].timestamp, '2026-12-31 09:30:00');
  assert.equal(parsed[0].in_out_mode, 0);
  assert.equal(parsed[0].verify_mode, 'fingerprint');
  assert.equal(parsed[1].pin, '42');
  assert.equal(parsed[1].timestamp, '2026-12-31 18:15:00');
  assert.equal(parsed[1].in_out_mode, 1);
  assert.equal(parsed[1].verify_mode, 'card');
  assert.equal(typeof ebkn.pullViaFkAttendTcp, 'function');
});

// 15. Secureye S-FB4K / M61 LogClient XML (<DeviceSerialNo>, split <Year>..<Second>, <TransID> UploadedLog ACK, AdminLog ignore, IP fallback)
test('Secureye S-FB4K LogClient XML parser, UploadedLog TransID ACK, AdminLog filter & IP fallback', () => {
  const timeLogXml = '<?xml version="1.0"?><Message><TerminalType>M61</TerminalType><TerminalID>1</TerminalID><DeviceSerialNo>102022030000365</DeviceSerialNo><TransID>10661</TransID><Event>TimeLog</Event><Year>2026</Year><Month>12</Month><Day>31</Day><Hour>14</Hour><Minute>10</Minute><Second>36</Second><UserID>15</UserID><AttendStat>Duty Off</AttendStat><VerifMode>FP</VerifMode></Message>';
  const parsed = ebkn.parseEbknXmlMessage(timeLogXml);
  assert.equal(parsed.device_sn, '102022030000365');
  assert.equal(parsed.cmd, 'TimeLog');
  assert.equal(parsed.trans_id, '10661');
  assert.equal(parsed.firmware, 'M61');
  assert.equal(parsed.punches.length, 1);
  assert.equal(parsed.punches[0].pin, '15');
  assert.equal(parsed.punches[0].timestamp, '2026-12-31 14:10:36');
  assert.equal(parsed.punches[0].in_out_mode, 1);
  assert.equal(parsed.punches[0].verify_mode, 'FP');

  const ack = ebkn.buildEbknXmlAck('TimeLog', '102022030000365', true, '10661');
  assert.ok(ack.includes('<Request>UploadedLog</Request>'));
  assert.ok(ack.includes('<TransID>10661</TransID>'));
  assert.ok(ack.endsWith('\0'));

  const adminXml = '<?xml version="1.0"?><Message><TerminalType>M61</TerminalType><TerminalID>1</TerminalID><DeviceSerialNo>102022030000365</DeviceSerialNo><TransID>10662</TransID><Event>AdminLog</Event><Year>2026</Year><Month>12</Month><Day>31</Day><Hour>14</Hour><Minute>11</Minute><Second>00</Second><UserID>1</UserID></Message>';
  const adminParsed = ebkn.parseEbknXmlMessage(adminXml);
  assert.equal(adminParsed.cmd, 'AdminLog');
  assert.equal(adminParsed.punches.length, 0);

  // IP fallback when firmware omits <DeviceSerialNo> and only sends <TerminalID>1</TerminalID> + stale quarantine cleanup
  const mockStore = {
    employees: [{ id: 'emp-15', code: 'EMP15', name: 'Test User', branch: 'Tamluk', status: 'active', biometric_pin: '15' }],
    biometric_devices: [{ id: 'BIO-TAM-5511', name: 'Secureye 1', branch: 'Tamluk', serial_number: '102022030000365', ip: '192.168.29.224', port: 5005, active: true }],
    biometric_live_punches: [],
    biometric_pending_devices: [{ serial_number: '1', last_ip: '192.168.29.224', seen_count: 3 }]
  };
  const noSnXml = '<?xml version="1.0"?><Message><TerminalType>M61</TerminalType><TerminalID>1</TerminalID><TransID>10663</TransID><Event>TimeLog</Event><Year>2026</Year><Month>12</Month><Day>31</Day><Hour>9</Hour><Minute>5</Minute><Second>2</Second><UserID>15</UserID><AttendStat>Duty On</AttendStat><VerifMode>Face</VerifMode></Message>';
  const ev = ebkn.handleEbknEvent(mockStore, ebkn.parseEbknXmlMessage(noSnXml), { remoteIp: '::ffff:192.168.29.224', protocolOverride: 'ebkn_logclient' });
  assert.equal(ev.ok, true);
  assert.equal(ev.quarantined, false);
  assert.equal(ev.processed, 1);
  assert.equal(mockStore.biometric_pending_devices.length, 0);
  assert.equal(mockStore.biometric_live_punches.length, 1);
  assert.equal(mockStore.biometric_live_punches[0].date, '2026-12-31');
  assert.equal(mockStore.biometric_live_punches[0].time, '09:05');
  assert.equal(mockStore.biometric_live_punches[0].in_out_mode, 0);
});

// 16. Branch-Scoped Biometric PIN Mapping & Strict Branch-Isolated Punch Sync
test('Branch-scoped PIN uniqueness and strict branch-isolated biometric punch matching', () => {
  const store = {
    employees: [
      { id: 'emp-t1', code: 'TML-001', name: 'Tamluk Staff A', branch: 'Tamluk', department: 'Sales', status: 'active', biometric_pin: '' },
      { id: 'emp-t2', code: 'TML-002', name: 'Tamluk Staff B', branch: 'Tamluk', department: 'Sales', status: 'active', biometric_pin: '' },
      { id: 'emp-c1', code: 'CNT-001', name: 'Contai Staff A', branch: 'Contai', department: 'Service', status: 'active', biometric_pin: '' }
    ],
    biometric_devices: [
      { id: 'BIO-TAM-1', name: 'Tamluk Device', branch: 'Tamluk', serial_number: 'SN-TAMLUK-1', active: true },
      { id: 'BIO-CNT-1', name: 'Contai Device', branch: 'Contai', serial_number: 'SN-CONTAI-1', active: true }
    ],
    biometric_live_punches: [],
    policies: { branches: [{ name: 'Tamluk', sales_time: '09:45' }, { name: 'Contai', sales_time: '09:45' }] }
  };

  // Same PIN '15' across two different branches MUST succeed
  const mapOk = bio.updateEmployeePinMap(store, [
    { employee_id: 'emp-t1', biometric_pin: '15' },
    { employee_id: 'emp-c1', biometric_pin: '15' }
  ]);
  assert.equal(mapOk.ok, true);
  assert.equal(store.employees[0].biometric_pin, '15');
  assert.equal(store.employees[2].biometric_pin, '15');

  // Duplicate PIN '15' within the SAME branch MUST fail
  const mapDup = bio.updateEmployeePinMap(store, [
    { employee_id: 'emp-t2', biometric_pin: '15' }
  ]);
  assert.equal(mapDup.ok, false);
  assert.ok(/Duplicate biometric PIN/i.test(mapDup.error));

  // Punch from Tamluk device with PIN 15 MUST match ONLY Tamluk employee
  const pTam = bio.ingestLivePunch(store, {
    device_id: 'BIO-TAM-1', pin: '15', timestamp: '2026-12-31 09:30:00', in_out_mode: 0
  });
  assert.equal(pTam.ok, true);
  assert.equal(pTam.punch.employee_id, 'emp-t1');
  assert.equal(pTam.punch.branch, 'Tamluk');

  // Punch from Contai device with same PIN 15 at same time MUST match Contai employee (not debounced by Tamluk)
  const pCnt = bio.ingestLivePunch(store, {
    device_id: 'BIO-CNT-1', pin: '15', timestamp: '2026-12-31 09:30:05', in_out_mode: 0
  });
  assert.equal(pCnt.ok, true);
  assert.equal(pCnt.punch.employee_id, 'emp-c1');
  assert.equal(pCnt.punch.branch, 'Contai');

  // Punch from Tamluk device with PIN 99 (unmapped in Tamluk even if mapped elsewhere) MUST NOT match Contai
  bio.updateEmployeePinMap(store, [{ employee_id: 'emp-c1', biometric_pin: '99' }]);
  const pUnmapped = bio.ingestLivePunch(store, {
    device_id: 'BIO-TAM-1', pin: '99', timestamp: '2026-12-31 09:35:00', in_out_mode: 0
  });
  assert.equal(pUnmapped.ok, true);
  assert.equal(pUnmapped.punch.employee_id, null);
  const unmappedList = bio.getUnmappedLivePins(store);
  assert.equal(unmappedList.length, 1);
  assert.equal(unmappedList[0].pin, '99');
  assert.equal(unmappedList[0].branch, 'Tamluk');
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

// 18. First-In / Last-Out Summary (Daywise / Datewise / Monthwise / All) & Individual Punch Finder
test('Biometric First-In/Last-Out summary (Daywise/Datewise/Monthwise/All), Individual Punch Finder & Export', () => {
  const store = {
    employees: [
      { id: 'emp-1', code: 'TML-001', name: 'Subhabrata Maity', branch: 'Tamluk', department: 'Sales', status: 'active', biometric_pin: '15' },
      { id: 'emp-2', code: 'CNT-001', name: 'Aditya Manna', branch: 'Contai', department: 'Service', status: 'active', biometric_pin: '15' }
    ],
    biometric_devices: [
      { id: 'DEV-T', name: 'Secureye Tamluk', branch: 'Tamluk' },
      { id: 'DEV-C', name: 'Secureye Contai', branch: 'Contai' }
    ],
    biometric_live_punches: [
      // 4 punches for emp-1 on 2026-12-30 -> 1st=09:30 IN, Last=18:20 OUT (08:50)
      { id: 'p1', device_id: 'DEV-T', branch: 'Tamluk', pin: '15', employee_id: 'emp-1', date: '2026-12-30', time: '09:30', ts: '2026-12-30T09:30:00Z', in_out_mode: 0 },
      { id: 'p2', device_id: 'DEV-T', branch: 'Tamluk', pin: '15', employee_id: 'emp-1', date: '2026-12-30', time: '13:15', ts: '2026-12-30T13:15:00Z', in_out_mode: 1 },
      { id: 'p3', device_id: 'DEV-T', branch: 'Tamluk', pin: '15', employee_id: 'emp-1', date: '2026-12-30', time: '14:00', ts: '2026-12-30T14:00:00Z', in_out_mode: 0 },
      { id: 'p4', device_id: 'DEV-T', branch: 'Tamluk', pin: '15', employee_id: 'emp-1', date: '2026-12-30', time: '18:20', ts: '2026-12-30T18:20:00Z', in_out_mode: 1 },
      // Single punch for emp-1 on 2026-12-31
      { id: 'p5', device_id: 'DEV-T', branch: 'Tamluk', pin: '15', employee_id: 'emp-1', date: '2026-12-31', time: '10:15', ts: '2026-12-31T10:15:00Z', in_out_mode: 0 },
      // Previous month punch for emp-2 on 2026-11-28
      { id: 'p6', device_id: 'DEV-C', branch: 'Contai', pin: '15', employee_id: 'emp-2', date: '2026-11-28', time: '09:40', ts: '2026-11-28T09:40:00Z', in_out_mode: 0 },
      { id: 'p7', device_id: 'DEV-C', branch: 'Contai', pin: '15', employee_id: 'emp-2', date: '2026-11-28', time: '17:40', ts: '2026-11-28T17:40:00Z', in_out_mode: 1 }
    ],
    policies: { branches: [{ name: 'Tamluk', sales_time: '09:45' }, { name: 'Contai', service_time: '10:00' }] }
  };

  // Daywise check (2026-12-30)
  const dayRes = bio.buildFirstInLastOutSummary(store, { mode: 'daywise', date: '2026-12-30' });
  assert.equal(dayRes.rows.length, 1);
  assert.equal(dayRes.rows[0].first_in, '09:30');
  assert.equal(dayRes.rows[0].last_out, '18:20');
  assert.equal(dayRes.rows[0].duration_hhmm, '08:50');
  assert.equal(dayRes.rows[0].punch_count, 4);
  assert.equal(dayRes.rows[0].single_punch, false);

  // Monthwise check (2026-12)
  const monRes = bio.buildFirstInLastOutSummary(store, { mode: 'monthwise', month: '2026-12' });
  assert.equal(monRes.rows.length, 2);
  assert.equal(monRes.summary.single_punch_count, 1);

  // All history check (spans Nov + Dec)
  const allRes = bio.buildFirstInLastOutSummary(store, { mode: 'all' });
  assert.equal(allRes.rows.length, 3);
  assert.equal(allRes.monthly_rollup.length, 2);

  // Individual Punch Finder
  const indRes = bio.getIndividualPunchDetails(store, { employeeId: 'emp-1', mode: 'datewise', fromDate: '2026-12-30', toDate: '2026-12-31' });
  assert.equal(indRes.employee.name, 'Subhabrata Maity');
  assert.equal(indRes.kpis.days_present, 2);
  assert.equal(indRes.kpis.total_punches, 5);
  assert.equal(indRes.kpis.single_punch_days, 1);
  assert.equal(indRes.kpis.total_work_hhmm, '08:50');

  // Export CSV & XLSX
  const csvExp = bio.exportFirstInLastOutReport(store, { format: 'csv', employeeId: 'emp-1', mode: 'monthwise', month: '2026-12' });
  assert.ok(csvExp.buffer.toString('utf8').includes('1st Punch (Check-In)'));
  assert.ok(csvExp.buffer.toString('utf8').includes('09:30'));
  assert.ok(csvExp.buffer.toString('utf8').includes('18:20'));
  const xlsxExp = bio.exportFirstInLastOutReport(store, { format: 'xlsx', mode: 'all' });
  assert.ok(xlsxExp.buffer.length > 200);
});

// 19. FkWeb GET_LOG_DATA send_cmd_result BIN_1 binary log array decoding & begin_time/end_time command params
test('FkWeb GET_LOG_DATA send_cmd_result BIN_1 binary array decoding & date-range params', () => {
  const packFkDate = (y, mo, d, h, mi) => ((y & 0x0fff) | ((mo & 0x0f) << 12) | ((d & 0x1f) << 16) | ((h & 0x1f) << 21) | ((mi & 0x3f) << 26)) >>> 0;
  const makeRec12 = (empId, ioMode, verifyByte, y, mo, d, h, mi) => {
    const b = Buffer.alloc(12, 0);
    b[0] = 0x10 | (ioMode & 0x0f);
    b[1] = verifyByte;
    b.writeUInt32LE(empId, 4);
    b.writeUInt32LE(packFkDate(y, mo, d, h, mi), 8);
    return b;
  };

  // 1. Verify queueDeviceCommand + buildFkWebHttpResponse embeds begin_time / end_time
  const queued = ebkn.queueDeviceCommand('102022030000365', 'GetAllGLog', {
    begin_time: '20261201000000',
    end_time: '20261231235959'
  });
  const popped = ebkn.popDeviceCommand('102022030000365');
  assert.equal(popped.id, queued.id);
  const httpResp = ebkn.buildFkWebHttpResponse({ ok: true, transId: '501', pendingCmd: popped });
  assert.equal(httpResp.headers.cmd_code, 'GET_LOG_DATA');
  const paramLen = httpResp.body.readUInt32LE(0);
  const paramJson = JSON.parse(httpResp.body.subarray(4, 4 + paramLen).toString('utf8'));
  assert.equal(paramJson.begin_time, '20261201000000');
  assert.equal(paramJson.end_time, '20261231235959');

  // 2. Verify send_cmd_result hybrid payload with BIN_1 12-byte bitpacked records
  const metaJson = Buffer.from(JSON.stringify({
    log_count: 2,
    one_log_size: 12,
    log_array: 'BIN_1'
  }), 'utf8');
  const metaLen = Buffer.alloc(4);
  metaLen.writeUInt32LE(metaJson.length, 0);
  const bin1Payload = Buffer.concat([
    makeRec12(15, 0, 33, 2026, 12, 10, 9, 15),
    makeRec12(15, 1, 33, 2026, 12, 10, 18, 5)
  ]);
  const bin1Len = Buffer.alloc(4);
  bin1Len.writeUInt32LE(bin1Payload.length, 0);
  const wireBuf = Buffer.concat([metaLen, metaJson, bin1Len, bin1Payload]);

  const parsed = ebkn.parseFkWebPayload(wireBuf, {
    request_code: 'send_cmd_result',
    dev_id: '102022030000365',
    trans_id: popped.id
  });
  assert.equal(parsed.device_sn, '102022030000365');
  assert.equal(parsed.cmd, 'send_cmd_result');
  assert.equal(parsed.punches.length, 2);
  assert.equal(parsed.punches[0].pin, '15');
  assert.equal(parsed.punches[0].timestamp, '2026-12-10 09:15:00');
  assert.equal(parsed.punches[0].in_out_mode, 0);
  assert.equal(parsed.punches[1].pin, '15');
  assert.equal(parsed.punches[1].timestamp, '2026-12-10 18:05:00');
  assert.equal(parsed.punches[1].in_out_mode, 1);
});

// 20. S-FB4K USB U-Disk GLOG_*.txt / attlog.dat Importer, Branch-Isolated Deduplication & SBXPC Fast-Path
test('S-FB4K USB GLOG_*.txt / attlog.dat parser, branch-isolated history importer & SBXPC diagnostics', () => {
  // 1. Headered Secureye S-FB4K / Realand USB GLOG_001.txt
  const usbGlog = [
    'No\tTMNo\tEnNo\tName\tGMNo\tMode\tIn/Out\tAntipass\tProxyWork\tDateTime',
    '1\t1\t00000015\tSubhabrata\t1\tFP\tIn\t0\t0\t2026/12/28 09:32:10',
    '2\t1\t00000015\tSubhabrata\t1\tFP\tOut\t0\t0\t2026/12/28 18:25:44',
    '3\t1\t00000099\tUnknown\t1\tFace\tIn\t0\t0\t2026/12/29 09:40:00'
  ].join('\n');
  const parsedUsb = bio.parseSfb4kUsbGlogText(usbGlog);
  assert.equal(parsedUsb.format, 'sfb4k_usb_glog');
  assert.equal(parsedUsb.punches.length, 3);
  assert.equal(parsedUsb.punches[0].pin, '15');
  assert.equal(parsedUsb.punches[0].timestamp, '2026-12-28 09:32:10');
  assert.equal(parsedUsb.punches[1].in_out_mode, 1);

  // 2. Headerless ZKTeco attlog.dat
  const attlog = '15\t2026-12-30 09:15:00\t0\t1\t0\t0\n15\t2026-12-30 18:00:00\t1\t1\t0\t0\n';
  const parsedDat = bio.parseSfb4kUsbGlogText(attlog);
  assert.equal(parsedDat.punches.length, 2);
  assert.equal(parsedDat.punches[0].pin, '15');

  // 3. Branch-isolated ingestion + deduplication + datewise filter
  const store = {
    employees: [
      { id: 'emp-t15', code: 'TML-015', name: 'Tamluk Staff', branch: 'Tamluk', department: 'Sales', status: 'active', biometric_pin: '15' },
      { id: 'emp-c15', code: 'CNT-015', name: 'Contai Staff', branch: 'Contai', department: 'Service', status: 'active', biometric_pin: '15' }
    ],
    biometric_devices: [
      { id: 'BIO-TAM-224', name: 'Secureye 224', branch: 'Tamluk', protocol: 'sbxpc_sfb4k', model: 'S-FB4K', serial_number: '102022030000365', ip: '192.168.29.224', port: 5005, active: true }
    ],
    biometric_live_punches: [],
    policies: { branches: [{ name: 'Tamluk', sales_time: '09:45' }] }
  };

  const ing1 = bio.parseAndIngestBiometricHistoryFile(store, {
    buffer: Buffer.from(usbGlog, 'utf8'),
    filename: 'GLOG_001.txt',
    device_id: 'BIO-TAM-224',
    mode: 'datewise',
    from_date: '2026-12-28',
    to_date: '2026-12-28'
  });
  assert.equal(ing1.ok, true);
  assert.equal(ing1.imported, 2);
  assert.equal(ing1.matched_punches, 2);
  assert.equal(ing1.filtered_out, 1);
  assert.equal(store.biometric_live_punches.every((p) => p.employee_id === 'emp-t15'), true);

  // Re-importing same file skips duplicates
  const ing2 = bio.parseAndIngestBiometricHistoryFile(store, {
    buffer: Buffer.from(usbGlog, 'utf8'),
    filename: 'GLOG_001.txt',
    device_id: 'BIO-TAM-224',
    mode: 'all'
  });
  assert.equal(ing2.ok, true);
  assert.equal(ing2.imported, 1);
  assert.equal(ing2.duplicates_skipped, 2);
  assert.equal(ing2.unmapped_punches, 1);

  // Verify Windows bridge scripts exist on disk
  assert.equal(fs.existsSync(path.join(PAYROLL_ROOT, 'scripts', 'sbxpc_bridge.ps1')), true);
  assert.equal(fs.existsSync(path.join(PAYROLL_ROOT, 'scripts', 'Run_SBXPC_LAN_Pull.bat')), true);
});

test('ONtime multi-department monthly matrix parser: auto month/branch, repeated headers, branch isolation & zero 300-row truncation', () => {
  const bio = require(path.join(PAYROLL_ROOT, 'app/lib/biometric_engine'));
  const store = {
    policies: { branches: ['Tamluk', 'Contai'] },
    biometric_devices: [
      { id: 'BIO-TAM-1', name: 'Tamluk Main', branch: 'Tamluk', active: true }
    ],
    employees: [
      { id: 'emp-c1', code: 'CNT-003', name: 'Dipak Das', branch: 'Contai', biometric_pin: '' },
      { id: 'emp-c2', code: 'CNT-010', name: 'Kishalay Bhunia', branch: 'Contai', biometric_pin: '' },
      { id: 'emp-t12', code: 'TML-063', name: 'Shuvasis Sau', branch: 'Tamluk', biometric_pin: '12' }
    ],
    biometric_live_punches: []
  };

  // Simulate ONtime multi-department export with 11 employees x 31 days (>300 daily rows), repeated headers, WO-I, and footer
  const dayNums = Array.from({ length: 31 }, (_, i) => String(i + 1)).join(',');
  const dayCells = Array.from({ length: 31 }, (_, i) => (i % 7 === 0 ? 'WO-I' : '09:45 - 19:15')).join(',');
  const csvLines = [
    'Monthly Attendance Report with (In/Out) Time For the Month of : December-2026',
    'Company Name : BINDUBALA CONTAI',
    'Department : BOTH',
    `Emp Code,Emp Name,${dayNums}`,
    `10,DIPAK DAS,${dayCells}`,
    'Department : SALES',
    `Emp Code,Emp Name,${dayNums}`,
    `12,ADITYA MANNA,${dayCells}`,
    `5,KISHALAY BHUNIA,${dayCells}`,
    ...Array.from({ length: 8 }, (_, idx) => `${20 + idx},STAFF ${idx + 1},${dayCells}`),
    'Generated By : ONtime (Secureye),Page 1 of 1'
  ].join('\n');

  const autoRes = bio.parseBiometricExcelAuto({
    buffer: Buffer.from(csvLines, 'utf8'),
    filename: 'Contai Dec 2026.csv',
    store
  });
  assert.equal(autoRes.ok, true);
  assert.equal(autoRes.detected_layout, 'monthly_matrix');
  assert.equal(autoRes.detected_month, '2026-12');
  assert.equal(autoRes.detected_branch, 'Contai');
  assert.equal(autoRes.all_daily_summary.length, 11 * 31); // 341 > 300, zero truncation!

  // Ensure PIN 10 "DIPAK DAS" matched Dipak Das (exact_name), NOT CNT-010 Kishalay Bhunia (code_suffix)
  const dipakRow = autoRes.all_daily_summary.find((d) => d.raw_pin === '10');
  assert.equal(dipakRow.employee_id, 'emp-c1');
  assert.equal(dipakRow.name, 'Dipak Das');

  // Ensure PIN 12 "ADITYA MANNA" in Contai did NOT cross-branch collide with Tamluk PIN 12 Shuvasis Sau
  const adityaRow = autoRes.all_daily_summary.find((d) => d.raw_pin === '12');
  assert.equal(adityaRow.employee_id, null);

  // Full history ingestion should import all punches (>300 daily rows = 11 * 26 * 2 = 572 punches)
  const histRes = bio.parseAndIngestBiometricHistoryFile(store, {
    buffer: Buffer.from(csvLines, 'utf8'),
    filename: 'Contai Dec 2026.csv',
    device_id: 'ALL',
    branch: 'AUTO',
    mode: 'all'
  });
  assert.equal(histRes.ok, true);
  assert.equal(histRes.detected_month, '2026-12');
  assert.equal(histRes.detected_branch, 'Contai');
  assert.equal(histRes.employees_count, 11);
  assert.equal(histRes.imported, 11 * 26 * 2);
});

console.log(`=== ALL ${passed} CORE ENGINE UNIT TESTS PASSED ===`);
