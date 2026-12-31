#!/usr/bin/env node
'use strict';

// Plug-and-Play HRMS & Payroll Server (v2.0 — Phases 1 to 5 Enterprise Edition)
// Zero npm dependencies; 100% isolated inside PAYROLL_ROOT (/Volumes/Subha_NVME/payroll).

const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const {
  PAYROLL_ROOT, STORE_PATH, BACKUP_DIR, CURRENT_SCHEMA_VERSION, checkPostgres, readRawStore,
  getStoreForClient, saveStoreACID, transitionPayrollMonth, appendAudit,
  readAuditLogs, createBackupSnapshot, listBackups, restoreBackupSnapshot
} = require('./lib/db');

const {
  verifyPassword, findUser, listUsersSanitized, updateUserPassword,
  hasPermission, createSession, getSessionFromRequest, destroySession,
  verifyCsrf, checkLoginRateLimit, recordFailedLogin, clearFailedLogin,
  decryptEmployeePII, applySecurityHeaders
} = require('./lib/security');

const {
  OFFICIAL_WB_PTAX_SLABS, getEpfoRuleForMonth, computeAnnualIncomeTax,
  computeFnfSettlement, checkLabourCodeWageFloor
} = require('./lib/statutory_engine');

const {
  generateEpfoEcr, generateEsicMcXls, generateWBPtaxFormIII,
  generateBankPayoutFile, generateAccountingGLJournal, buildZipBuffer
} = require('./lib/exporters');

const {
  parseBiometricUpload, runPrePayrollChecklist, reconcileBankConfirmationCsv,
  getStatutoryAlerts
} = require('./lib/operations');

const {
  createBiometricDevice, updateBiometricDevice, rotateDeviceToken, updateEmployeePinMap, getUnmappedLivePins,
  verifyDeviceAuth, ingestLivePunch, getLiveAttendanceBoard, parseBiometricExcelAuto, parseAndIngestBiometricHistoryFile, generateSampleBiometricXlsx,
  listManagedPunches, addManualPunch, editManagedPunch, deleteManagedPunch,
  saveDailyCellRemark, getDailyRemarksGrid, buildAttendanceSyncPreview, syncBiometricToAttendance,
  runBiometricAiAudit, exportBiometricPunches,
  buildFirstInLastOutSummary, getIndividualPunchDetails, exportFirstInLastOutReport
} = require('./lib/biometric_engine');

const {
  getLocalNetworkInfo, pingDevice, scanLanForBiometricDevices
} = require('./lib/lan_discovery');

const {
  parseAdmsAttlogText, parseFkWebPayload, buildFkWebAck, buildFkWebHttpResponse,
  recordBioTraffic, getBioTrafficLog, parseEbknXmlMessage, buildEbknXmlAck,
  computeWsAcceptKey, encodeWsTextFrame, decodeWsFrame,
  registerWsDevice, unregisterWsDevice, getConnectedWsSerials,
  popDeviceCommand, pullPunchesFromDevice, handleEbknEvent
} = require('./lib/ebkn_protocol');

const {
  generateEmployeeSampleXlsx, exportEmployeesXlsx, parseEmployeeBulkExcel,
  evaluateBulkRows, applyEmployeeBulkImport, applyInAppBulkEdit
} = require('./lib/employee_bulk_engine');

const { detectLocalAiProviders, fixEmployeeRowsWithLocalAi } = require('./lib/local_ai_fixer');
const { runSentinelScan, recordSentinelFeedback, loadBrain, summarizeBrain, answerDatabaseQuestion } = require('./lib/ai_sentinel_engine');
const {
  ensureCompaniesModel, getActiveCompany, getAllCompanyStats, createCompany, updateCompany,
  activateCompany, deleteCompany, addBranch, updateBranch, deleteBranch,
  addDepartment, updateDepartment, deleteDepartment
} = require('./lib/company_engine');

const {
  exportUnifiedBundle, inspectUnifiedBundle, importUnifiedBundle
} = require('./lib/data_transfer_engine');

const {
  getSanitizedConfig, updateSyncSettings, detectCloudSyncFolders,
  inspectSyncFolder, pushToSyncFolder, pullFromSyncFolder,
  startGoogleOAuth, completeGoogleOAuth, inspectGoogleDriveRemote,
  pushToGoogleDrive, pullFromGoogleDrive, disconnectGoogleDrive,
  notifyLocalDataChanged
} = require('./lib/cloud_sync_engine');

const { generatePayslipPDF, generateForm130PDF, generateFnfPDF } = require('./payslip_pdf');
const {
  getReportCatalog,
  buildReportDataset,
  exportReportXlsx,
  exportReportCsv,
  exportReportPdf,
  exportReportJson
} = require('./lib/report_engine');

const HOST = process.env.HRMS_HOST || '127.0.0.1';
const PORT = Number(process.env.HRMS_PORT || 4321);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
};

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, applySecurityHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  }));
  res.end(JSON.stringify(data));
}

function readRawBufferBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error('Payload too large'));
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readRawTextBody(req, maxBytes = 2 * 1024 * 1024) {
  return readRawBufferBody(req, maxBytes).then((buf) => buf.toString('utf8'));
}

function readBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error('Payload too large'));
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf8');
        resolve(str ? JSON.parse(str) : {});
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, filePath, contentType) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404, applySecurityHeaders());
    return res.end('Not Found');
  }
  const cacheControl = String(contentType).includes('text/html')
    ? 'no-store, max-age=0'
    : 'public, max-age=3600';
  res.writeHead(200, applySecurityHeaders({
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  }));
  res.end(fs.readFileSync(filePath));
}

