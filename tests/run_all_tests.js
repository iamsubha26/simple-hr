#!/usr/bin/env node
'use strict';

// HRMS v2.0 Enterprise Edition — Comprehensive Phase 1–5 Automated Test & QA/QC Verification Suite
// Zero external dependencies; tests Unit Logic, Compliance Exporters, PDFs, Ops & In-Process HTTP API Security.

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');

const PAYROLL_ROOT = path.resolve(__dirname, '..');
const security = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'security'));
const db = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'db'));
const statutory = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'statutory_engine'));
const exporters = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'exporters'));
const operations = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'operations'));
const pdfMod = require(path.join(PAYROLL_ROOT, 'app', 'payslip_pdf'));
const { server } = require(path.join(PAYROLL_ROOT, 'app', 'server'));

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, error: err.message });
    console.error(`  [FAIL] ${name}: ${err.message}`);
  }
}

// In-process HTTP invocation against server.emit('request', req, res) (works offline in sandbox)
function invokeServer({ method = 'GET', path: reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = reqPath;
    req.headers = {};
    for (const [k, v] of Object.entries(headers)) req.headers[k.toLowerCase()] = v;
    req.socket = { remoteAddress: '127.0.0.1' };
    req.destroy = () => {};

    const resHeaders = {};
    const chunks = [];
    let statusCode = 200;

    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          resHeaders[k.toLowerCase()] = v;
        }
      },
      setHeader(k, v) { resHeaders[k.toLowerCase()] = v; },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
        resolve({ status: statusCode, headers: resHeaders, body: buf, text: buf.toString('utf8'), json });
      }
    };

    try {
      server.emit('request', req, res);
      setImmediate(() => {
        if (body !== null && body !== undefined) {
          const payload = typeof body === 'string' ? body : JSON.stringify(body);
          req.emit('data', Buffer.from(payload));
        }
        req.emit('end');
      });
    } catch (err) {
      reject(err);
    }
  });
}

