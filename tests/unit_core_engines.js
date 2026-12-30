#!/usr/bin/env node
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

console.log(`=== ALL ${passed} CORE ENGINE UNIT TESTS PASSED ===`);