function requireAuth(req, res, perm = null, requireCsrfToken = false) {
  const sess = getSessionFromRequest(req);
  if (!sess) {
    sendJson(res, 401, { ok: false, error: 'Authentication required' });
    return null;
  }
  if (requireCsrfToken && !verifyCsrf(req, sess)) {
    sendJson(res, 403, { ok: false, error: 'Invalid or missing CSRF token' });
    return null;
  }
  if (perm && !hasPermission(sess.user.role, perm)) {
    sendJson(res, 403, { ok: false, error: `Role '${sess.user.role}' lacks permission '${perm}'` });
    return null;
  }
  return sess;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = url.pathname;
  const clientIp = req.socket.remoteAddress || '127.0.0.1';

  try {
    // 1. Health & Isolation Proof (Public minimal health for Start_HRMS.command)
    if (req.method === 'GET' && pathname === '/api/health') {
      const store = ensureCompaniesModel(readRawStore());
      const activeCmp = getActiveCompany(store);
      const pg = checkPostgres();
      const backups = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).length : 0;
      const epfoRule = getEpfoRuleForMonth(new Date().toISOString().slice(0, 7));
      return sendJson(res, 200, {
        ok: true,
        version: '3.7.0',
        release_label: '3.7 Final Build',
        schema_version: Number(store.meta?.schema_version || CURRENT_SCHEMA_VERSION),
        platform: process.platform,
        arch: process.arch,
        node_version: process.version,
        portable_mode: true,
        payroll_root: PAYROLL_ROOT,
        store_path: STORE_PATH,
        external_only: STORE_PATH.startsWith(PAYROLL_ROOT),
        db_connected: pg.connected,
        db_engine: pg.engine,
        db_data_directory: pg.data_directory,
        db_isolated: pg.data_directory.startsWith(PAYROLL_ROOT),
        bind_host: HOST,
        port: PORT,
        company_name: activeCmp?.name || store.meta?.company_name || 'Simple HR',
        companies_count: (store.companies || []).length,
        setup_completed: Boolean(store.meta?.setup_completed && (store.companies || []).length > 0),
        employees_count: (store.employees || []).length,
        months_count: Object.keys(store.payroll_months || {}).length,
        autosave_backups: backups,
        epfo_active_ceiling: epfoRule.wage_ceiling,
        last_saved_at: store.meta?.last_saved_at || store.meta?.generated_at,
        latest_gate: (store.qa_qc_gates || [])[(store.qa_qc_gates || []).length - 1] || null
      });
    }

    // Public minimal company branding for Login Screen (zero PII)
    if (req.method === 'GET' && pathname === '/api/company/branding') {
      const store = ensureCompaniesModel(readRawStore());
      const activeCmp = getActiveCompany(store);
      return sendJson(res, 200, {
        ok: true,
        setup_completed: Boolean(store.meta?.setup_completed && (store.companies || []).length > 0),
        company_name: activeCmp?.name || 'Simple HR',
        tagline: activeCmp?.tagline || '',
        logo_data_url: activeCmp?.logo_data_url || ''
      });
    }

    // 2. Authentication Endpoints
    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const sess = getSessionFromRequest(req);
      if (!sess) return sendJson(res, 200, { ok: true, authenticated: false });
      return sendJson(res, 200, {
        ok: true,
        authenticated: true,
        user: sess.user,
        csrfToken: sess.csrfToken
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/login') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const rlKey = `${clientIp}:${username.toLowerCase()}`;
      const rl = checkLoginRateLimit(rlKey);
      if (!rl.allowed) {
        return sendJson(res, 429, { ok: false, error: `Too many failed attempts. Retry in ${rl.retryAfterSec}s.` });
      }
      const user = findUser(username);
      if (!user || !user.is_active || !verifyPassword(password, user.password_hash)) {
        recordFailedLogin(rlKey);
        appendAudit({ actor: username || 'unknown', role: 'guest', action: 'login_failed', entity_type: 'auth', entity_id: clientIp });
        return sendJson(res, 401, { ok: false, error: 'Invalid username or password' });
      }
      clearFailedLogin(rlKey);
      const { session, cookieHeader } = createSession(user);
      appendAudit({ actor: user.username, role: user.role, action: 'login_success', entity_type: 'auth', entity_id: clientIp });
      return sendJson(res, 200, {
        ok: true,
        user: session.user,
        csrfToken: session.csrfToken
      }, { 'Set-Cookie': cookieHeader });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const sess = getSessionFromRequest(req);
      if (sess) appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'logout', entity_type: 'auth' });
      const clearCookie = destroySession(req);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
    }

    if (req.method === 'GET' && pathname === '/api/users') {
      const sess = requireAuth(req, res, 'manage_users');
      if (!sess) return;
      return sendJson(res, 200, { ok: true, users: listUsersSanitized() });
    }

    if (req.method === 'POST' && pathname === '/api/users/password') {
      const sess = requireAuth(req, res, 'manage_users', true);
      if (!sess) return;
      const body = await readBody(req);
      if (!body.username || String(body.password || '').length < 6) {
        return sendJson(res, 400, { ok: false, error: 'Username and password (min 6 chars) required' });
      }
      const updated = updateUserPassword(body.username, body.password);
      if (!updated) return sendJson(res, 404, { ok: false, error: 'User not found' });
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'password_changed', entity_type: 'user', entity_id: body.username });
      return sendJson(res, 200, { ok: true });
    }

    // 3. Store Bootstrap (PII masked by default, ESS scoped)
    if (req.method === 'GET' && pathname === '/api/store') {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const store = ensureCompaniesModel(getStoreForClient(sess, { unmaskPii: false }));
      const alerts = sess.user.role === 'ess' ? [] : getStatutoryAlerts(readRawStore());
      return sendJson(res, 200, { ok: true, store, alerts, official_wb_ptax: OFFICIAL_WB_PTAX_SLABS });
    }

    // 3b. Multi-Company Workspace, Logo & Branch Management APIs (v2.8)
    if (req.method === 'GET' && pathname === '/api/companies') {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const store = ensureCompaniesModel(readRawStore());
      return sendJson(res, 200, {
        ok: true,
        setup_completed: Boolean(store.meta?.setup_completed && (store.companies || []).length > 0),
        active_company_id: store.meta?.active_company_id || null,
        active_company: getActiveCompany(store),
        companies: store.companies || [],
        company_stats: getAllCompanyStats(store)
      });
    }

    if (req.method === 'POST' && pathname === '/api/companies') {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const body = await readBody(req);
      const store = ensureCompaniesModel(readRawStore());
      try {
        const company = createCompany(store, body);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'company_created',
          auditReason: `Created company ${company.name} with ${company.branches.length} branch(es)`
        });
        return sendJson(res, 200, { ok: true, company, active_company_id: store.meta.active_company_id, companies: store.companies, company_stats: getAllCompanyStats(store), setup_completed: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname.startsWith('/api/companies/') && pathname.endsWith('/activate')) {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const cid = decodeURIComponent(pathname.slice('/api/companies/'.length, -'/activate'.length));
      const store = ensureCompaniesModel(readRawStore());
      try {
        const company = activateCompany(store, cid);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'company_activated',
          auditReason: `Switched active company workspace to ${company.name}`
        });
        return sendJson(res, 200, { ok: true, company, active_company_id: store.meta.active_company_id, companies: store.companies, company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname.startsWith('/api/companies/') && pathname.endsWith('/branches')) {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const cid = decodeURIComponent(pathname.slice('/api/companies/'.length, -'/branches'.length));
      const body = await readBody(req);
      const store = ensureCompaniesModel(readRawStore());
      try {
        const branch = addBranch(store, cid, body);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'branch_added',
          auditReason: `Added branch ${branch.name} to company ${cid}`
        });
        return sendJson(res, 200, { ok: true, branch, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if ((req.method === 'PUT' || req.method === 'DELETE') && /^\/api\/companies\/[^/]+\/branches\/[^/]+$/.test(pathname)) {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const parts = pathname.split('/');
      const cid = decodeURIComponent(parts[3]);
      const bid = decodeURIComponent(parts[5]);
      const store = ensureCompaniesModel(readRawStore());
      try {
        if (req.method === 'PUT') {
          const body = await readBody(req);
          const branch = updateBranch(store, cid, bid, body);
          saveStoreACID(store, sess.user.username, sess.user.role, {
            bypassLockCheck: true,
            auditAction: 'branch_updated',
            auditReason: `Updated branch ${branch.name} in company ${cid}`
          });
          return sendJson(res, 200, { ok: true, branch, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
        }
        const removed = deleteBranch(store, cid, bid);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'branch_deleted',
          auditReason: `Deleted branch ${removed.name} from company ${cid}`
        });
        return sendJson(res, 200, { ok: true, removed, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname.startsWith('/api/companies/') && pathname.endsWith('/departments')) {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const cid = decodeURIComponent(pathname.slice('/api/companies/'.length, -'/departments'.length));
      const body = await readBody(req);
      const store = ensureCompaniesModel(readRawStore());
      try {
        const department = addDepartment(store, cid, body);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'department_added',
          auditReason: `Added department ${department.name} to company ${cid}`
        });
        return sendJson(res, 200, { ok: true, department, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if ((req.method === 'PUT' || req.method === 'DELETE') && /^\/api\/companies\/[^/]+\/departments\/[^/]+$/.test(pathname)) {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const parts = pathname.split('/');
      const cid = decodeURIComponent(parts[3]);
      const did = decodeURIComponent(parts[5]);
      const store = ensureCompaniesModel(readRawStore());
      try {
        if (req.method === 'PUT') {
          const body = await readBody(req);
          const department = updateDepartment(store, cid, did, body);
          saveStoreACID(store, sess.user.username, sess.user.role, {
            bypassLockCheck: true,
            auditAction: 'department_updated',
            auditReason: `Updated department ${department.name} in company ${cid}`
          });
          return sendJson(res, 200, { ok: true, department, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
        }
        const removed = deleteDepartment(store, cid, did);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'department_deleted',
          auditReason: `Deleted department ${removed.name} from company ${cid}`
        });
        return sendJson(res, 200, { ok: true, removed, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if ((req.method === 'PUT' || req.method === 'DELETE') && /^\/api\/companies\/[^/]+$/.test(pathname)) {
      const perm = req.method === 'DELETE' ? 'manage_users' : 'edit_employees';
      const sess = requireAuth(req, res, perm);
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const cid = decodeURIComponent(pathname.slice('/api/companies/'.length));
      const store = ensureCompaniesModel(readRawStore());
      try {
        if (req.method === 'PUT') {
          const body = await readBody(req);
          const company = updateCompany(store, cid, body);
          saveStoreACID(store, sess.user.username, sess.user.role, {
            bypassLockCheck: true,
            auditAction: 'company_updated',
            auditReason: `Updated company ${company.name}`
          });
          return sendJson(res, 200, { ok: true, company, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
        }
        const removed = deleteCompany(store, cid);
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'company_deleted',
          auditReason: `Deleted company ${removed.name}`
        });
        return sendJson(res, 200, { ok: true, removed, companies: store.companies, active_company: getActiveCompany(store), company_stats: getAllCompanyStats(store) });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // 3c. Unified Full Data Export & Import Bundle APIs (v2.7)
    if (req.method === 'GET' && pathname === '/api/data-bundle/export') {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      try {
        const { buffer, filename, manifest } = exportUnifiedBundle({ actor: sess.user.username });
        appendAudit({ actor: sess.user.username, action: 'UNIFIED_DATA_EXPORTED', entity: manifest.company_name, details: `Exported ${filename} (${manifest.employees_count} employees, ${manifest.payroll_months_count} months)` });
        res.writeHead(200, applySecurityHeaders({
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store'
        }));
        return res.end(buffer);
      } catch (err) {
        const errorId = `ERR-${Date.now().toString(36).toUpperCase()}`;
        console.error(`[HRMS 500] ${errorId} data-bundle export:`, err && err.stack ? err.stack : err);
        return sendJson(res, 500, { ok: false, error: 'Failed to export data bundle', error_id: errorId });
      }
    }

    if (req.method === 'POST' && pathname === '/api/data-bundle/preview') {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const body = await readBody(req, 35 * 1024 * 1024);
      try {
        const rawB64 = body.file_base64 || body.base64;
        if (!rawB64) return sendJson(res, 400, { ok: false, error: 'Missing file payload' });
        const buf = Buffer.from(String(rawB64), 'base64');
        const inspected = inspectUnifiedBundle(buf);
        delete inspected._extracted;
        return sendJson(res, 200, { ok: true, preview: inspected });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/data-bundle/import') {
      const sess = requireAuth(req, res, 'edit_employees');
      if (!sess) return;
      if (!verifyCsrf(req, sess)) return sendJson(res, 403, { ok: false, error: 'Invalid CSRF token' });
      const body = await readBody(req, 35 * 1024 * 1024);
      try {
        const rawB64 = body.file_base64 || body.base64;
        if (!rawB64) return sendJson(res, 400, { ok: false, error: 'Missing file payload' });
        const buf = Buffer.from(String(rawB64), 'base64');
        const result = importUnifiedBundle(buf, { actor: sess.user.username });
        // Re-issue session cookie with newly imported HMAC key so user stays smoothly signed in
        const activeUser = findUser(sess.user.username) || sess.user;
        const { session, cookieHeader } = createSession(activeUser);
        return sendJson(res, 200, {
          ok: true,
          ...result,
          csrfToken: session.csrfToken
        }, { 'Set-Cookie': cookieHeader });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/alerts') {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const alerts = sess.user.role === 'ess' ? [] : getStatutoryAlerts(readRawStore());
      return sendJson(res, 200, { ok: true, alerts });
    }

    // Audited PII Reveal (30-second UI reveal)
    if (req.method === 'GET' && pathname.startsWith('/api/pii/reveal/')) {
      const sess = requireAuth(req, res, 'reveal_pii');
      if (!sess) return;
      const empId = decodeURIComponent(pathname.replace('/api/pii/reveal/', ''));
      const store = readRawStore();
      const emp = (store.employees || []).find((e) => e.id === empId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found' });
      const dec = decryptEmployeePII(emp);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'pii_revealed', entity_type: 'employee', entity_id: empId });
      return sendJson(res, 200, {
        ok: true,
        employee_id: empId,
        pii: {
          bank_account: dec.bank_account || '',
          ifsc: dec.ifsc || '',
          pan: dec.pan || '',
          aadhaar: dec.aadhaar || '',
          uan: dec.uan || '',
          esic_ip: dec.esic_ip || ''
        }
      });
    }

    // 4. Atomic ACID Save (CSRF + Role + Lock Enforcement)
    if (req.method === 'POST' && pathname === '/api/save') {
      const sess = requireAuth(req, res, null, true);
      if (!sess) return;
      if (sess.user.role === 'auditor' || sess.user.role === 'ess') {
        return sendJson(res, 403, { ok: false, error: `Role '${sess.user.role}' is read-only and cannot modify payroll data.` });
      }
      const payload = await readBody(req);
      if (!payload || !payload.store || !Array.isArray(payload.store.employees)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid store payload' });
      }
      const saved = saveStoreACID(payload.store, sess.user.username, sess.user.role, {
        auditAction: payload.action || 'store_save',
        auditReason: payload.reason || ''
      });
      if (!saved.ok) return sendJson(res, 409, saved);
      notifyLocalDataChanged(sess.user.username);
      return sendJson(res, 200, {
        ok: true,
        last_saved_at: saved.last_saved_at,
        engine: saved.engine,
        backups: fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).length : 0
      });
    }

    // 5. Payroll Run State Machine (DRAFT -> REVIEWED -> APPROVED -> LOCKED -> PAID / REOPEN)
    if (req.method === 'POST' && pathname.startsWith('/api/payroll/transition/')) {
      const sess = requireAuth(req, res, 'transition_payroll', true);
      if (!sess) return;
      const ym = pathname.replace('/api/payroll/transition/', '').replace(/[^0-9-]/g, '');
      const body = await readBody(req);
      const result = transitionPayrollMonth(ym, body.status, {
        actor: sess.user.username,
        role: sess.user.role,
        reason: body.reason || ''
      });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    // 6. Pre-Run Payroll Anomaly & Compliance Checklist
    if (req.method === 'GET' && pathname.startsWith('/api/payroll/checklist/')) {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const ym = pathname.replace('/api/payroll/checklist/', '').replace(/[^0-9-]/g, '');
      const report = runPrePayrollChecklist(readRawStore(), ym);
      return sendJson(res, report.ok ? 200 : 404, report);
    }

    // 7. 2026 Indian Statutory Exports (EPFO ECR, ESIC MC, WB P.Tax Form III, Bank Bulk, GL Journal, Compliance ZIP)
    if (req.method === 'GET' && pathname.startsWith('/api/exports/summary/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/summary/', '').replace(/[^0-9-]/g, '');
      const store = readRawStore();
      const ecr = generateEpfoEcr(store, ym);
      const esic = generateEsicMcXls(store, ym);
      const ptax = generateWBPtaxFormIII(store, ym);
      const bank = generateBankPayoutFile(store, ym, 'hdfc');
      const gl = generateAccountingGLJournal(store, ym);
      const epfoRule = getEpfoRuleForMonth(ym);
      return sendJson(res, 200, {
        ok: true,
        month: ym,
        epfo_rule: epfoRule,
        ecr: ecr.summary || null,
        esic: esic.summary || null,
        ptax: ptax.summary || null,
        bank: bank.summary || null,
        gl: gl.summary || null
      });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/exports/ecr/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/ecr/', '').replace(/[^0-9-]/g, '');
      const out = generateEpfoEcr(readRawStore(), ym);
      if (!out.ok) return sendJson(res, 404, out);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'export_epfo_ecr', entity_type: 'payroll_month', entity_id: ym });
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` }));
      return res.end(out.content);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/exports/esic/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/esic/', '').replace(/[^0-9-]/g, '');
      const out = generateEsicMcXls(readRawStore(), ym);
      if (!out.ok) return sendJson(res, 404, out);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'export_esic_mc', entity_type: 'payroll_month', entity_id: ym });
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'application/vnd.ms-excel; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` }));
      return res.end(out.content);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/exports/ptax/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/ptax/', '').replace(/[^0-9-]/g, '');
      const out = generateWBPtaxFormIII(readRawStore(), ym);
      if (!out.ok) return sendJson(res, 404, out);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'export_wb_ptax', entity_type: 'payroll_month', entity_id: ym });
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` }));
      return res.end(out.content);
    }

    if (req.method === 'GET' && (pathname.startsWith('/api/exports/bank/') || pathname.startsWith('/api/export/'))) {
      const sess = requireAuth(req, res, 'export_bank');
      if (!sess) return;
      const ym = pathname.replace(/^\/api\/exports?\/(bank\/)?/, '').replace(/[^0-9-]/g, '');
      const fmt = url.searchParams.get('format') || 'hdfc';
      const out = generateBankPayoutFile(readRawStore(), ym, fmt);
      if (!out.ok) return sendJson(res, 404, out);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'export_bank_payout', entity_type: 'payroll_month', entity_id: ym, details: { format: fmt } });
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` }));
      return res.end(out.content);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/exports/gl/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/gl/', '').replace(/[^0-9-]/g, '');
      const out = generateAccountingGLJournal(readRawStore(), ym);
      if (!out.ok) return sendJson(res, 404, out);
      res.writeHead(200, applySecurityHeaders({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.filename}"` }));
      return res.end(out.content);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/exports/pack/')) {
      const sess = requireAuth(req, res, 'export_statutory');
      if (!sess) return;
      const ym = pathname.replace('/api/exports/pack/', '').replace(/[^0-9-]/g, '');
      const store = readRawStore();
      const mobj = store.payroll_months?.[ym];
      if (!mobj) return sendJson(res, 404, { ok: false, error: 'Month not found' });

      const files = [];
      const ecr = generateEpfoEcr(store, ym);
      const esic = generateEsicMcXls(store, ym);
      const ptax = generateWBPtaxFormIII(store, ym);
      const bank = generateBankPayoutFile(store, ym, 'hdfc');
      const gl = generateAccountingGLJournal(store, ym);
      if (ecr.ok) files.push({ name: ecr.filename, data: ecr.content });
      if (esic.ok) files.push({ name: esic.filename, data: esic.content });
      if (ptax.ok) files.push({ name: ptax.filename, data: ptax.content });
      if (bank.ok) files.push({ name: bank.filename, data: bank.content });
      if (gl.ok) files.push({ name: gl.filename, data: gl.content });

      const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
      for (const r of (mobj.records || [])) {
        const emp = empMap.get(r.employee_id) || { id: r.employee_id, name: r.employee_id };
        const pdfBuf = generatePayslipPDF({ record: r, employee: emp, monthObj: mobj, ym, policies: store.policies || {} });
        const safeName = String(emp.name || r.employee_id).replace(/[^A-Za-z0-9]+/g, '_');
        files.push({ name: `payslips/Payslip_${ym}_${safeName}.pdf`, data: pdfBuf });
      }
      const zipBuf = buildZipBuffer(files);
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'export_compliance_zip', entity_type: 'payroll_month', entity_id: ym, details: { files: files.length } });
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="HRMS_Compliance_Pack_${ym}.zip"`,
        'Content-Length': zipBuf.length
      }));
      return res.end(zipBuf);
    }

    // 8. PDF Downloads: Payslip, Form 130 (Form 16), FnF Settlement
    if (req.method === 'GET' && pathname.startsWith('/api/payslip-pdf/')) {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const parts = pathname.replace('/api/payslip-pdf/', '').split('/').filter(Boolean);
      const ym = String(parts[0] || '').replace(/[^0-9-]/g, '');
      const empId = decodeURIComponent(parts[1] || '');
      if (sess.user.role === 'ess' && sess.user.employee_ref !== empId) {
        return sendJson(res, 403, { ok: false, error: 'ESS users can only download their own payslip' });
      }
      const store = readRawStore();
      const mobj = store.payroll_months?.[ym];
      if (!mobj) return sendJson(res, 404, { ok: false, error: 'Month not found' });
      const rec = (mobj.records || []).find((r) => r.employee_id === empId);
      if (!rec) return sendJson(res, 404, { ok: false, error: 'Employee payroll record not found' });
      const emp = decryptEmployeePII((store.employees || []).find((e) => e.id === empId) || { id: empId, name: empId });
      const pdfBuf = generatePayslipPDF({ record: rec, employee: emp, monthObj: mobj, ym, policies: store.policies || {} });
      const safeName = String(emp.name || empId).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Payslip_${ym}_${safeName}.pdf"`,
        'Content-Length': pdfBuf.length
      }));
      return res.end(pdfBuf);
    }

    if (req.method === 'GET' && pathname.startsWith('/api/tds/compute/')) {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const empId = decodeURIComponent(pathname.replace('/api/tds/compute/', ''));
      if (sess.user.role === 'ess' && sess.user.employee_ref !== empId) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      }
      const store = readRawStore();
      const emp = (store.employees || []).find((e) => e.id === empId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found' });
      const decl = (store.tax_declarations || {})[empId] || {};
      const regime = url.searchParams.get('regime') || decl.regime || emp.tax_regime || 'new';
      const annualGross = Number(url.searchParams.get('annual_gross') || (Number(emp.base_gross || 0) * 12));
      const summary = computeAnnualIncomeTax({ annualGross, regime, deductions: decl });
      return sendJson(res, 200, { ok: true, employee_id: empId, summary });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/tds/form130-pdf/')) {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const empId = decodeURIComponent(pathname.replace('/api/tds/form130-pdf/', ''));
      if (sess.user.role === 'ess' && sess.user.employee_ref !== empId) {
        return sendJson(res, 403, { ok: false, error: 'Forbidden' });
      }
      const store = readRawStore();
      const emp = decryptEmployeePII((store.employees || []).find((e) => e.id === empId) || {});
      if (!emp.id) return sendJson(res, 404, { ok: false, error: 'Employee not found' });
      const decl = (store.tax_declarations || {})[empId] || {};
      const summary = computeAnnualIncomeTax({ annualGross: Number(emp.base_gross || 0) * 12, regime: decl.regime || emp.tax_regime || 'new', deductions: decl });
      const pdfBuf = generateForm130PDF({ employee: emp, taxYear: 'Tax Year 2026-27', taxSummary: summary });
      const safeName = String(emp.name || empId).replace(/[^A-Za-z0-9]+/g, '_');
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Form130_TY2026-27_${safeName}.pdf"`,
        'Content-Length': pdfBuf.length
      }));
      return res.end(pdfBuf);
    }

    // 9. Full & Final (FnF) Settlement Calculator & PDF
    if (req.method === 'POST' && pathname === '/api/fnf/calculate') {
      const sess = requireAuth(req, res, 'manage_fnf', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const emp = (store.employees || []).find((e) => e.id === body.employee_id);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found' });
      const fnf = computeFnfSettlement({
        employee: emp,
        dol: body.dol || emp.dol,
        workedDaysInExitMonth: Number(body.worked_days || 0),
        calDaysInExitMonth: Number(body.cal_days || 30),
        pendingRecoveries: Number(body.recoveries || 0),
        bonusPct: Number(body.bonus_pct || 8.33)
      });
      if (body.save) {
        store.fnf_settlements = (store.fnf_settlements || []).filter((f) => f.employee_id !== emp.id);
        store.fnf_settlements.push({ ...fnf, status: body.status || 'approved', updated_at: new Date().toISOString() });
        saveStoreACID(store, sess.user.username, sess.user.role, { bypassLockCheck: true, auditAction: 'fnf_saved', auditReason: `FnF calculated for ${emp.code}` });
      }
      return sendJson(res, 200, { ok: true, fnf });
    }

    if (req.method === 'GET' && pathname.startsWith('/api/fnf/pdf/')) {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const empId = decodeURIComponent(pathname.replace('/api/fnf/pdf/', ''));
      const store = readRawStore();
      const savedFnf = (store.fnf_settlements || []).find((f) => f.employee_id === empId);
      const emp = (store.employees || []).find((e) => e.id === empId);
      if (!emp) return sendJson(res, 404, { ok: false, error: 'Employee not found' });
      const fnf = savedFnf || computeFnfSettlement({ employee: emp, dol: emp.dol });
      const pdfBuf = generateFnfPDF({ fnf });
      const safeName = String(emp.name || empId).replace(/[^A-Za-z0-9]+/g, '_');
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="FnF_Settlement_${safeName}.pdf"`,
        'Content-Length': pdfBuf.length
      }));
      return res.end(pdfBuf);
    }

    // 10. ZKTeco / eSSL Biometric Importer (Dry-run Preview + Apply to Month)
    if (req.method === 'POST' && pathname === '/api/biometric/parse') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const result = parseBiometricUpload({
        rawText: body.raw_text || '',
        format: body.format || 'auto',
        debounceMinutes: Number(body.debounce_minutes || 3)
      });
      if (body.apply && body.month) {
        const store = readRawStore();
        const mobj = store.payroll_months?.[body.month];
        if (!mobj) return sendJson(res, 404, { ok: false, error: 'Target payroll month not found' });
        if (mobj.status === 'locked' || mobj.status === 'paid') {
          return sendJson(res, 409, { ok: false, error: `Cannot apply biometric import to ${mobj.status.toUpperCase()} month ${body.month}` });
        }
        const empByCode = new Map((store.employees || []).map((e) => [String(e.code || '').toUpperCase(), e]));
        let applied = 0;
        for (const row of result.employee_summary) {
          const emp = empByCode.get(String(row.pin || '').toUpperCase());
          if (!emp) continue;
          const rec = (mobj.records || []).find((r) => r.employee_id === emp.id);
          if (rec) {
            rec.present_from_system = row.present_days;
            rec.late_count = row.late_count;
            applied += 1;
          }
        }
        store.biometric_imports = store.biometric_imports || [];
        store.biometric_imports.unshift({
          id: `bio-${Date.now()}`,
          month: body.month,
          stats: result.stats,
          applied_employees: applied,
          imported_by: sess.user.username,
          imported_at: new Date().toISOString()
        });
        saveStoreACID(store, sess.user.username, sess.user.role, { auditAction: 'biometric_import', auditReason: `Imported biometric punches into ${body.month}` });
        result.applied_employees = applied;
      }
      return sendJson(res, 200, result);
    }

    // 10b. On-Device AI Provider Status (Ollama / oMLX / LM Studio strictly on 127.0.0.1)
    if (req.method === 'GET' && pathname === '/api/ai/local/status') {
      const sess = requireAuth(req, res);
      if (!sess) return;
      const status = await detectLocalAiProviders();
      return sendJson(res, 200, status);
    }

    // 10b-2. Lightweight On-Device AI Sentinel — Real-Time Error Scanner, Insights, Q&A & Self-Learning Brain (RBAC: view_all)
    if (req.method === 'GET' && pathname === '/api/ai/sentinel/scan') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const store = readRawStore();
      const activeMonth = url.searchParams.get('month') || '';
      const recordLearning = url.searchParams.get('record') !== '0';
      const result = runSentinelScan(store, { activeMonth, recordLearning });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/ai/sentinel/feedback') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      const fb = recordSentinelFeedback({
        id: body.id || '',
        code: body.code || '',
        action: body.action || 'read',
        reason: body.reason || '',
        ids: Array.isArray(body.ids) ? body.ids : []
      });
      return sendJson(res, 200, fb);
    }

    if (req.method === 'GET' && pathname === '/api/ai/sentinel/brain') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const brain = loadBrain();
      return sendJson(res, 200, { ok: true, brain_summary: summarizeBrain(brain), rule_stats: brain.rule_stats });
    }

    if (req.method === 'POST' && pathname === '/api/ai/sentinel/ask') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      const ans = answerDatabaseQuestion(readRawStore(), body.question || '', { activeMonth: body.month || '' });
      return sendJson(res, ans.ok ? 200 : 400, ans);
    }

    // 10c. Secure Biometric Device Registry, LAN Auto-Discovery, Pending Quarantine & Live On-Time Board
    if (req.method === 'GET' && pathname === '/api/biometric/network-info') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, {
        ok: true,
        ...getLocalNetworkInfo(),
        http_port: PORT,
        ebkn_ws_port: Number(process.env.HRMS_EBKN_WS_PORT || 8089),
        ebkn_tcp_port: Number(process.env.HRMS_EBKN_TCP_PORT || 5005),
        bio_lan_enabled: process.env.HRMS_BIO_LAN === '1'
      });
    }

    if (req.method === 'POST' && pathname === '/api/biometric/scan-lan') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const scanRes = await scanLanForBiometricDevices({
        subnet: body.subnet || '',
        ports: Array.isArray(body.ports) && body.ports.length ? body.ports : undefined,
        timeoutMs: Number(body.timeout_ms || 260),
        concurrency: Number(body.concurrency || 48)
      });
      return sendJson(res, scanRes.ok ? 200 : 400, scanRes);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/pending') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const store = readRawStore();
      return sendJson(res, 200, { ok: true, pending_devices: store.biometric_pending_devices || [] });
    }

    if (req.method === 'POST' && pathname.startsWith('/api/biometric/pending/') && pathname.endsWith('/approve')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const sn = decodeURIComponent(pathname.slice('/api/biometric/pending/'.length, -'/approve'.length));
      const body = await readBody(req);
      const store = readRawStore();
      store.biometric_pending_devices = Array.isArray(store.biometric_pending_devices) ? store.biometric_pending_devices : [];
      const pending = store.biometric_pending_devices.find((p) => String(p.serial_number || '').toUpperCase() === sn.toUpperCase());
      const { device, plain_token } = createBiometricDevice({
        name: body.name || `Secureye ${sn}`,
        branch: body.branch || 'Tamluk',
        protocol: body.protocol || pending?.protocol || 'ebkn_fkweb',
        model: body.model || 'Secureye / EBKN M61',
        serial_number: sn,
        ip: body.ip || pending?.ip || '',
        port: body.port || (pending?.protocol === 'ebkn_ws' ? 8089 : pending?.protocol === 'ebkn_logclient' ? 5005 : 8080),
        firmware: body.firmware || pending?.firmware || ''
      });
      store.biometric_devices = store.biometric_devices || [];
      const dup = store.biometric_devices.find((d) => String(d.serial_number || '').toUpperCase() === sn.toUpperCase());
      if (dup) return sendJson(res, 409, { ok: false, error: `Serial number ${sn} is already registered as ${dup.name}` });
      store.biometric_devices.unshift(device);
      store.biometric_pending_devices = store.biometric_pending_devices.filter((p) => String(p.serial_number || '').toUpperCase() !== sn.toUpperCase());
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_pending_approved',
        auditReason: `Approved auto-detected device ${sn} into permanent registry`
      });
      const { token_hash, ...safeDevice } = device;
      return sendJson(res, 200, { ok: true, device: safeDevice, plain_token });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/biometric/pending/')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const sn = decodeURIComponent(pathname.replace('/api/biometric/pending/', ''));
      const store = readRawStore();
      store.biometric_pending_devices = (store.biometric_pending_devices || []).filter((p) => String(p.serial_number || '').toUpperCase() !== sn.toUpperCase());
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_pending_dismissed',
        auditReason: `Dismissed quarantined device ${sn}`
      });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/biometric/traffic-log') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, { ok: true, traffic_log: getBioTrafficLog() });
    }

    if (req.method === 'GET' && pathname === '/api/biometric/devices') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const store = readRawStore();
      const targetDate = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
      const devices = (store.biometric_devices || []).map(({ token_hash, ...safe }) => safe);
      const liveBoard = getLiveAttendanceBoard(store, targetDate);
      const recentPunches = (store.biometric_live_punches || []).slice(0, 30);
      return sendJson(res, 200, {
        ok: true,
        devices,
        pending_devices: store.biometric_pending_devices || [],
        unmapped_pins: getUnmappedLivePins(store),
        live_board: liveBoard,
        recent_punches: recentPunches,
        traffic_log: getBioTrafficLog(),
        network: {
          ...getLocalNetworkInfo(),
          http_port: PORT,
          ebkn_http_port: Number(process.env.HRMS_EBKN_HTTP_PORT || 8080),
          ebkn_ws_port: Number(process.env.HRMS_EBKN_WS_PORT || 8089),
          ebkn_tcp_port: Number(process.env.HRMS_EBKN_TCP_PORT || 5005),
          bio_lan_enabled: activeLanServers.length > 0 || process.env.HRMS_BIO_LAN !== '0',
          connected_ws_sns: getConnectedWsSerials()
        }
      });
    }

    if (req.method === 'POST' && pathname === '/api/biometric/devices') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      store.biometric_devices = store.biometric_devices || [];
      const sn = String(body.serial_number || '').trim();
      if (sn) {
        const dup = store.biometric_devices.find((d) => String(d.serial_number || '').toUpperCase() === sn.toUpperCase());
        if (dup) return sendJson(res, 409, { ok: false, error: `Serial number ${sn} is already registered to ${dup.name}` });
      }
      const { device, plain_token } = createBiometricDevice({
        name: body.name,
        branch: body.branch || 'Tamluk',
        protocol: body.protocol || 'ebkn_fkweb',
        model: body.model || 'Secureye / EBKN M61',
        serial_number: sn,
        ip: body.ip || '',
        port: body.port,
        firmware: body.firmware || '',
        allow_door_unlock: sess.user.role === 'super_admin' ? Boolean(body.allow_door_unlock) : false
      });
      store.biometric_devices.unshift(device);
      if (sn && Array.isArray(store.biometric_pending_devices)) {
        store.biometric_pending_devices = store.biometric_pending_devices.filter((p) => String(p.serial_number || '').toUpperCase() !== sn.toUpperCase());
      }
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_registered',
        auditReason: `Registered biometric device ${device.id} (SN: ${device.serial_number}, ${device.branch})`
      });
      const { token_hash, ...safeDevice } = device;
      return sendJson(res, 200, { ok: true, device: safeDevice, plain_token });
    }

    if (req.method === 'POST' && pathname.startsWith('/api/biometric/devices/') && pathname.endsWith('/ping')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const devId = decodeURIComponent(pathname.slice('/api/biometric/devices/'.length, -'/ping'.length));
      const store = readRawStore();
      const dev = (store.biometric_devices || []).find((d) => d.id === devId);
      if (!dev) return sendJson(res, 404, { ok: false, error: 'Device not found' });
      if (!dev.ip) return sendJson(res, 400, { ok: false, error: 'Device has no LAN IP configured yet' });
      const pingRes = await pingDevice(dev.ip, dev.port || 8080, 1200);
      dev.last_ping_ok = pingRes.reachable;
      dev.last_ping_ms = pingRes.latency_ms;
      if (pingRes.reachable) dev.last_seen_at = new Date().toISOString();
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_pinged',
        auditReason: `Pinged ${dev.id} (${dev.ip}:${dev.port}) -> ${pingRes.reachable ? 'ONLINE' : 'OFFLINE'}`
      });
      return sendJson(res, 200, { ok: true, device_id: dev.id, ...pingRes });
    }

    if (req.method === 'POST' && pathname.startsWith('/api/biometric/devices/') && pathname.endsWith('/pull')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const devId = decodeURIComponent(pathname.slice('/api/biometric/devices/'.length, -'/pull'.length));
      const store = readRawStore();
      const dev = (store.biometric_devices || []).find((d) => d.id === devId);
      if (!dev) return sendJson(res, 404, { ok: false, error: 'Device not found' });

      const body = await readBody(req).catch(() => ({}));
      const pullMode = String(body.mode || 'all').toLowerCase();
      const pullMonth = String(body.month || '').trim();
      const pullDate = String(body.date || '').trim();
      const pullFrom = String(body.from_date || '').trim();
      const pullTo = String(body.to_date || '').trim();
      const pullEmpId = String(body.employee_id || '').trim();
      const pullPinRaw = String(body.pin || '').trim().toUpperCase();
      const targetEmp = pullEmpId ? (store.employees || []).find((e) => e.id === pullEmpId) : null;
      const targetPin = targetEmp ? String(targetEmp.biometric_pin || '').trim().toUpperCase() : pullPinRaw;

      const toFkStart = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.replace(/-/g, '')}000000` : '');
      const toFkEnd = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.replace(/-/g, '')}235959` : '');
      let fkBeginTime = '';
      let fkEndTime = '';
      if (pullMode === 'daywise' && pullDate) {
        fkBeginTime = toFkStart(pullDate);
        fkEndTime = toFkEnd(pullDate);
      } else if (pullMode === 'monthwise' && /^\d{4}-\d{2}$/.test(pullMonth)) {
        const [y, m] = pullMonth.split('-').map(Number);
        const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, '0');
        fkBeginTime = `${pullMonth.replace('-', '')}01000000`;
        fkEndTime = `${pullMonth.replace('-', '')}${lastDay}235959`;
      } else if (pullMode === 'datewise' || pullMode === 'individual') {
        fkBeginTime = toFkStart(pullFrom);
        fkEndTime = toFkEnd(pullTo);
      }

      const pullRes = await pullPunchesFromDevice(dev, { timeoutMs: 30000, beginTime: fkBeginTime, endTime: fkEndTime });
      const existingKeys = new Set(
        (store.biometric_live_punches || []).map((p) => `${p.device_id}|${p.pin}|${p.date}|${p.time}`)
      );
      let imported = 0;
      let duplicatesSkipped = 0;
      let filteredOut = 0;
      for (const p of (pullRes.punches || [])) {
        if (!p || !p.pin) continue;
        const tsNorm = String(p.timestamp || '').replace('T', ' ');
        const pDate = tsNorm.slice(0, 10);
        if (pullMode === 'daywise' && pullDate && pDate !== pullDate) { filteredOut += 1; continue; }
        if (pullMode === 'monthwise' && pullMonth && !pDate.startsWith(pullMonth)) { filteredOut += 1; continue; }
        if (pullMode === 'datewise') {
          if (pullFrom && pDate < pullFrom) { filteredOut += 1; continue; }
          if (pullTo && pDate > pullTo) { filteredOut += 1; continue; }
        }
        if ((pullMode === 'individual' || targetPin) && targetPin) {
          const normP = String(p.pin || '').trim().replace(/^0+/, '').toUpperCase() || String(p.pin || '').trim().toUpperCase();
          const normT = targetPin.replace(/^0+/, '') || targetPin;
          if (normP !== normT) { filteredOut += 1; continue; }
          if (pullFrom && pDate < pullFrom) { filteredOut += 1; continue; }
          if (pullTo && pDate > pullTo) { filteredOut += 1; continue; }
        }
        const key = `${dev.id}|${p.pin}|${pDate}|${tsNorm.slice(11, 16)}`;
        if (existingKeys.has(key)) {
          duplicatesSkipped += 1;
          continue;
        }
        existingKeys.add(key);
        const ing = ingestLivePunch(store, {
          device: dev,
          pin: p.pin,
          timestamp: p.timestamp,
          verify_mode: p.verify_mode || 'biometric',
          in_out_mode: p.in_out_mode || 0
        });
        if (ing.debounced) duplicatesSkipped += 1;
        else imported += 1;
      }

      if (pullRes.direct_tcp_connected || imported > 0) {
        dev.last_ping_ok = true;
        dev.last_seen_at = new Date().toISOString();
      }
      const diagSnippet = pullRes.diagnostic ? ` | ${String(pullRes.diagnostic).slice(0, 180)}` : '';
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_pull',
        auditReason: `Pulled from ${dev.id} (${pullRes.method}): ${imported} imported, ${duplicatesSkipped} duplicate(s), filtered=${filteredOut}, queued=${Boolean(pullRes.queued)}${diagSnippet}`
      });

      return sendJson(res, 200, {
        ok: true,
        device_id: dev.id,
        method: pullRes.method,
        queued: Boolean(pullRes.queued),
        downloaded: (pullRes.punches || []).length,
        imported,
        duplicates_skipped: duplicatesSkipped,
        direct_tcp_connected: Boolean(pullRes.direct_tcp_connected),
        diagnostic: pullRes.diagnostic || '',
        message: imported > 0
          ? `Downloaded ${imported} new punch(es) from ${dev.name}${duplicatesSkipped ? ` (${duplicatesSkipped} already synced)` : ''}.`
          : (pullRes.message || 'Pull command completed.'),
        live_board: getLiveAttendanceBoard(store),
        recent_punches: (store.biometric_live_punches || []).slice(0, 30),
        unmapped_pins: getUnmappedLivePins(store),
        traffic_log: getBioTrafficLog()
      });
    }

    if (req.method === 'POST' && pathname.startsWith('/api/biometric/devices/') && pathname.endsWith('/rotate-token')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const devId = decodeURIComponent(pathname.slice('/api/biometric/devices/'.length, -'/rotate-token'.length));
      const store = readRawStore();
      const rot = rotateDeviceToken(store, devId);
      if (!rot.ok) return sendJson(res, 404, rot);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_token_rotated',
        auditReason: `Rotated secret token for ${rot.device.id}`
      });
      const { token_hash, ...safeDevice } = rot.device;
      return sendJson(res, 200, { ok: true, device: safeDevice, plain_token: rot.plain_token });
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/biometric/devices/')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const devId = decodeURIComponent(pathname.replace('/api/biometric/devices/', ''));
      const body = await readBody(req);
      const store = readRawStore();
      const patch = { ...body };
      if (sess.user.role !== 'super_admin') delete patch.allow_door_unlock;
      const upd = updateBiometricDevice(store, devId, patch);
      if (!upd.ok) return sendJson(res, upd.error.includes('already assigned') ? 409 : 404, upd);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_updated',
        auditReason: `Updated biometric device ${upd.device.id} (SN: ${upd.device.serial_number})`
      });
      const { token_hash, ...safeDevice } = upd.device;
      return sendJson(res, 200, { ok: true, device: safeDevice });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/biometric/devices/')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const devId = decodeURIComponent(pathname.replace('/api/biometric/devices/', ''));
      const store = readRawStore();
      const before = (store.biometric_devices || []).length;
      store.biometric_devices = (store.biometric_devices || []).filter((d) => d.id !== devId);
      if (store.biometric_devices.length === before) {
        return sendJson(res, 404, { ok: false, error: 'Device not found' });
      }
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_device_revoked',
        auditReason: `Revoked biometric device ${devId}`
      });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'PUT' && pathname === '/api/biometric/pin-map') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const resMap = updateEmployeePinMap(store, body.mappings || []);
      if (!resMap.ok) {
        const status = resMap.code === 'DUPLICATE_PIN' ? 409 : 400;
        return sendJson(res, status, resMap);
      }
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_pin_map_updated',
        auditReason: `Updated ${resMap.updated} employee biometric PIN mapping(s)`
      });
      return sendJson(res, 200, { ...resMap, unmapped_pins: getUnmappedLivePins(store) });
    }

    // 10c-2. Secureye / EBKN M61 FkWeb & FKDataHS102 HTTP Binary/JSON/XML/Text Push Endpoint (/ebkn, /hdata.aspx)
    if (req.method === 'POST' && (pathname === '/ebkn' || pathname === '/ebkn/' || pathname === '/hdata.aspx')) {
      const rawBuf = await readRawBufferBody(req);
      const parsed = parseFkWebPayload(rawBuf, req.headers);
      if (!parsed.device_sn) {
        recordBioTraffic({ ip: clientIp, port: PORT, protocol: parsed.protocol, method: req.method, path: pathname, request_code: parsed.cmd, bytes: rawBuf.length, status: 'missing_sn' });
        return sendJson(res, 400, { ok: false, error: 'Missing DeviceSN in EBKN FkWeb payload' });
      }
      const store = readRawStore();
      const ev = handleEbknEvent(store, parsed, { remoteIp: clientIp, protocolOverride: parsed.protocol });
      if (!ev.ok) return sendJson(res, 400, ev);
      const isHistoryResult = String(parsed.cmd || '').toLowerCase() === 'send_cmd_result' && (ev.processed || 0) > 0;
      saveStoreACID(store, `ebkn:${parsed.device_sn}`, 'device', {
        bypassLockCheck: true,
        auditAction: ev.quarantined ? 'ebkn_device_quarantined' : (isHistoryResult ? 'ebkn_history_pull_received' : (ev.processed > 0 ? 'ebkn_live_punch' : 'ebkn_device_heartbeat')),
        auditReason: `EBKN FkWeb ${parsed.cmd} from ${parsed.device_sn} (${clientIp})${isHistoryResult ? ` — ${ev.processed} historical punch(es)` : ''}`
      });
      const isCmdPoll = String(parsed.cmd || '').toLowerCase() === 'receive_cmd';
      const pendingCmd = (!ev.quarantined && (isCmdPoll || parsed.punches.length === 0)) ? popDeviceCommand(parsed.device_sn) : null;
      recordBioTraffic({
        ip: clientIp, port: PORT, protocol: parsed.protocol, method: req.method, path: pathname,
        request_code: parsed.cmd, device_sn: parsed.device_sn, bytes: rawBuf.length,
        punches: ev.processed || 0, status: ev.quarantined ? 'quarantined' : (pendingCmd ? 'cmd_sent' : 'ok'),
        preview: isHistoryResult ? `Pulled ${ev.processed} historical punch(es) via FkWeb GET_LOG_DATA` : ''
      });
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.includes('application/octet-stream') || parsed.is_hs102) {
        const wire = buildFkWebHttpResponse({ ok: true, transId: parsed.trans_id, responseCode: ev.quarantined ? 'PENDING_APPROVAL' : 'OK', pendingCmd, isHs102: parsed.is_hs102, requestCode: parsed.cmd });
        res.writeHead(200, wire.headers);
        return res.end(wire.body);
      }
      const ack = buildFkWebAck({ ok: true, transId: parsed.trans_id, responseCode: ev.quarantined ? 'PENDING_APPROVAL' : 'OK', pendingCmd });
      const extraHdrs = { response_code: ack.response_code, trans_id: ack.trans_id };
      if (pendingCmd) extraHdrs.cmd_code = pendingCmd.type === 'GetAllGLog' ? 'GET_LOG_DATA' : pendingCmd.type;
      return sendJson(res, 200, { ...ack, ok: true, processed: ev.processed || 0, paused: Boolean(ev.paused), quarantined: Boolean(ev.quarantined) }, extraHdrs);
    }

    // 10c-3. ZKTeco / eSSL / Secureye ADMS Handshake & Command Queue (/iclock/cdata GET, /iclock/getrequest GET)
    if (req.method === 'GET' && pathname === '/iclock/cdata') {
      const sn = String(url.searchParams.get('SN') || '').trim();
      if (sn) {
        const store = readRawStore();
        handleEbknEvent(store, { protocol: 'zkteco_adms', device_sn: sn, cmd: 'handshake', punches: [] }, { remoteIp: clientIp, protocolOverride: 'zkteco_adms' });
        saveStoreACID(store, `adms:${sn}`, 'device', { bypassLockCheck: true, auditAction: 'adms_handshake', auditReason: `ADMS handshake from ${sn}` });
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`GET OPTION FROM: ${sn}\nStamp=0\nOpStamp=0\nErrorDelay=30\nDelay=10\nTransTimes=00:00;14:05\nTransInterval=1\nTransFlag=1111000000\nRealtime=1\nEncrypt=0\n`);
    }

    if (req.method === 'GET' && pathname === '/iclock/getrequest') {
      const sn = String(url.searchParams.get('SN') || '').trim();
      const cmd = sn ? popDeviceCommand(sn) : null;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      if (cmd && cmd.type === 'GetAllGLog') {
        return res.end(`C:${cmd.id}:DATA QUERY ATTLOG\n`);
      }
      return res.end('OK\n');
    }

    if (req.method === 'POST' && pathname === '/iclock/devicecmd') {
      await readRawTextBody(req);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('OK\n');
    }

    // 10d. Real-Time Secure Biometric Device Push (Token/HMAC JSON or ADMS plain-text ATTLOG)
    if (req.method === 'POST' && (pathname === '/api/biometric/push' || pathname === '/iclock/cdata')) {
      const rawText = await readRawTextBody(req);
      const isAdmsPlainText = pathname === '/iclock/cdata' && url.searchParams.get('SN') && !rawText.trim().startsWith('{') && !req.headers['x-device-token'] && !req.headers['x-device-signature'];
      if (isAdmsPlainText) {
        const sn = String(url.searchParams.get('SN') || '').trim();
        const punches = parseAdmsAttlogText(rawText);
        const store = readRawStore();
        const ev = handleEbknEvent(store, { protocol: 'zkteco_adms', device_sn: sn, cmd: 'ATTLOG', punches }, { remoteIp: clientIp, protocolOverride: 'zkteco_adms' });
        saveStoreACID(store, `adms:${sn}`, 'device', {
          bypassLockCheck: true,
          auditAction: ev.quarantined ? 'adms_device_quarantined' : 'adms_live_punch',
          auditReason: `ADMS plain-text ATTLOG (${ev.processed || 0} punch(es)) from ${sn}`
        });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`OK: ${ev.processed || 0}\n`);
      }
      let body = {};
      if (rawText.trim()) {
        try { body = JSON.parse(rawText); } catch (err) { return sendJson(res, 400, { ok: false, error: `Malformed JSON body: ${err.message}` }); }
      }
      const store = readRawStore();
      const deviceId = req.headers['x-device-id'] || url.searchParams.get('SN') || body.device_id || '';
      const token = req.headers['x-device-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() || body.device_token || '';
      const signature = req.headers['x-device-signature'] || '';
      const timestamp = req.headers['x-device-timestamp'] || '';

      const auth = verifyDeviceAuth(store, { deviceId, token, signature, timestamp, rawBody: JSON.stringify(body) });
      if (!auth.ok) {
        appendAudit({ actor: deviceId || 'unknown_device', role: 'device', action: 'biometric_push_rejected', entity_type: 'biometric', entity_id: deviceId, reason: auth.error });
        return sendJson(res, 401, { ok: false, error: auth.error });
      }

      const punches = Array.isArray(body.punches) ? body.punches : [body];
      const results = [];
      for (const p of punches) {
        if (!p || !p.pin) continue;
        results.push(ingestLivePunch(store, {
          device: auth.device,
          pin: p.pin,
          timestamp: p.timestamp || p.ts || new Date().toISOString(),
          verify_mode: p.verify_mode || 'fingerprint',
          in_out_mode: p.in_out_mode || 0
        }));
      }
      saveStoreACID(store, `device:${auth.device.id}`, 'device', {
        bypassLockCheck: true,
        auditAction: 'biometric_live_push',
        auditReason: `Ingested ${results.length} secure live punch(es) via ${auth.auth_mode}`
      });
      return sendJson(res, 200, { ok: true, auth_mode: auth.auth_mode, processed: results.length, results });
    }

    // 10e. Authenticated HR/Admin 1-Click Live Punch Simulator (for setup verification)
    if (req.method === 'POST' && pathname === '/api/biometric/simulate-punch') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const dev = (store.biometric_devices || []).find((d) => d.id === body.device_id) || (store.biometric_devices || [])[0] || null;
      const resPunch = ingestLivePunch(store, {
        device: dev,
        pin: body.pin || store.employees?.[0]?.code || 'CNT-001',
        timestamp: body.timestamp || new Date().toISOString(),
        verify_mode: body.verify_mode || 'fingerprint',
        in_out_mode: body.in_out_mode || 0
      });
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_punch_simulated',
        auditReason: `Simulated on-time check-in for ${resPunch.punch.employee_code}`
      });
      return sendJson(res, 200, { ok: true, ...resPunch, live_board: getLiveAttendanceBoard(store) });
    }

    // 10f. Sample Biometric Excel (.xlsx) Download & Auto-Arrange Excel Importer
    if (req.method === 'GET' && pathname === '/api/biometric/sample-xlsx') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const ym = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      const buf = generateSampleBiometricXlsx(readRawStore(), ym);
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="Sample_Biometric_Attendance_${ym}.xlsx"`,
        'Content-Length': buf.length
      }));
      return res.end(buf);
    }

    if (req.method === 'POST' && pathname === '/api/biometric/import-excel') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const buf = body.file_base64
        ? Buffer.from(String(body.file_base64), 'base64')
        : Buffer.from(String(body.raw_text || ''), 'utf8');
      const result = parseBiometricExcelAuto({
        buffer: buf,
        filename: body.filename || 'biometric.xlsx',
        store,
        targetMonth: body.month || '',
        debounceMinutes: Number(body.debounce_minutes || 3)
      });
      if (!result.ok) return sendJson(res, 400, result);

      if (body.apply && body.month) {
        const mobj = store.payroll_months?.[body.month];
        if (!mobj) return sendJson(res, 404, { ok: false, error: `Target payroll month ${body.month} not found` });
        if (mobj.status === 'locked' || mobj.status === 'paid') {
          return sendJson(res, 409, { ok: false, error: `Cannot apply biometric import to ${mobj.status.toUpperCase()} month ${body.month}` });
        }
        let applied = 0;
        for (const row of result.employee_summary) {
          if (!row.employee_id) continue;
          const rec = (mobj.records || []).find((r) => r.employee_id === row.employee_id);
          if (rec) {
            rec.present_from_system = row.present_days;
            rec.late_count = row.late_count;
            rec.late_deduction_days = row.late_deduction_days;
            if (row.cl_days > 0) rec.cl_used = row.cl_days;
            applied += 1;
          }
        }
        store.biometric_imports = store.biometric_imports || [];
        store.biometric_imports.unshift({
          id: `bio-xlsx-${Date.now()}`,
          month: body.month,
          filename: body.filename || 'biometric.xlsx',
          layout: result.detected_layout,
          stats: result.stats,
          applied_employees: applied,
          imported_by: sess.user.username,
          imported_at: new Date().toISOString()
        });
        saveStoreACID(store, sess.user.username, sess.user.role, {
          auditAction: 'biometric_excel_imported',
          auditReason: `Auto-arranged ${body.filename || 'Excel'} (${result.detected_layout}) into ${body.month} (${applied} staff)`
        });
        result.applied_employees = applied;
      }
      return sendJson(res, 200, result);
    }

    // 10f-1. 1-Click Historical Biometric Importer (S-FB4K USB GLOG_*.txt / .dat & ONtime Excel/CSV -> live_punches)
    if (req.method === 'POST' && pathname === '/api/biometric/import-history') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const filename = String(body.filename || body.file_name || 'GLOG_001.txt').trim();
      const buf = body.file_base64
        ? Buffer.from(String(body.file_base64), 'base64')
        : Buffer.from(String(body.raw_text || ''), 'utf8');
      const result = parseAndIngestBiometricHistoryFile(store, {
        buffer: buf,
        filename,
        device_id: String(body.device_id || ''),
        branch: String(body.branch || ''),
        mode: String(body.mode || 'all'),
        date: String(body.date || ''),
        month: String(body.month || ''),
        from_date: String(body.from_date || ''),
        to_date: String(body.to_date || ''),
        employee_id: String(body.employee_id || ''),
        pin: String(body.pin || '')
      });
      if (!result.ok) return sendJson(res, 400, result);
      if (result.imported > 0) {
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'biometric_history_imported',
          auditReason: `Imported ${result.imported} historical punch(es) from ${filename} (${result.detected_format}, branch=${result.branch})`
        });
      }
      return sendJson(res, 200, {
        ...result,
        live_board: getLiveAttendanceBoard(store),
        recent_punches: (store.biometric_live_punches || []).slice(0, 30),
        unmapped_pins: getUnmappedLivePins(store)
      });
    }

    // 10f-1b. Pre-Configured Windows 11 Native SBXPCDLL LAN Pull Bridge Download (No secrets embedded)
    if (req.method === 'GET' && pathname === '/api/biometric/windows-bridge') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const scriptPath = path.join(PAYROLL_ROOT, 'scripts', 'sbxpc_bridge.ps1');
      if (!fs.existsSync(scriptPath)) {
        return sendJson(res, 404, { ok: false, error: 'Windows SBXPC bridge script not found on disk' });
      }
      const store = readRawStore();
      const reqDevId = String(url.searchParams.get('device_id') || '').trim();
      const devs = store.biometric_devices || [];
      const dev = (reqDevId && reqDevId !== 'ALL')
        ? devs.find((d) => d.id === reqDevId || d.serial_number === reqDevId)
        : (devs.find((d) => d.active !== false) || devs[0] || null);
      const netInfo = getLocalNetworkInfo();
      const serverHost = String(netInfo.primary_ip || '127.0.0.1').replace(/[^0-9A-Za-z._-]/g, '') || '127.0.0.1';
      const serverPort = Number(process.env.HRMS_EBKN_HTTP_PORT || 8080);
      const devIp = String(dev?.ip || '192.168.29.224').replace(/[^0-9A-Za-z._-]/g, '') || '192.168.29.224';
      const devPort = Number(dev?.port || 5005) || 5005;
      const devSn = String(dev?.serial_number || dev?.id || '102022030000365').replace(/[^0-9A-Za-z_-]/g, '');

      let scriptText = fs.readFileSync(scriptPath, 'utf8');
      scriptText = scriptText
        .replace(/\[string\]\$DeviceIp\s*=\s*"[^"]*"/, `[string]$DeviceIp = "${devIp}"`)
        .replace(/\[int\]\$DevicePort\s*=\s*\d+/, `[int]$DevicePort = ${devPort}`)
        .replace(/\[string\]\$DeviceSn\s*=\s*"[^"]*"/, `[string]$DeviceSn = "${devSn}"`)
        .replace(/\[string\]\$ServerHost\s*=\s*"[^"]*"/, `[string]$ServerHost = "${serverHost}"`)
        .replace(/\[int\]\$ServerPort\s*=\s*\d+/, `[int]$ServerPort = ${serverPort}`);

      const outBuf = Buffer.from(scriptText, 'utf8');
      const safeSn = devSn || 'Device';
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="SimpleHR_SBXPC_LAN_Pull_${safeSn}.ps1"`,
        'Content-Length': outBuf.length,
        'Cache-Control': 'no-store'
      }));
      return res.end(outBuf);
    }

    // 10f-2. Dedicated Biometric Management Hub APIs: Punch CRUD, Daily Cell Remarks, Export, AI Audit & Attendance Sync
    if (req.method === 'GET' && pathname === '/api/biometric/punches') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const store = readRawStore();
      const punches = listManagedPunches(store, {
        month: url.searchParams.get('month') || '',
        date: url.searchParams.get('date') || '',
        employeeId: url.searchParams.get('employee_id') || '',
        deviceId: url.searchParams.get('device_id') || '',
        search: url.searchParams.get('search') || '',
        limit: Number(url.searchParams.get('limit') || 500)
      });
      return sendJson(res, 200, { ok: true, punches, total: punches.length });
    }

    if (req.method === 'POST' && pathname === '/api/biometric/punches') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const out = addManualPunch(store, {
        employee_id: body.employee_id || '',
        pin: body.pin || '',
        device_id: body.device_id || 'MANUAL-ENTRY',
        timestamp: body.timestamp || '',
        in_out_mode: body.in_out_mode,
        verify_mode: body.verify_mode || 'manual_hr',
        remark: body.remark || '',
        actor: sess.user.username
      });
      if (!out.ok) return sendJson(res, 400, out);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_manual_punch_added',
        auditReason: `Manual punch added for ${out.punch.employee_name || out.punch.pin} at ${out.punch.timestamp}`
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/biometric/punches/')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const punchId = decodeURIComponent(pathname.replace('/api/biometric/punches/', ''));
      const body = await readBody(req);
      const store = readRawStore();
      const out = editManagedPunch(store, punchId, body, sess.user.username);
      if (!out.ok) return sendJson(res, out.error.includes('not found') ? 404 : 400, out);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_punch_edited',
        auditReason: `Edited punch ${punchId} (${out.punch.employee_name || out.punch.pin})`
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/biometric/punches/')) {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const punchId = decodeURIComponent(pathname.replace('/api/biometric/punches/', ''));
      const store = readRawStore();
      const out = deleteManagedPunch(store, punchId);
      if (!out.ok) return sendJson(res, 404, out);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_punch_deleted',
        auditReason: `Deleted punch ${punchId} (${out.removed?.employee_name || out.removed?.pin || ''})`
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/daily-grid') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const ym = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      const grid = getDailyRemarksGrid(readRawStore(), ym);
      return sendJson(res, 200, { ok: true, ...grid });
    }

    if (req.method === 'PUT' && pathname === '/api/biometric/daily-remark') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const out = saveDailyCellRemark(store, {
        month: body.month || '',
        employee_id: body.employee_id || '',
        date: body.date || '',
        remark: body.remark || '',
        status_override: body.status_override || '',
        actor: sess.user.username
      });
      if (!out.ok) return sendJson(res, 400, out);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'biometric_daily_remark_saved',
        auditReason: `Saved daily remark for ${body.employee_id} on ${body.date}`
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/export-punches') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const ym = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      const format = String(url.searchParams.get('format') || 'xlsx').toLowerCase();
      if (!['xlsx', 'csv', 'json'].includes(format)) {
        return sendJson(res, 400, { ok: false, error: 'Unsupported format. Use xlsx, csv, or json.' });
      }
      const exp = exportBiometricPunches(readRawStore(), { month: ym, format });
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: `biometric_punches_exported_${format}`,
        entity_type: 'biometric',
        entity_id: ym
      });
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': exp.contentType,
        'Content-Disposition': `attachment; filename="${exp.filename}"`,
        'Content-Length': exp.buffer.length,
        'Cache-Control': 'no-store'
      }));
      return res.end(exp.buffer);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/summary') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const resData = buildFirstInLastOutSummary(readRawStore(), {
        mode: url.searchParams.get('mode') || 'monthwise',
        month: url.searchParams.get('month') || '',
        date: url.searchParams.get('date') || '',
        fromDate: url.searchParams.get('from_date') || '',
        toDate: url.searchParams.get('to_date') || '',
        branch: url.searchParams.get('branch') || '',
        employeeId: url.searchParams.get('employee_id') || '',
        pin: url.searchParams.get('pin') || '',
        deviceId: url.searchParams.get('device_id') || '',
        search: url.searchParams.get('search') || ''
      });
      return sendJson(res, 200, resData);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/individual') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const resData = getIndividualPunchDetails(readRawStore(), {
        employeeId: url.searchParams.get('employee_id') || '',
        pin: url.searchParams.get('pin') || '',
        mode: url.searchParams.get('mode') || 'monthwise',
        month: url.searchParams.get('month') || '',
        date: url.searchParams.get('date') || '',
        fromDate: url.searchParams.get('from_date') || '',
        toDate: url.searchParams.get('to_date') || ''
      });
      return sendJson(res, 200, resData);
    }

    if (req.method === 'GET' && pathname === '/api/biometric/export-summary') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const format = String(url.searchParams.get('format') || 'xlsx').toLowerCase();
      if (!['xlsx', 'csv'].includes(format)) {
        return sendJson(res, 400, { ok: false, error: 'Unsupported format. Use xlsx or csv.' });
      }
      const exp = exportFirstInLastOutReport(readRawStore(), {
        format,
        mode: url.searchParams.get('mode') || 'monthwise',
        month: url.searchParams.get('month') || '',
        date: url.searchParams.get('date') || '',
        fromDate: url.searchParams.get('from_date') || '',
        toDate: url.searchParams.get('to_date') || '',
        branch: url.searchParams.get('branch') || '',
        employeeId: url.searchParams.get('employee_id') || '',
        pin: url.searchParams.get('pin') || '',
        deviceId: url.searchParams.get('device_id') || '',
        search: url.searchParams.get('search') || ''
      });
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: `biometric_summary_exported_${format}`,
        entity_type: 'biometric',
        entity_id: url.searchParams.get('employee_id') || url.searchParams.get('mode') || 'summary'
      });
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': exp.contentType,
        'Content-Disposition': `attachment; filename="${exp.filename}"`,
        'Content-Length': exp.buffer.length,
        'Cache-Control': 'no-store'
      }));
      return res.end(exp.buffer);
    }

    if (req.method === 'POST' && pathname === '/api/biometric/ai-audit') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      const ym = body.month || new Date().toISOString().slice(0, 7);
      const store = readRawStore();
      const audit = runBiometricAiAudit(store, { month: ym });
      const sentinel = runSentinelScan(store, { activeMonth: ym, recordLearning: true });
      return sendJson(res, 200, { ok: true, audit, sentinel });
    }

    if (req.method === 'GET' && pathname === '/api/biometric/sync-attendance/preview') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const ym = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
      const preview = buildAttendanceSyncPreview(readRawStore(), ym);
      return sendJson(res, 200, { ok: true, ...preview });
    }

    if (req.method === 'POST' && pathname === '/api/biometric/sync-attendance') {
      const sess = requireAuth(req, res, 'import_biometric', true);
      if (!sess) return;
      const body = await readBody(req);
      const ym = body.month || new Date().toISOString().slice(0, 7);
      const store = readRawStore();
      const out = syncBiometricToAttendance(store, {
        month: ym,
        employee_ids: Array.isArray(body.employee_ids) ? body.employee_ids : null,
        only_with_bio_data: body.only_with_bio_data !== false,
        actor: sess.user.username
      });
      if (!out.ok) return sendJson(res, out.status || 400, out);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        auditAction: 'biometric_synced_to_attendance',
        auditReason: `Synced ${out.synced_employees} staff from Biometric Hub into Attendance Management (${ym})`
      });
      const sentinel = runSentinelScan(store, { activeMonth: ym, recordLearning: true });
      return sendJson(res, 200, { ...out, sentinel });
    }

    // 10g. Employee Bulk Suite: Sample Excel, Bulk Export Excel, Bulk Upload/Import/Update + On-Device AI Fix + Bulk Edit
    if (req.method === 'GET' && pathname === '/api/employees/bulk/sample-xlsx') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const buf = generateEmployeeSampleXlsx();
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="HRMS_Employee_Bulk_Sample.xlsx"',
        'Content-Length': buf.length
      }));
      return res.end(buf);
    }

    if (req.method === 'GET' && pathname === '/api/employees/bulk/export-xlsx') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const wantUnmask = url.searchParams.get('unmask') === '1';
      if (wantUnmask && !hasPermission(sess.user.role, 'reveal_pii')) {
        return sendJson(res, 403, { ok: false, error: 'Your role cannot export unmasked PII' });
      }
      const out = exportEmployeesXlsx(readRawStore(), {
        filter: {
          status: url.searchParams.get('status') || 'ALL',
          branch: url.searchParams.get('branch') || 'ALL',
          dept: url.searchParams.get('dept') || 'ALL'
        },
        unmaskPii: wantUnmask
      });
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: 'employees_bulk_exported_xlsx',
        entity_type: 'employee',
        entity_id: `count:${out.count}`,
        details: { unmasked: wantUnmask }
      });
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="HRMS_Employees_Bulk_${new Date().toISOString().slice(0, 10)}.xlsx"`,
        'Content-Length': out.buffer.length
      }));
      return res.end(out.buffer);
    }

    if (req.method === 'POST' && pathname === '/api/employees/bulk/parse') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const buf = body.file_base64
        ? Buffer.from(String(body.file_base64), 'base64')
        : Buffer.from(String(body.raw_text || ''), 'utf8');
      const result = await parseEmployeeBulkExcel({
        buffer: buf,
        filename: body.filename || 'employees.xlsx',
        store: readRawStore(),
        autoFixAi: Boolean(body.auto_fix_ai),
        aiOptions: body.ai_options || {}
      });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (req.method === 'POST' && pathname === '/api/employees/bulk/ai-fix') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const allowedBranches = (store.policies?.branches || []).map((b) => b.name);
      const aiRes = await fixEmployeeRowsWithLocalAi(body.rows || [], {
        allowedBranches: allowedBranches.length ? allowedBranches : ['Tamluk', 'Contai', 'Kolkata'],
        useLlm: Boolean(body.use_llm),
        providerId: body.provider_id || '',
        model: body.model || ''
      });
      const evalRes = evaluateBulkRows(aiRes.rows, store);
      return sendJson(res, 200, {
        ok: true,
        ai_report: {
          on_device_only: true,
          llm_used: aiRes.llm_used,
          engine_note: aiRes.engine_note,
          fixes_count: aiRes.fixes_count,
          fixes: aiRes.fixes
        },
        ...evalRes
      });
    }

    if (req.method === 'POST' && pathname === '/api/employees/bulk/apply') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const applied = applyEmployeeBulkImport(store, body.rows || []);
      if (!applied.ok) return sendJson(res, 400, applied);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'employees_bulk_import_applied',
        auditReason: `Bulk Excel import: ${applied.inserted} inserted, ${applied.updated} updated, ${applied.skipped} skipped`
      });
      return sendJson(res, 200, applied);
    }

    if (req.method === 'POST' && pathname === '/api/employees/bulk/edit') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const resEdit = applyInAppBulkEdit(store, { employeeIds: body.employee_ids || [], patch: body.patch || {} });
      if (!resEdit.ok) return sendJson(res, 400, resEdit);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'employees_bulk_edited',
        auditReason: `In-app bulk edit applied to ${resEdit.modified_count} employee(s)`
      });
      return sendJson(res, 200, resEdit);
    }

    // 10c. Reports Studio v2.12 — Catalog, Live Preview & Custom Column Export (XLSX / PDF / CSV / JSON)
    if (req.method === 'GET' && pathname === '/api/reports/catalog') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const store = ensureCompaniesModel(readRawStore());
      const catalog = getReportCatalog(store);
      return sendJson(res, 200, {
        ok: true,
        can_unmask_pii: hasPermission(sess.user.role, 'reveal_pii'),
        ...catalog
      });
    }

    if (req.method === 'POST' && pathname === '/api/reports/preview') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = ensureCompaniesModel(readRawStore());
      const canUnmask = hasPermission(sess.user.role, 'reveal_pii');
      const unmask = Boolean(body.unmask_pii) && canUnmask;
      const ds = buildReportDataset(store, {
        report_id: body.report_id,
        columns: Array.isArray(body.columns) ? body.columns : undefined,
        filters: body.filters || {},
        sort_by: body.sort_by || '',
        sort_dir: body.sort_dir || 'asc',
        unmask_pii: unmask
      });
      if (!ds.ok) return sendJson(res, 400, ds);
      const maxPreview = Math.min(Math.max(Number(body.limit) || 100, 10), 250);
      return sendJson(res, 200, {
        ok: true,
        report: ds.report,
        company_name: ds.company_name,
        period_label: ds.period_label,
        period_mode: ds.period_mode,
        months_included: ds.months_included || [],
        ym: ds.ym,
        columns: ds.columns,
        rows: ds.rows.slice(0, maxPreview),
        preview_count: Math.min(ds.rows.length, maxPreview),
        row_count: ds.row_count,
        totals: ds.totals,
        kpis: ds.kpis,
        generated_at: ds.generated_at,
        pii_unmasked: unmask
      });
    }

    if (req.method === 'POST' && pathname === '/api/reports/export') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      const format = String(body.format || 'xlsx').toLowerCase();
      if (!['xlsx', 'pdf', 'csv', 'json'].includes(format)) {
        return sendJson(res, 400, { ok: false, error: 'Unsupported format. Use xlsx, pdf, csv, or json.' });
      }
      const store = ensureCompaniesModel(readRawStore());
      const canUnmask = hasPermission(sess.user.role, 'reveal_pii');
      const unmask = Boolean(body.unmask_pii) && canUnmask;
      const ds = buildReportDataset(store, {
        report_id: body.report_id,
        columns: Array.isArray(body.columns) ? body.columns : undefined,
        filters: body.filters || {},
        sort_by: body.sort_by || '',
        sort_dir: body.sort_dir || 'asc',
        unmask_pii: unmask
      });
      if (!ds.ok) return sendJson(res, 400, ds);
      const includeTotals = body.include_totals !== false;
      const safeComp = String(ds.company_name || 'Company').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'Company';
      const safePeriod = String(ds.period_slug || ds.ym || ds.period_label || new Date().toISOString().slice(0, 10)).replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 28);
      const baseName = `SimpleHR_${ds.report.id}_${safeComp}_${safePeriod}`;
      let buf;
      let mime;
      let ext = format;
      if (format === 'xlsx') {
        buf = exportReportXlsx(ds, { includeTotals });
        mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      } else if (format === 'pdf') {
        buf = exportReportPdf(ds, { includeTotals });
        mime = 'application/pdf';
      } else if (format === 'csv') {
        buf = exportReportCsv(ds, { includeTotals });
        mime = 'text/csv; charset=utf-8';
      } else {
        buf = exportReportJson(ds);
        mime = 'application/json; charset=utf-8';
      }
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: `report_exported_${format}`,
        entity_type: 'report',
        entity_id: ds.report.id,
        details: `${ds.report.title} (${format.toUpperCase()}, ${ds.columns.length} cols, ${ds.row_count} rows)`
      });
      applySecurityHeaders(res, mime, {
        'Content-Disposition': `attachment; filename="${baseName}.${ext}"`,
        'Content-Length': String(buf.length)
      });
      res.writeHead(200);
      return res.end(buf);
    }

    // 11. Bank Payout UTR Reconciliation Matcher
    if (req.method === 'POST' && pathname.startsWith('/api/reconcile/bank/')) {
      const sess = requireAuth(req, res, 'reconcile_bank', true);
      if (!sess) return;
      const ym = pathname.replace('/api/reconcile/bank/', '').replace(/[^0-9-]/g, '');
      const body = await readBody(req);
      const store = readRawStore();
      const result = reconcileBankConfirmationCsv(store, ym, body.csv_text || '');
      if (result.ok && body.apply && result.matched_count > 0) {
        saveStoreACID(store, sess.user.username, sess.user.role, {
          bypassLockCheck: true,
          auditAction: 'bank_utr_reconciled',
          auditReason: `Reconciled ${result.matched_count} UTRs for ${ym}`
        });
      }
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    // 12. Audit Log Viewer & Point-in-Time Backups
    if (req.method === 'GET' && pathname === '/api/audit') {
      const sess = requireAuth(req, res, 'view_audit');
      if (!sess) return;
      const entityType = url.searchParams.get('entity_type') || '';
      const entityId = url.searchParams.get('entity_id') || '';
      const limit = Math.min(500, Number(url.searchParams.get('limit') || 150));
      return sendJson(res, 200, { ok: true, logs: readAuditLogs({ limit, entity_type: entityType, entity_id: entityId }) });
    }

    if (req.method === 'GET' && pathname === '/api/backups') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      return sendJson(res, 200, { ok: true, backups: listBackups() });
    }

    if (req.method === 'POST' && pathname === '/api/backups/create') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      const out = createBackupSnapshot(body.label || 'manual', sess.user.username);
      return sendJson(res, 200, out);
    }

    if (req.method === 'POST' && pathname === '/api/backups/restore') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      const out = restoreBackupSnapshot(body.filename, sess.user.username, sess.user.role);
      return sendJson(res, out.ok ? 200 : 400, out);
    }

    // 12b. Unified Cloud Sync (Direct Google Drive OAuth 2.0 PKCE + Encrypted Sync Folder)
    if (req.method === 'GET' && pathname === '/api/cloud-sync/status') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      const redirectHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
      return sendJson(res, 200, {
        ok: true,
        config: getSanitizedConfig(),
        detected_folders: detectCloudSyncFolders(),
        redirect_uri: `http://${redirectHost}:${PORT}/api/cloud-sync/google/callback`
      });
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/settings') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const config = updateSyncSettings(body || {});
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'cloud_sync_settings_updated', entity_type: 'cloud_sync' });
        return sendJson(res, 200, { ok: true, config });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/cloud-sync/folder/inspect') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      try {
        const fp = url.searchParams.get('folder_path') || '';
        return sendJson(res, 200, inspectSyncFolder(fp));
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/folder/push') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = pushToSyncFolder({
          folderPath: body.folder_path,
          passphrase: body.passphrase,
          actor: sess.user.username,
          force: Boolean(body.force)
        });
        return sendJson(res, out.conflict ? 409 : 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/folder/pull') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = pullFromSyncFolder({
          folderPath: body.folder_path,
          passphrase: body.passphrase,
          actor: sess.user.username,
          force: Boolean(body.force)
        });
        if (out.conflict) return sendJson(res, 409, out);
        const activeUser = findUser(sess.user.username) || sess.user;
        const { session, cookieHeader } = createSession(activeUser);
        return sendJson(res, 200, { ...out, csrfToken: session.csrfToken }, { 'Set-Cookie': cookieHeader });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/auth-url') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      try {
        const out = startGoogleOAuth({ host: HOST, port: PORT });
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/cloud-sync/google/callback') {
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const oauthErr = url.searchParams.get('error') || '';
      const result = await completeGoogleOAuth({ code, state, error: oauthErr });
      const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const title = result.ok ? 'Google Drive Connected' : 'Google Sign-In Failed';
      const msg = result.ok
        ? `Connected to ${esc(result.account_email || 'your Google Account')}. You can return to Simple HR now.`
        : esc(result.error || 'Authentication failed.');
      const payloadJson = JSON.stringify({ type: 'simplehr_google_oauth', ok: Boolean(result.ok), email: result.account_email || '', error: result.error || '' }).replace(/</g, '\\u003c');
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>${title} — Simple HR</title>`
        + `<style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}`
        + `.card{background:#1e293b;border:1px solid #334155;border-radius:14px;max-width:460px;padding:28px;text-align:center;box-shadow:0 20px 45px rgba(0,0,0,.35)}`
        + `h1{margin:0 0 10px;font-size:20px}p{color:#cbd5e1;font-size:14px;line-height:1.5;margin:0 0 20px}`
        + `a{display:inline-block;padding:10px 18px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600;font-size:14px}</style></head>`
        + `<body><div class="card"><h1>${title}</h1><p>${msg}</p><a href="/">Return to Simple HR</a></div>`
        + `<script>try{if(window.opener){window.opener.postMessage(${payloadJson},window.location.origin);setTimeout(function(){window.close();},1200);}}catch(e){console.warn(e);}</script></body></html>`;
      res.writeHead(result.ok ? 200 : 400, applySecurityHeaders({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      }));
      return res.end(html);
    }

    if (req.method === 'GET' && pathname === '/api/cloud-sync/google/inspect') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      try {
        const out = await inspectGoogleDriveRemote();
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/push') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = await pushToGoogleDrive({
          passphrase: body.passphrase,
          actor: sess.user.username,
          force: Boolean(body.force)
        });
        return sendJson(res, out.conflict ? 409 : 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/pull') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = await pullFromGoogleDrive({
          passphrase: body.passphrase,
          actor: sess.user.username,
          force: Boolean(body.force)
        });
        if (out.conflict) return sendJson(res, 409, out);
        const activeUser = findUser(sess.user.username) || sess.user;
        const { session, cookieHeader } = createSession(activeUser);
        return sendJson(res, 200, { ...out, csrfToken: session.csrfToken }, { 'Set-Cookie': cookieHeader });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }


    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/import-credentials') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readJsonBody(req);
      const config = cloudSyncEngine.importGoogleCredentialsJson(body.credentials || body);
      db.appendAudit(sess.user.username, sess.user.role, 'CLOUD_SYNC_IMPORT_GOOGLE_CREDENTIALS', 'cloud_sync', 'Imported Google OAuth credentials JSON');
      return sendJson(res, 200, { ok: true, config });
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/sync') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readJsonBody(req);
      const result = await cloudSyncEngine.smartSyncGoogleDrive({
        passphrase: body.passphrase,
        actor: sess.user.username
      });
      if (!result.ok && result.conflict) {
        return sendJson(res, 409, result);
      }
      db.appendAudit(sess.user.username, sess.user.role, 'CLOUD_SYNC_GOOGLE_SMART_SYNC', 'cloud_sync', result.message || result.action || 'Synced');
      return sendJson(res, 200, { ...result, config: cloudSyncEngine.getSanitizedConfig() });
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/disconnect') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      const config = disconnectGoogleDrive({ clearCredentials: Boolean(body.clear_credentials) });
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'google_drive_disconnected', entity_type: 'cloud_sync' });
      return sendJson(res, 200, { ok: true, config });
    }

    // 13. Guard against path traversal & unknown /api/* routes
    if (req.url.includes('..') || pathname.includes('..')) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden path' });
    }
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { ok: false, error: 'API route not found' });
    }

    // 14. Static Files (including canonical shared payroll_math.js)
    if (req.method === 'GET' && pathname === '/payroll_math.js') {
      const mathPath = path.join(__dirname, 'lib', 'payroll_math.js');
      if (fs.existsSync(mathPath)) return serveStatic(res, mathPath, MIME['.js']);
    }
    let target = pathname === '/' ? '/index.html' : pathname;
    target = path.normalize(target).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(PUBLIC_DIR, target);
    if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      return serveStatic(res, filePath, MIME[ext] || 'application/octet-stream');
    }

    return serveStatic(res, path.join(PUBLIC_DIR, 'index.html'), MIME['.html']);
  } catch (err) {
    if (err && err.message === 'Invalid JSON payload') {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
    if (err && err.message === 'Payload too large') {
      return sendJson(res, 413, { ok: false, error: err.message });
    }
    const errorId = `ERR-${Date.now().toString(36).toUpperCase()}`;
    console.error(`[HRMS 500] ${errorId} ${req.method} ${pathname}:`, err && err.stack ? err.stack : err);
    return sendJson(res, 500, { ok: false, error: 'Internal server error', error_id: errorId });
  }
});