(async () => {
  console.log('=== HRMS v2.0 Phase 1–5 Automated Verification Suite ===\n');

  // ---------- PHASE 1: SECURITY, RBAC, PII ENCRYPTION, AUDIT & BACKUPS ----------
  console.log('[Phase 1] Core Security, RBAC, PII Vault & ACID Persistence');
  await test('scrypt password hashing & verification', () => {
    const h = security.hashPassword('Secret@2026');
    assert.equal(security.verifyPassword('Secret@2026', h), true);
    assert.equal(security.verifyPassword('WrongPass', h), false);
  });

  await test('5-role RBAC permission matrix enforcement', () => {
    assert.equal(security.hasPermission('super_admin', 'manage_users'), true);
    assert.equal(security.hasPermission('super_admin', 'reopen_payroll'), true);
    assert.equal(security.hasPermission('hr_manager', 'reopen_payroll'), false);
    assert.equal(security.hasPermission('hr_manager', 'edit_employees'), true);
    assert.equal(security.hasPermission('auditor', 'view_audit'), true);
    assert.equal(security.hasPermission('auditor', 'edit_employees'), false);
    assert.equal(security.hasPermission('ess', 'view_all'), false);
    assert.equal(security.hasPermission('ess', 'view_self'), true);
  });

  await test('AES-256-GCM PII encrypt/decrypt & masking', () => {
    const plain = '45238490160';
    const enc = security.encryptPII(plain);
    assert.ok(enc !== plain && enc.includes(':'));
    assert.equal(security.decryptPII(enc), plain);
    const masked = security.maskPII(plain);
    assert.ok(masked.endsWith('0160') && masked !== plain);
  });

  await test('Session creation, cookie parsing & CSRF validation', () => {
    const { session, cookieHeader } = security.createSession({ username: 'admin', role: 'super_admin', display_name: 'Admin' });
    assert.ok(cookieHeader.includes('HttpOnly') && cookieHeader.includes('SameSite=Strict'));
    const cookieVal = cookieHeader.split(';')[0];
    const parsed = security.getSessionFromRequest({ headers: { cookie: cookieVal } });
    assert.equal(parsed.user.username, 'admin');
    assert.equal(security.verifyCsrf({ headers: { 'x-csrf-token': session.csrfToken } }, parsed), true);
    assert.equal(security.verifyCsrf({ headers: { 'x-csrf-token': 'wrong' } }, parsed), false);
  });

  await test('Store loads cleanly with 66 employees & 11+ months', () => {
    const store = db.readRawStore();
    assert.ok(Array.isArray(store.employees) && store.employees.length >= 60);
    assert.ok(Object.keys(store.payroll_months || {}).length >= 11);
  });

  // ---------- PHASE 2: 2026 INDIAN STATUTORY ENGINE & EXPORTERS ----------
  console.log('\n[Phase 2] 2026 Indian Statutory Compliance, TDS, FnF & Exporters');
  await test('Dual effective-dated EPFO ceiling (₹15k ≤16 Sep 2026 vs ₹25k ≥17 Sep 2026)', () => {
    const rAug = statutory.getEpfoRuleForMonth('2026-08');
    const rOct = statutory.getEpfoRuleForMonth('2026-10');
    assert.equal(rAug.wage_ceiling, 15000);
    assert.equal(rOct.wage_ceiling, 25000);
    const pfAug = statutory.computeEpfoBreakdown(22000, '2026-08', true);
    const pfOct = statutory.computeEpfoBreakdown(22000, '2026-10', true);
    assert.equal(pfAug.epf_emp, 1800); // 12% of 15k
    assert.equal(pfOct.epf_emp, 2640); // 12% of 22k
  });

  await test('ESIC 6-month contribution lock & upward rupee rounding', () => {
    const e1 = statutory.computeEsicBreakdown(18000, 18000, { esi_enabled: true }, '2026-11');
    assert.equal(e1.eligible, true);
    assert.equal(e1.esi_emp, Math.ceil(18000 * 0.0075)); // 135
    assert.equal(e1.esi_org, Math.ceil(18000 * 0.0325)); // 585
    const eLocked = statutory.computeEsicBreakdown(23000, 23000, { esi_enabled: true, esi_period_locked: '2026-H2 (Oct-Mar)' }, '2026-11');
    assert.equal(eLocked.eligible, true);
    assert.equal(eLocked.locked_in_period, true);
  });

  await test('West Bengal P.Tax Form III slabs', () => {
    assert.equal(statutory.calcWBPtax(10000), 0);
    assert.equal(statutory.calcWBPtax(12000), 110);
    assert.equal(statutory.calcWBPtax(18000), 130);
    assert.equal(statutory.calcWBPtax(30000), 150);
    assert.equal(statutory.calcWBPtax(45000), 200);
  });

  await test('50% Labour Code Wage-Floor validator', () => {
    const ok = statutory.checkLabourCodeWageFloor(20000, 12000);
    assert.equal(ok.compliant, true);
    const bad = statutory.checkLabourCodeWageFloor(20000, 8000);
    assert.equal(bad.compliant, false);
  });

  await test('Income-tax Act 2025 Sec 392(1) TDS New Regime (87A Rebate & Marginal Relief)', () => {
    const tZero = statutory.computeAnnualIncomeTax({ annualGross: 1275000, regime: 'new' });
    assert.equal(tZero.taxable_income, 1200000);
    assert.equal(tZero.annual_tax, 0);
    const tMarg = statutory.computeAnnualIncomeTax({ annualGross: 1285000, regime: 'new' });
    assert.equal(tMarg.annual_tax, 10400);
    const tHigh = statutory.computeAnnualIncomeTax({ annualGross: 2000000, regime: 'new' });
    assert.ok(tHigh.annual_tax > 150000 && tHigh.monthly_tds > 12000);
  });

  await test('Gratuity (15/26, ₹20L cap) & 2-Working-Day FnF Settlement', () => {
    const g = statutory.computeGratuity({ lastDrawnMonthlyWages: 26000, doj: '2020-01-01', dol: '2026-08-01' });
    assert.equal(g.eligible, true);
    assert.equal(g.rounded_years, 7);
    assert.equal(g.amount, 105000);
    const fnf = statutory.computeFnfSettlement({
      employee: { id: 'emp-t', name: 'Test Staff', code: 'T-1', base_gross: 26000, doj: '2020-01-01', balance_cl: 4 },
      dol: '2026-11-10',
      workedDaysInExitMonth: 10,
      calDaysInExitMonth: 30
    });
    assert.equal(fnf.due_by_date, '2026-11-12');
    assert.equal(fnf.gratuity_amount, 52500);
    assert.equal(fnf.net_payable, 64634);
  });

  await test('Binary-search Reverse CTC never exceeds fixed band', () => {
    const rev = statutory.solveReverseCTCServer(20000, { pf_enabled: true, esi_enabled: true, ptax_enabled: true }, {}, '2026-11');
    assert.ok(rev.total_ctc <= 20000, `Expected <=20000, got ${rev.total_ctc}`);
    assert.ok(rev.total_ctc >= 19980, `Expected close to 20000, got ${rev.total_ctc}`);
    assert.ok(rev.gross > 0 && rev.net_pay > 0);
  });

  await test('Compliance Exporters: EPFO ECR #~#, ESIC .xls, WB Form III, Bank CSV, Balanced GL & ZIP', () => {
    const store = db.readRawStore();
    const ym = '2026-11';
    const ecr = exporters.generateEpfoEcr(store, ym);
    assert.equal(ecr.ok, true);
    const ecrLines = ecr.content.split('\n').filter(Boolean);
    if (ecrLines.length > 0) {
      assert.equal(ecrLines[0].split('#~#').length, 11, 'ECR must have exactly 11 #~# columns');
    }
    const esic = exporters.generateEsicMcXls(store, ym);
    assert.equal(esic.ok, true);
    assert.ok(esic.content.includes('IP Number'));
    const ptax = exporters.generateWBPtaxFormIII(store, ym);
    assert.equal(ptax.ok, true);
    const bank = exporters.generateBankPayoutFile(store, ym, 'hdfc');
    assert.equal(bank.ok, true);
    const gl = exporters.generateAccountingGLJournal(store, ym);
    assert.equal(gl.ok, true);
    assert.equal(gl.summary.total_debit, gl.summary.total_credit, 'GL Journal Debit must equal Credit');
    const zip = exporters.buildZipBuffer([{ name: 'test.txt', data: 'HRMS v2.0 ZIP CRC32 Check' }]);
    assert.equal(zip.slice(0, 4).toString('hex'), '504b0304', 'Valid ZIP PK header');
  });

  await test('PDF Generators: Payslip, Form 130 (Form 16) & FnF Settlement', () => {
    const store = db.readRawStore();
    const ym = '2026-11';
    const mobj = store.payroll_months[ym];
    const rec = mobj.records[0];
    const emp = store.employees.find((e) => e.id === rec.employee_id);
    const pBuf = pdfMod.generatePayslipPDF({ record: rec, employee: emp, monthObj: mobj, ym, policies: store.policies });
    assert.equal(pBuf.slice(0, 5).toString('ascii'), '%PDF-');
    const tds = statutory.computeAnnualIncomeTax({ annualGross: emp.base_gross * 12, regime: 'new' });
    const f130 = pdfMod.generateForm130PDF({ employee: emp, taxYear: 'Tax Year 2026-27', taxSummary: tds });
    assert.equal(f130.slice(0, 5).toString('ascii'), '%PDF-');
    const fnf = statutory.computeFnfSettlement({ employee: emp, dol: '2026-11-20', workedDaysInExitMonth: 20 });
    const fnfBuf = pdfMod.generateFnfPDF({ fnf });
    assert.equal(fnfBuf.slice(0, 5).toString('ascii'), '%PDF-');
  });

  // ---------- PHASE 4: PRE-RUN CHECKLIST, BANK UTR & ALERTS ----------
  console.log('\n[Phase 4] Pre-Run Checklist & Bank UTR Reconciliation');

  await test('Pre-Run Checklist, Bank UTR Bidirectional Matcher & Statutory Alerts', () => {
    const store = db.readRawStore();
    const chk = operations.runPrePayrollChecklist(store, '2026-11');
    assert.equal(chk.ok, true);
    assert.ok(Array.isArray(chk.checks) && chk.checks.length >= 6);
    const rec0 = store.payroll_months['2026-11'].records[0];
    const emp0 = store.employees.find((e) => e.id === rec0.employee_id);
    const csv = `Code,Account,Amount,UTR\n${emp0.code},${emp0.bank_account || ''},${rec0.in_hand_bank},UTR2026TEST001`;
    const match = operations.reconcileBankConfirmationCsv(store, '2026-11', csv);
    assert.equal(match.matched_count, 1);
    const alerts = operations.getStatutoryAlerts(store, '2026-11-12');
    assert.ok(Array.isArray(alerts));
  });

  // ---------- PHASE 5: HTTP SERVER SECURITY, RBAC, CSRF & ENDPOINTS ----------
  console.log('\n[Phase 5] HTTP Server Integration (Auth, RBAC, CSRF, PII Audit, Exports & Backups)');
  await test('Unauthenticated /api/store returns 401 + Security Headers', async () => {
    const r = await invokeServer({ path: '/api/store' });
    assert.equal(r.status, 401);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'DENY');
    assert.ok(r.headers['content-security-policy']);
  });

  let adminCookie = '';
  let adminCsrf = '';
  await test('Super Admin login issues HttpOnly cookie + CSRF token', async () => {
    const r = await invokeServer({
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'Content-Type': 'application/json' },
      body: { username: 'admin', password: 'Admin@2026' }
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    adminCsrf = r.json.csrfToken;
    const sc = String(r.headers['set-cookie'] || '');
    assert.ok(sc.includes('HttpOnly') && sc.includes('SameSite=Strict'));
    adminCookie = sc.split(';')[0];
  });

  await test('State-changing POST without X-CSRF-Token is blocked with 403', async () => {
    const r = await invokeServer({
      method: 'POST',
      path: '/api/backups/create',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: { label: 'should_fail' }
    });
    assert.equal(r.status, 403);
  });

  await test('Auditor RBAC blocks writes (403) but allows Audit Log read (200)', async () => {
    const login = await invokeServer({
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'Content-Type': 'application/json' },
      body: { username: 'auditor', password: 'Audit@2026' }
    });
    assert.equal(login.status, 200);
    const aCookie = String(login.headers['set-cookie'] || '').split(';')[0];
    const aCsrf = login.json.csrfToken;
    const auditRes = await invokeServer({ path: '/api/audit', headers: { Cookie: aCookie } });
    assert.equal(auditRes.status, 200);
    const writeRes = await invokeServer({
      method: 'POST',
      path: '/api/save',
      headers: { 'Content-Type': 'application/json', Cookie: aCookie, 'X-CSRF-Token': aCsrf },
      body: { store: { employees: [] } }
    });
    assert.equal(writeRes.status, 403);
  });

  await test('Audited PII reveal returns decrypted fields & logs to Audit Trail', async () => {
    const storeRes = await invokeServer({ path: '/api/store', headers: { Cookie: adminCookie } });
    assert.equal(storeRes.status, 200);
    const empId = storeRes.json.store.employees[0].id;
    const piiRes = await invokeServer({ path: `/api/pii/reveal/${empId}`, headers: { Cookie: adminCookie } });
    assert.equal(piiRes.status, 200);
    assert.equal(piiRes.json.ok, true);
    const auditRes = await invokeServer({ path: '/api/audit?limit=10', headers: { Cookie: adminCookie } });
    assert.ok(auditRes.json.logs.some((l) => l.action === 'pii_revealed' && l.entity_id === empId));
  });

  await test('Compliance ZIP Pack, Alerts & Form 130 PDF download over HTTP', async () => {
    const alertsRes = await invokeServer({ path: '/api/alerts', headers: { Cookie: adminCookie } });
    assert.equal(alertsRes.status, 200);
    assert.equal(alertsRes.json.ok, true);
    const zipRes = await invokeServer({ path: '/api/exports/pack/2026-11', headers: { Cookie: adminCookie } });
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.body.slice(0, 4).toString('hex'), '504b0304');
    const empId = db.readRawStore().employees[0].id;
    const f130Res = await invokeServer({ path: `/api/tds/form130-pdf/${empId}`, headers: { Cookie: adminCookie } });
    assert.equal(f130Res.status, 200);
    assert.equal(f130Res.body.slice(0, 5).toString('ascii'), '%PDF-');
  });

  await test('Manual Backup creation with CSRF succeeds strictly inside external SSD', async () => {
    const bRes = await invokeServer({
      method: 'POST',
      path: '/api/backups/create',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
      body: { label: 'qa_verify' }
    });
    assert.equal(bRes.status, 200);
    assert.equal(bRes.json.ok, true);
    assert.ok(fs.existsSync(path.join(PAYROLL_ROOT, 'data', 'backups', bRes.json.json_file)));
  });

  // ---------- R&D PHASE: NATIVE XLSX ENGINE & EMPLOYEE BULK AI SUITE ----------
  console.log('\n[R&D Phase] Native XLSX Engine, On-Device AI Fixer & Employee Bulk Suite');
  const xlsxEngine = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'xlsx_engine'));
  const localAi = require(path.join(PAYROLL_ROOT, 'app', 'lib', 'local_ai_fixer'));

  await test('Native OOXML XLSX write & round-trip parse (zero npm deps)', () => {
    const buf = xlsxEngine.writeXlsxBuffer([
      { name: 'Staff', rows: [['Code', 'Name', 'Gross'], ['TST-01', 'Riya Sen', 25000]] }
    ]);
    assert.equal(buf.slice(0, 4).toString('hex'), '504b0304');
    const parsed = xlsxEngine.parseSpreadsheetBuffer(buf, 'test.xlsx');
    assert.equal(parsed.format, 'xlsx');
    const rows = parsed.rows || (parsed.sheets && parsed.sheets[0] && parsed.sheets[0].rows) || [];
    assert.equal(rows.length, 2);
    assert.equal(rows[1][0], 'TST-01');
    assert.equal(Number(rows[1][2]), 25000);
  });

  await test('On-Device AI Fixer cleans messy PAN, IFSC, UAN, dates & currency strictly locally', async () => {
    const status = await localAi.detectLocalAiProviders();
    assert.equal(status.on_device_only, true);
    assert.equal(status.deterministic_engine, 'active');
    const res = await localAi.fixEmployeeRowsWithLocalAi([
      {
        code: 'cnt-999',
        name: '  rohit   sharma ',
        branch: 'contai',
        department: 'sales',
        base_gross: '₹24,500/-',
        pan: 'abcde 1234 f',
        ifsc: 'sbin 0001234',
        uan: '1009-8877-6655',
        doj: '15/08/2024'
      }
    ], { branches: ['Contai', 'Tamluk', 'Kolkata'], departments: ['Sales', 'Accounts'], useLlm: false });
    assert.equal(res.on_device_only, true);
    assert.ok(res.fixes_count >= 5, `Expected >=5 fixes, got ${res.fixes_count}`);
    const row = res.rows[0];
    assert.equal(row.code, 'CNT-999');
    assert.equal(row.name, 'Rohit Sharma');
    assert.equal(row.branch, 'Contai');
    assert.equal(row.pan, 'ABCDE1234F');
    assert.equal(row.ifsc, 'SBIN0001234');
    assert.equal(row.uan, '100988776655');
    assert.equal(row.doj, '2024-08-15');
    assert.equal(Number(row.base_gross), 24500);
  });



  await test('HTTP Employee Bulk Sample/Export XLSX, Parse+AI Fix & Local AI Status endpoints', async () => {
    const aiRes = await invokeServer({ path: '/api/ai/local/status', headers: { Cookie: adminCookie } });
    assert.equal(aiRes.status, 200);
    assert.equal(aiRes.json.on_device_only, true);

    const sampleRes = await invokeServer({ path: '/api/employees/bulk/sample-xlsx', headers: { Cookie: adminCookie } });
    assert.equal(sampleRes.status, 200);
    assert.equal(sampleRes.body.slice(0, 4).toString('hex'), '504b0304');

    const expRes = await invokeServer({ path: '/api/employees/bulk/export-xlsx?unmask=0', headers: { Cookie: adminCookie } });
    assert.equal(expRes.status, 200);
    assert.equal(expRes.body.slice(0, 4).toString('hex'), '504b0304');

    const parseRes = await invokeServer({
      method: 'POST',
      path: '/api/employees/bulk/parse',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
      body: {
        file_base64: sampleRes.body.toString('base64'),
        filename: 'sample.xlsx',
        auto_fix_ai: true
      }
    });
    assert.equal(parseRes.status, 200);
    assert.equal(parseRes.json.ok, true);
    assert.ok(parseRes.json.total_rows >= 1);
  });



  await test('Employee 360° Inspector Backend Endpoints (PII Reveal w/ Aadhaar, Employee Audit, Form 130, FnF & Payslip PDF)', async () => {
    const storeNow = db.readRawStore();
    const emp = storeNow.employees[0];
    assert.ok(emp && emp.id);

    // 1. PII Reveal includes all 6 vault keys
    const piiRes = await invokeServer({ path: `/api/pii/reveal/${encodeURIComponent(emp.id)}`, headers: { Cookie: adminCookie } });
    assert.equal(piiRes.status, 200);
    assert.equal(piiRes.json.ok, true);
    for (const k of ['bank_account', 'ifsc', 'pan', 'aadhaar', 'uan', 'esic_ip']) {
      assert.ok(Object.prototype.hasOwnProperty.call(piiRes.json.pii, k), `Missing PII key: ${k}`);
    }

    // 2. Per-Employee Audit Log endpoint
    const audRes = await invokeServer({
      path: `/api/audit?entity_type=employee&entity_id=${encodeURIComponent(emp.id)}&limit=10`,
      headers: { Cookie: adminCookie }
    });
    assert.equal(audRes.status, 200);
    assert.equal(audRes.json.ok, true);
    assert.ok(Array.isArray(audRes.json.logs) && audRes.json.logs.some((l) => l.action === 'pii_revealed'));

    // 3. Form 130 PDF, FnF PDF & Payslip PDF
    const f130 = await invokeServer({ path: `/api/tds/form130-pdf/${encodeURIComponent(emp.id)}`, headers: { Cookie: adminCookie } });
    assert.equal(f130.status, 200);
    assert.equal(f130.body.slice(0, 5).toString('ascii'), '%PDF-');

    const fnf = await invokeServer({ path: `/api/fnf/pdf/${encodeURIComponent(emp.id)}`, headers: { Cookie: adminCookie } });
    assert.equal(fnf.status, 200);
    assert.equal(fnf.body.slice(0, 5).toString('ascii'), '%PDF-');

    const m2611 = storeNow.payroll_months['2026-11'];
    const rec = m2611 && m2611.records && m2611.records[0];
    if (rec) {
      const ps = await invokeServer({ path: `/api/payslip-pdf/2026-11/${encodeURIComponent(rec.employee_id)}`, headers: { Cookie: adminCookie } });
      assert.equal(ps.status, 200);
      assert.equal(ps.body.slice(0, 5).toString('ascii'), '%PDF-');
    }
  });

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) {
    console.error('Failures:', failures);
    process.exit(1);
  }
})();