// Slowloris & Socket Exhaustion Timeouts
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;

const activeLanServers = [];

function startOptionalEbknLanListeners() {
  if (process.env.HRMS_BIO_LAN === '0') return;
  const lanHttpPort = Number(process.env.HRMS_EBKN_HTTP_PORT || 8080);
  const wsPort = Number(process.env.HRMS_EBKN_WS_PORT || 8089);
  const tcpPort = Number(process.env.HRMS_EBKN_TCP_PORT || 5005);
  const bioBase = ['http', '://', '127.0.0.1:', lanHttpPort].join('');

  // Dedicated Biometric-only LAN HTTP Receiver (0.0.0.0:8080) — NEVER serves payroll UI or admin APIs
  const bioHttpServer = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', bioBase);
      const p = reqUrl.pathname;
      const remoteIp = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');

      if (req.method === 'GET' && p === '/iclock/cdata') {
        const sn = String(reqUrl.searchParams.get('SN') || '').trim();
        if (sn) {
          const store = readRawStore();
          handleEbknEvent(store, { protocol: 'zkteco_adms', device_sn: sn, cmd: 'handshake', punches: [] }, { remoteIp, protocolOverride: 'zkteco_adms' });
          saveStoreACID(store, `adms:${sn}`, 'device', { bypassLockCheck: true, auditAction: 'adms_handshake', auditReason: `LAN ADMS handshake from ${sn}` });
        }
        recordBioTraffic({ ip: remoteIp, port: lanHttpPort, protocol: 'zkteco_adms', method: 'GET', path: p, request_code: 'handshake', device_sn: sn, status: 'ok' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`GET OPTION FROM: ${sn}\nStamp=0\nOpStamp=0\nErrorDelay=30\nDelay=10\nTransTimes=00:00;14:05\nTransInterval=1\nTransFlag=1111000000\nRealtime=1\nEncrypt=0\n`);
      }

      if (req.method === 'GET' && p === '/iclock/getrequest') {
        const sn = String(reqUrl.searchParams.get('SN') || '').trim();
        const cmd = sn ? popDeviceCommand(sn) : null;
        recordBioTraffic({ ip: remoteIp, port: lanHttpPort, protocol: 'zkteco_adms', method: 'GET', path: p, request_code: 'getrequest', device_sn: sn, status: cmd ? 'cmd_sent' : 'ok' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(cmd && cmd.type === 'GetAllGLog' ? `C:${cmd.id}:DATA QUERY ATTLOG\n` : 'OK\n');
      }

      if (req.method === 'POST' && p === '/iclock/devicecmd') {
        const rawBuf = await readRawBufferBody(req);
        recordBioTraffic({ ip: remoteIp, port: lanHttpPort, protocol: 'zkteco_adms', method: 'POST', path: p, request_code: 'devicecmd', bytes: rawBuf.length, status: 'ok' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('OK\n');
      }

      if (req.method === 'POST' && p === '/iclock/cdata') {
        const rawText = await readRawTextBody(req);
        const sn = String(reqUrl.searchParams.get('SN') || '').trim();
        const punches = parseAdmsAttlogText(rawText);
        const store = readRawStore();
        const ev = handleEbknEvent(store, { protocol: 'zkteco_adms', device_sn: sn, cmd: 'ATTLOG', punches }, { remoteIp, protocolOverride: 'zkteco_adms' });
        saveStoreACID(store, `adms:${sn}`, 'device', {
          bypassLockCheck: true,
          auditAction: ev.quarantined ? 'adms_device_quarantined' : 'adms_live_punch',
          auditReason: `LAN ADMS ATTLOG (${ev.processed || 0} punch(es)) from ${sn}`
        });
        recordBioTraffic({ ip: remoteIp, port: lanHttpPort, protocol: 'zkteco_adms', method: 'POST', path: p, request_code: 'ATTLOG', device_sn: sn, bytes: Buffer.byteLength(rawText), punches: ev.processed || 0, status: ev.quarantined ? 'quarantined' : 'ok' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`OK: ${ev.processed || 0}\n`);
      }

      // Accept ALL other POST paths on dedicated biometric port 8080 (/, /ebkn, /hdata.aspx, absolute URI http://<host>, etc.)
      if (req.method === 'POST') {
        const rawBuf = await readRawBufferBody(req);
        const parsed = parseFkWebPayload(rawBuf, req.headers);
        if (!parsed.device_sn) {
          recordBioTraffic({ ip: remoteIp, port: lanHttpPort, protocol: parsed.protocol, method: 'POST', path: p, request_code: parsed.cmd, bytes: rawBuf.length, status: 'missing_sn', preview: rawBuf.subarray(0, 80).toString('utf8') });
          res.writeHead(400, { 'Content-Type': 'application/json', Connection: 'close' });
          return res.end(JSON.stringify({ ok: false, error: 'Missing DeviceSN' }));
        }
        const store = readRawStore();
        const ev = handleEbknEvent(store, parsed, { remoteIp, protocolOverride: parsed.protocol });
        const isHistoryResult = String(parsed.cmd || '').toLowerCase() === 'send_cmd_result' && (ev.processed || 0) > 0;
        saveStoreACID(store, `ebkn:${parsed.device_sn}`, 'device', {
          bypassLockCheck: true,
          auditAction: ev.quarantined ? 'ebkn_device_quarantined' : (isHistoryResult ? 'ebkn_history_pull_received' : (ev.processed > 0 ? 'ebkn_live_punch' : 'ebkn_device_heartbeat')),
          auditReason: `LAN ${parsed.protocol} ${parsed.cmd} from ${parsed.device_sn} (${remoteIp})${isHistoryResult ? ` — ${ev.processed} historical punch(es)` : ''}`
        });
        const isCmdPoll = String(parsed.cmd || '').toLowerCase() === 'receive_cmd';
        const pendingCmd = (!ev.quarantined && (isCmdPoll || parsed.punches.length === 0)) ? popDeviceCommand(parsed.device_sn) : null;
        recordBioTraffic({
          ip: remoteIp, port: lanHttpPort, protocol: parsed.protocol, method: 'POST', path: p,
          request_code: parsed.cmd, device_sn: parsed.device_sn, bytes: rawBuf.length,
          punches: ev.processed || 0, status: ev.quarantined ? 'quarantined' : (pendingCmd ? 'cmd_sent' : 'ok'),
          preview: isHistoryResult ? `Pulled ${ev.processed} historical punch(es) via FkWeb GET_LOG_DATA` : ''
        });
        const ct = String(req.headers['content-type'] || '').toLowerCase();
        if (ct.includes('application/json') && !parsed.is_hs102) {
          const ack = buildFkWebAck({ ok: true, transId: parsed.trans_id, responseCode: ev.quarantined ? 'PENDING_APPROVAL' : 'OK', pendingCmd });
          const hdrs = { 'Content-Type': 'application/json', Connection: 'close', response_code: ack.response_code, trans_id: ack.trans_id };
          if (pendingCmd) hdrs.cmd_code = pendingCmd.type === 'GetAllGLog' ? 'GET_LOG_DATA' : pendingCmd.type;
          res.writeHead(200, hdrs);
          return res.end(JSON.stringify({ ...ack, ok: true, processed: ev.processed || 0 }));
        }
        const wire = buildFkWebHttpResponse({ ok: true, transId: parsed.trans_id, responseCode: ev.quarantined ? 'PENDING_APPROVAL' : 'OK', pendingCmd, isHs102: parsed.is_hs102, requestCode: parsed.cmd });
        res.writeHead(200, wire.headers);
        return res.end(wire.body);
      }

      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
      res.end('Simple HR Biometric Receiver OK\n');
    } catch (err) {
      console.warn('[HRMS Bio HTTP] request error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ ok: false, error: 'Biometric receiver error' }));
    }
  });
  bioHttpServer.on('error', (err) => console.warn(`[HRMS Bio HTTP] Port ${lanHttpPort} unavailable: ${err.message}`));
  bioHttpServer.listen(lanHttpPort, '0.0.0.0', () => {
    console.log(`[HRMS Bio HTTP] Secureye/EBKN & ADMS LAN Receiver listening on 0.0.0.0:${lanHttpPort}`);
  });
  activeLanServers.push(bioHttpServer);

  const wsServer = http.createServer((_req, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain' });
    res.end('Upgrade Required (EBKN F500 WebSocket)');
  });
  wsServer.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) return socket.destroy();
    const accept = computeWsAcceptKey(key);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    let pendingBuf = Buffer.alloc(0);
    const remoteIp = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
    recordBioTraffic({ ip: remoteIp, port: wsPort, protocol: 'ebkn_ws', method: 'WS', path: req.url || '/', request_code: 'upgrade', status: 'connected' });
    socket.on('data', (chunk) => {
      pendingBuf = Buffer.concat([pendingBuf, chunk]);
      while (pendingBuf.length >= 2) {
        const frame = decodeWsFrame(pendingBuf);
        if (!frame) break;
        pendingBuf = pendingBuf.slice(frame.bytesConsumed);
        if (frame.opcode === 0x8) { socket.end(); break; }
        if (frame.opcode === 0x9) { continue; }
        const parsed = parseEbknXmlMessage(frame.text);
        if (parsed && parsed.device_sn) {
          registerWsDevice(parsed.device_sn, socket, remoteIp);
          const store = readRawStore();
          const ev = handleEbknEvent(store, parsed, { remoteIp, protocolOverride: 'ebkn_ws' });
          saveStoreACID(store, `ebkn-ws:${parsed.device_sn}`, 'device', {
            bypassLockCheck: true,
            auditAction: ev.quarantined ? 'ebkn_ws_quarantined' : 'ebkn_ws_event',
            auditReason: `EBKN WS ${parsed.cmd} from ${parsed.device_sn}`
          });
          recordBioTraffic({ ip: remoteIp, port: wsPort, protocol: 'ebkn_ws', method: 'WS', path: '/', request_code: parsed.cmd, device_sn: parsed.device_sn, bytes: frame.payload.length, punches: ev.processed || 0, status: ev.quarantined ? 'quarantined' : 'ok' });
          const ackXml = buildEbknXmlAck(parsed.cmd, parsed.device_sn, true);
          socket.write(encodeWsTextFrame(ackXml));
        }
      }
    });
    socket.on('close', () => unregisterWsDevice(socket));
    socket.on('error', (err) => { unregisterWsDevice(socket); console.warn('[HRMS Bio WS] socket error:', err.message); });
  });
  wsServer.on('error', (err) => console.warn(`[HRMS Bio WS] Port ${wsPort} unavailable: ${err.message}`));
  wsServer.listen(wsPort, '0.0.0.0', () => {
    console.log(`[HRMS Bio WS] Secureye/EBKN F500 WebSocket listening on 0.0.0.0:${wsPort}`);
  });
  activeLanServers.push(wsServer);

  const tcpServer = net.createServer((socket) => {
    let rawBuf = Buffer.alloc(0);
    const remoteIp = String(socket.remoteAddress || '').replace(/^::ffff:/, '');
    recordBioTraffic({ ip: remoteIp, port: tcpPort, protocol: 'ebkn_logclient', method: 'TCP', path: '/', request_code: 'connect', status: 'connected' });
    socket.on('data', (chunk) => {
      rawBuf = Buffer.concat([rawBuf, chunk]);
      const text = rawBuf.toString('utf8');

      // Handle one or more back-to-back <Message>...</Message> Secureye/EBKN LogClient XML frames
      const endTagRe = /<\/Message>/gi;
      if (endTagRe.test(text)) {
        endTagRe.lastIndex = 0;
        let lastConsumedChar = 0;
        let match;
        while ((match = endTagRe.exec(text)) !== null) {
          const frameEnd = match.index + match[0].length;
          const frameXml = text.slice(lastConsumedChar, frameEnd).trim();
          lastConsumedChar = frameEnd;
          if (!frameXml) continue;
          const xmlParsed = parseEbknXmlMessage(frameXml);
          if (!xmlParsed) continue;
          const store = readRawStore();
          if (!xmlParsed.device_sn && remoteIp) {
            const matchedDev = (store.biometric_devices || []).find((d) => String(d.ip || '').trim() === remoteIp);
            if (matchedDev) xmlParsed.device_sn = matchedDev.serial_number || matchedDev.id;
          }
          if (xmlParsed.device_sn) {
            const ev = handleEbknEvent(store, xmlParsed, { remoteIp, protocolOverride: 'ebkn_logclient' });
            saveStoreACID(store, `ebkn-tcp:${xmlParsed.device_sn}`, 'device', {
              bypassLockCheck: true,
              auditAction: ev.quarantined ? 'ebkn_tcp_quarantined' : 'ebkn_tcp_event',
              auditReason: `EBKN LogClient ${xmlParsed.cmd} from ${xmlParsed.device_sn} (${remoteIp})${xmlParsed.trans_id ? ` [TransID:${xmlParsed.trans_id}]` : ''}`
            });
            recordBioTraffic({
              ip: remoteIp,
              port: tcpPort,
              protocol: 'ebkn_logclient',
              method: 'TCP',
              path: '/',
              request_code: xmlParsed.cmd || 'xml',
              device_sn: xmlParsed.device_sn,
              bytes: Buffer.byteLength(frameXml, 'utf8'),
              punches: ev.processed || 0,
              status: ev.quarantined ? 'quarantined' : 'ok'
            });
            socket.write(buildEbknXmlAck(xmlParsed.cmd, xmlParsed.device_sn, true, xmlParsed.trans_id));
          }
        }
        const consumedBytes = Buffer.byteLength(text.slice(0, lastConsumedChar), 'utf8');
        let nextStart = consumedBytes;
        while (nextStart < rawBuf.length && (rawBuf[nextStart] === 0x00 || rawBuf[nextStart] === 0x0a || rawBuf[nextStart] === 0x0d || rawBuf[nextStart] === 0x20)) {
          nextStart += 1;
        }
        rawBuf = rawBuf.subarray(nextStart);
        return;
      }

      let parsed = null;
      let mode = 'xml';
      if (text.includes('</')) {
        const xmlParsed = parseEbknXmlMessage(text);
        if (xmlParsed && (xmlParsed.device_sn || (xmlParsed.punches && xmlParsed.punches.length > 0))) {
          parsed = xmlParsed;
          mode = 'xml';
        }
      }
      if (!parsed && text.includes('{') && text.includes('}')) {
        const jsonParsed = parseFkWebPayload(rawBuf, {});
        if (jsonParsed && (jsonParsed.device_sn || (jsonParsed.punches && jsonParsed.punches.length > 0))) {
          parsed = jsonParsed;
          mode = 'json';
        }
      }
      if (!parsed) {
        const txtPunches = parseAdmsAttlogText(text);
        if (txtPunches.length > 0) {
          parsed = { protocol: 'ebkn_logclient', device_sn: '', cmd: 'ATTLOG', punches: txtPunches };
          mode = 'text';
        }
      }

      if (parsed) {
        const store = readRawStore();
        if (!parsed.device_sn && remoteIp) {
          const matchedDev = (store.biometric_devices || []).find((d) => String(d.ip || '').trim() === remoteIp);
          if (matchedDev) parsed.device_sn = matchedDev.serial_number || matchedDev.id;
        }
        if (parsed.device_sn) {
          const ev = handleEbknEvent(store, parsed, { remoteIp, protocolOverride: 'ebkn_logclient' });
          saveStoreACID(store, `ebkn-tcp:${parsed.device_sn}`, 'device', {
            bypassLockCheck: true,
            auditAction: ev.quarantined ? 'ebkn_tcp_quarantined' : 'ebkn_tcp_event',
            auditReason: `EBKN LogClient ${parsed.cmd} from ${parsed.device_sn} (${remoteIp})`
          });
          recordBioTraffic({ ip: remoteIp, port: tcpPort, protocol: 'ebkn_logclient', method: 'TCP', path: '/', request_code: parsed.cmd || mode, device_sn: parsed.device_sn, bytes: rawBuf.length, punches: ev.processed || 0, status: ev.quarantined ? 'quarantined' : 'ok' });
          socket.write(mode === 'xml' ? buildEbknXmlAck(parsed.cmd, parsed.device_sn, true, parsed.trans_id) : JSON.stringify(buildFkWebAck({ ok: true, transId: parsed.trans_id })));
          rawBuf = Buffer.alloc(0);
          return;
        }
      }

      // Log raw/binary TCP packets on 5005 for immediate live diagnostics
      recordBioTraffic({
        ip: remoteIp,
        port: tcpPort,
        protocol: 'ebkn_logclient',
        method: 'TCP',
        path: '/',
        request_code: 'raw_frame',
        bytes: rawBuf.length,
        punches: 0,
        status: 'raw_tcp',
        preview: rawBuf.subarray(0, 48).toString('hex')
      });
      if (rawBuf.length > 65536) rawBuf = Buffer.alloc(0);
    });
    socket.on('error', (err) => console.warn('[HRMS Bio TCP] socket error:', err.message));
  });
  tcpServer.on('error', (err) => console.warn(`[HRMS Bio TCP] Port ${tcpPort} unavailable: ${err.message}`));
  tcpServer.listen(tcpPort, '0.0.0.0', () => {
    console.log(`[HRMS Bio TCP] Secureye/EBKN LogClient TCP listening on 0.0.0.0:${tcpPort}`);
  });
  activeLanServers.push(tcpServer);
}

let _shuttingDown = false;
function gracefulShutdown(signal, exitCode = 0) {
  if (_shuttingDown) return;
  _shuttingDown = true;
  console.log(`[HRMS] Graceful shutdown initiated (${signal})...`);
  try {
    appendAudit({
      actor: 'system',
      role: 'system',
      action: 'server_shutdown',
      entity_type: 'server',
      entity_id: String(process.pid),
      reason: `Shutdown via ${signal}`,
      details: { signal, exitCode }
    });
  } catch (err) {
    console.warn('[HRMS] Audit flush skipped on shutdown:', err.message);
  }
  for (const srv of activeLanServers) {
    try { srv.close(); } catch (err) { console.warn('[HRMS] LAN listener close warning:', err.message); }
  }
  const forceTimer = setTimeout(() => {
    console.warn('[HRMS] Shutdown timeout reached; forcing exit.');
    process.exit(exitCode);
  }, 5000);
  if (typeof forceTimer.unref === 'function') forceTimer.unref();
  if (server.listening) {
    server.close(() => {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    });
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  } else {
    clearTimeout(forceTimer);
    process.exit(exitCode);
  }
}

if (require.main === module) {
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM', 0));
  process.on('SIGINT', () => gracefulShutdown('SIGINT', 0));
  process.on('uncaughtException', (err) => {
    console.error('[HRMS FATAL] Uncaught exception:', err && err.stack ? err.stack : err);
    gracefulShutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('[HRMS ERROR] Unhandled promise rejection:', reason);
  });
  server.listen(PORT, HOST, () => {
    console.log(`[HRMS v3.7 Final Build] Enterprise Plug-and-Play HRMS running on ${HOST}:${PORT}`);
    console.log(`[HRMS v3.7 Final Build] External Drive Root: ${PAYROLL_ROOT}`);
    startOptionalEbknLanListeners();
  });
}

module.exports = { server, gracefulShutdown };
