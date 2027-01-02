#!/usr/bin/env node
'use strict';

// Plug-and-Play HRMS & Payroll Server (v2.0 — Phases 1 to 5 Enterprise Edition)
// Zero npm dependencies; 100% isolated inside PAYROLL_ROOT (/Volumes/Subha_NVME/payroll).

const http = require('node:http');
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
  runPrePayrollChecklist, reconcileBankConfirmationCsv, getStatutoryAlerts
} = require('./lib/operations');




const {
  generateEmployeeSampleXlsx, exportEmployeesXlsx, parseEmployeeBulkExcel,
  evaluateBulkRows, applyEmployeeBulkImport, applyInAppBulkEdit
} = require('./lib/employee_bulk_engine');

const { detectLocalAiProviders, fixEmployeeRowsWithLocalAi } = require('./lib/local_ai_fixer');
const { runSentinelScan, recordSentinelFeedback, loadBrain, summarizeBrain, answerDatabaseQuestion } = require('./lib/ai_sentinel_engine');
const {
  getSanitizedGeminiConfig, saveGeminiConfig, testGeminiConnection,
  addApiKey, activateApiKey, deleteApiKey, listGeminiLogs, clearGeminiLogs,
  listBehaviorRules, createBehaviorRule, updateBehaviorRule, deleteBehaviorRule,
  listChatThreads, getChatThread, createChatThread, renameChatThread, deleteChatThread, clearChatHistory,
  runGeminiAssistantChat, applyAttendancePlanToStore, applyProposedFixesToStore,
  getAssistantMeta
} = require('./lib/gemini_assistant_engine');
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
  inspectSyncFolder, pushToSyncFolder, pullFromSyncFolder, smartSyncFolder,
  startGoogleOAuth, completeGoogleOAuth, inspectGoogleDriveRemote,
  pushToGoogleDrive, pullFromGoogleDrive, importGoogleCredentialsJson,
  scanLocalGoogleCredentials, smartSyncGoogleDrive, disconnectGoogleDrive,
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
const {
  enableLocalShare,
  disableLocalShare,
  getLocalShareStatus,
  getLocalShareLogs,
  clearLocalShareLogs,
  exportLocalShareLogsCsv,
  getCaCertPath,
  shutdownLocalShare
} = require('./lib/local_share_engine');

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

async function handleRequest(req, res) {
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
      if (String(emp.status || '').toLowerCase() !== 'left') {
        return sendJson(res, 400, { ok: false, error: 'Final Settlement & Gratuity can only be calculated for employees marked as Left.' });
      }
      const workedDays = Number(body.worked_days || 0);
      const calDays = Number(body.cal_days || 30);
      const recoveries = Number(body.recoveries || 0);
      const bonusPct = Number(body.bonus_pct || 8.33);
      const fnf = computeFnfSettlement({
        employee: emp,
        dol: body.dol || emp.dol,
        workedDaysInExitMonth: workedDays,
        calDaysInExitMonth: calDays,
        pendingRecoveries: recoveries,
        bonusPct
      });
      const existingFnf = (store.fnf_settlements || []).find((f) => f.employee_id === emp.id);
      const statusVal = body.status === 'paid' ? 'paid' : (body.status === 'approved' ? 'approved' : (existingFnf?.status || 'approved'));
      const savedEntry = {
        ...fnf,
        worked_days: workedDays,
        cal_days: calDays,
        bonus_pct: bonusPct,
        remarks: String(body.remarks ?? existingFnf?.remarks ?? '').trim(),
        status: statusVal,
        paid_date: statusVal === 'paid' ? (body.paid_date || existingFnf?.paid_date || new Date().toISOString().slice(0, 10)) : '',
        updated_at: new Date().toISOString()
      };
      if (body.save) {
        store.fnf_settlements = (store.fnf_settlements || []).filter((f) => f.employee_id !== emp.id);
        store.fnf_settlements.push(savedEntry);
        saveStoreACID(store, sess.user.username, sess.user.role, { bypassLockCheck: true, auditAction: existingFnf ? 'fnf_updated' : 'fnf_saved', auditReason: `FnF ${existingFnf ? 'updated' : 'calculated'} for ${emp.code}` });
      }
      return sendJson(res, 200, { ok: true, fnf: savedEntry, fnf_settlements: store.fnf_settlements || [] });
    }

    if (req.method === 'POST' && pathname === '/api/fnf/status') {
      const sess = requireAuth(req, res, 'manage_fnf', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const target = (store.fnf_settlements || []).find((f) => f.employee_id === body.employee_id);
      if (!target) return sendJson(res, 404, { ok: false, error: 'Final settlement record not found' });
      const nextStatus = body.status === 'paid' ? 'paid' : 'approved';
      target.status = nextStatus;
      target.paid_date = nextStatus === 'paid' ? (body.paid_date || new Date().toISOString().slice(0, 10)) : '';
      if (body.remarks !== undefined) target.remarks = String(body.remarks || '').trim();
      target.updated_at = new Date().toISOString();
      saveStoreACID(store, sess.user.username, sess.user.role, { bypassLockCheck: true, auditAction: 'fnf_status_updated', auditReason: `FnF marked ${nextStatus} for ${target.employee_code || target.employee_id}` });
      return sendJson(res, 200, { ok: true, fnf: target, fnf_settlements: store.fnf_settlements || [] });
    }

    if (req.method === 'POST' && pathname === '/api/fnf/delete') {
      const sess = requireAuth(req, res, 'manage_fnf', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      const before = (store.fnf_settlements || []).length;
      const removed = (store.fnf_settlements || []).find((f) => f.employee_id === body.employee_id);
      store.fnf_settlements = (store.fnf_settlements || []).filter((f) => f.employee_id !== body.employee_id);
      if (store.fnf_settlements.length === before) {
        return sendJson(res, 404, { ok: false, error: 'Final settlement record not found' });
      }
      saveStoreACID(store, sess.user.username, sess.user.role, { bypassLockCheck: true, auditAction: 'fnf_deleted', auditReason: `FnF deleted for ${removed?.employee_code || body.employee_id}` });
      return sendJson(res, 200, { ok: true, fnf_settlements: store.fnf_settlements });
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

    // 10b-3. Gemini API Assistant, Constant Behavior Rules & Excel Attendance Analyzer
    if (req.method === 'GET' && pathname === '/api/ai/gemini/meta') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, getAssistantMeta(readRawStore()));
    }

    if (req.method === 'GET' && pathname === '/api/ai/gemini/config') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, { ok: true, config: getSanitizedGeminiConfig() });
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/config') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const config = saveGeminiConfig(body || {});
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'gemini_config_updated', entity_type: 'ai_gemini', details: { model: config.model, enabled: config.enabled, has_api_key: config.has_api_key } });
        return sendJson(res, 200, { ok: true, config });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/test') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const result = await testGeminiConnection({ apiKey: body.api_key || '', keyId: body.key_id || '', model: body.model || '' });
      return sendJson(res, result.ok ? 200 : 400, { ...result, config: getSanitizedGeminiConfig() });
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/keys') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const added = addApiKey({ label: body.label || '', api_key: body.api_key || '', make_active: body.make_active !== false });
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'gemini_key_added', entity_type: 'ai_gemini', entity_id: added.key_id });
        let testResult = null;
        if (body.auto_test !== false) {
          testResult = await testGeminiConnection({ keyId: added.key_id, model: body.model || '' });
        }
        return sendJson(res, 200, { ok: true, key_id: added.key_id, config: getSanitizedGeminiConfig(), test: testResult });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && /^\/api\/ai\/gemini\/keys\/[^/]+\/activate$/.test(pathname)) {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const keyId = decodeURIComponent(pathname.slice('/api/ai/gemini/keys/'.length, -'/activate'.length));
      try {
        const out = activateApiKey(keyId);
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'gemini_key_activated', entity_type: 'ai_gemini', entity_id: keyId });
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'DELETE' && /^\/api\/ai\/gemini\/keys\/[^/]+$/.test(pathname)) {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const keyId = decodeURIComponent(pathname.slice('/api/ai/gemini/keys/'.length));
      try {
        const out = deleteApiKey(keyId);
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'gemini_key_deleted', entity_type: 'ai_gemini', entity_id: keyId });
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/ai/gemini/logs') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      const status = url.searchParams.get('status') || 'all';
      const limit = Number(url.searchParams.get('limit') || 100);
      return sendJson(res, 200, listGeminiLogs({ limit, status }));
    }

    if (req.method === 'DELETE' && pathname === '/api/ai/gemini/logs') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const out = clearGeminiLogs();
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'gemini_logs_cleared', entity_type: 'ai_gemini' });
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/ai/rules') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, listBehaviorRules());
    }

    if (req.method === 'POST' && pathname === '/api/ai/rules') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = createBehaviorRule(body || {});
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'ai_rule_created', entity_type: 'ai_rule', entity_id: out.rule.id, details: { scope: out.rule.scope, department: out.rule.department, title: out.rule.title } });
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if ((req.method === 'PUT' || req.method === 'DELETE') && /^\/api\/ai\/rules\/[^/]+$/.test(pathname)) {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const ruleId = decodeURIComponent(pathname.slice('/api/ai/rules/'.length));
      try {
        if (req.method === 'PUT') {
          const body = await readBody(req);
          const out = updateBehaviorRule(ruleId, body || {});
          appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'ai_rule_updated', entity_type: 'ai_rule', entity_id: ruleId });
          return sendJson(res, 200, out);
        }
        const out = deleteBehaviorRule(ruleId);
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'ai_rule_deleted', entity_type: 'ai_rule', entity_id: ruleId });
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'GET' && pathname === '/api/ai/chats') {
      const sess = requireAuth(req, res, 'view_all');
      if (!sess) return;
      return sendJson(res, 200, listChatThreads());
    }

    if (req.method === 'POST' && pathname === '/api/ai/chats') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        return sendJson(res, 200, createChatThread({ title: body.title || 'New Chat' }));
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'DELETE' && pathname === '/api/ai/chats') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'ai_chats_cleared', entity_type: 'ai_chat' });
      return sendJson(res, 200, clearChatHistory());
    }

    if ((req.method === 'GET' || req.method === 'PUT' || req.method === 'DELETE') && /^\/api\/ai\/chats\/[^/]+$/.test(pathname)) {
      const needsCsrf = req.method !== 'GET';
      const sess = requireAuth(req, res, 'view_all', needsCsrf);
      if (!sess) return;
      const chatId = decodeURIComponent(pathname.slice('/api/ai/chats/'.length));
      try {
        if (req.method === 'GET') return sendJson(res, 200, getChatThread(chatId));
        if (req.method === 'PUT') {
          const body = await readBody(req);
          return sendJson(res, 200, renameChatThread(chatId, body.title || ''));
        }
        return sendJson(res, 200, deleteChatThread(chatId));
      } catch (err) {
        return sendJson(res, 404, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/chat') {
      const sess = requireAuth(req, res, 'view_all', true);
      if (!sess) return;
      const body = await readBody(req, 20 * 1024 * 1024);
      try {
        const result = await runGeminiAssistantChat({
          store: readRawStore(),
          message: body.message || body.question || '',
          month: body.month || '',
          fileBase64: body.file_base64 || '',
          filename: body.filename || '',
          reportId: body.report_id || '',
          threadId: body.thread_id || '',
          useMemory: body.use_memory !== false
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/apply-attendance') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      try {
        const applied = applyAttendancePlanToStore(store, { month: body.month || '', rows: body.rows || [] });
        saveStoreACID(store, sess.user.username, sess.user.role, {
          auditAction: 'ai_attendance_applied',
          auditReason: `Applied Gemini rearranged attendance for ${applied.month}: ${applied.updated_count} updated, ${applied.created_count} created`
        });
        notifyLocalDataChanged(sess.user.username);
        return sendJson(res, 200, applied);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/ai/gemini/apply-fixes') {
      const sess = requireAuth(req, res, 'edit_employees', true);
      if (!sess) return;
      const body = await readBody(req);
      const store = readRawStore();
      try {
        const applied = applyProposedFixesToStore(store, { month: body.month || '', fixes: body.fixes || [] });
        if (applied.applied_count > 0) {
          saveStoreACID(store, sess.user.username, sess.user.role, {
            bypassLockCheck: true,
            auditAction: 'ai_proposed_fixes_applied',
            auditReason: `Applied ${applied.applied_count} Gemini assistant fix(es)`
          });
          notifyLocalDataChanged(sess.user.username);
        }
        return sendJson(res, 200, applied);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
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
        details: { unmasked: wantUnmask, columns: out.columns_count }
      });
      res.writeHead(200, applySecurityHeaders({
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="HRMS_Employees_All_Columns_${new Date().toISOString().slice(0, 10)}.xlsx"`,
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
        aiOptions: body.ai_options || {},
        updateExistingOnly: Boolean(body.update_existing_only)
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
        allowedBranches: allowedBranches.length ? allowedBranches : ['Head Office'],
        useLlm: Boolean(body.use_llm),
        providerId: body.provider_id || '',
        model: body.model || ''
      });
      const evalRes = evaluateBulkRows(aiRes.rows, store, { updateExistingOnly: Boolean(body.update_existing_only) });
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
      const applied = applyEmployeeBulkImport(store, body.rows || [], {
        updateExistingOnly: Boolean(body.update_existing_only)
      });
      if (!applied.ok) return sendJson(res, 400, applied);
      saveStoreACID(store, sess.user.username, sess.user.role, {
        bypassLockCheck: true,
        auditAction: 'employees_bulk_import_applied',
        auditReason: `Bulk Excel import: ${applied.inserted} inserted, ${applied.updated} updated (${applied.renamed_codes || 0} code renamed), ${applied.skipped} skipped`
      });
      notifyLocalDataChanged(sess.user.username);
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
      notifyLocalDataChanged(sess.user.username);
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

    if (req.method === 'POST' && pathname === '/api/cloud-sync/folder/sync') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const out = smartSyncFolder({
          folderPath: body.folder_path,
          passphrase: body.passphrase,
          actor: sess.user.username
        });
        if (out.conflict) return sendJson(res, 409, out);
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'cloud_sync_folder_smart_sync', entity_type: 'cloud_sync', details: out.message || out.action });
        if (out.action === 'pulled') {
          const activeUser = findUser(sess.user.username) || sess.user;
          const { session, cookieHeader } = createSession(activeUser);
          return sendJson(res, 200, { ...out, config: getSanitizedConfig(), csrfToken: session.csrfToken }, { 'Set-Cookie': cookieHeader });
        }
        return sendJson(res, 200, { ...out, config: getSanitizedConfig() });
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
      const body = await readBody(req);
      try {
        const config = importGoogleCredentialsJson(body.credentials || body);
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'cloud_sync_import_google_credentials', entity_type: 'cloud_sync', details: 'Imported Google OAuth credentials JSON' });
        return sendJson(res, 200, { ok: true, config });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/scan-downloads') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const scan = scanLocalGoogleCredentials();
        if (!scan.found || !scan.newest_raw) {
          return sendJson(res, 200, { ok: true, found: false, count: 0, matches: [] });
        }
        if (body.auto_import !== false) {
          const config = importGoogleCredentialsJson(scan.newest_raw);
          appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'cloud_sync_auto_imported_credentials', entity_type: 'cloud_sync', details: `Auto-imported ${scan.newest_filename} from ${scan.newest_dir}` });
          return sendJson(res, 200, { ok: true, found: true, imported: true, filename: scan.newest_filename, dir_label: scan.newest_dir, count: scan.count, config });
        }
        return sendJson(res, 200, { ok: true, found: true, imported: false, count: scan.count, matches: scan.matches });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/sync') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      try {
        const result = await smartSyncGoogleDrive({
          passphrase: body.passphrase,
          actor: sess.user.username
        });
        if (!result.ok && result.conflict) {
          return sendJson(res, 409, result);
        }
        appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'cloud_sync_google_smart_sync', entity_type: 'cloud_sync', details: result.message || result.action || 'Synced' });
        if (result.action === 'pulled') {
          const activeUser = findUser(sess.user.username) || sess.user;
          const { session, cookieHeader } = createSession(activeUser);
          return sendJson(res, 200, { ...result, config: getSanitizedConfig(), csrfToken: session.csrfToken }, { 'Set-Cookie': cookieHeader });
        }
        return sendJson(res, 200, { ...result, config: getSanitizedConfig() });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    if (req.method === 'POST' && pathname === '/api/cloud-sync/google/disconnect') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const body = await readBody(req);
      const config = disconnectGoogleDrive({ clearCredentials: Boolean(body.clear_credentials) });
      appendAudit({ actor: sess.user.username, role: sess.user.role, action: 'google_drive_disconnected', entity_type: 'cloud_sync' });
      return sendJson(res, 200, { ok: true, config });
    }

    // 12c. Zero-Config One-Click Local Network Share (hr.local + Live Activity & Log History)
    if (req.method === 'GET' && pathname === '/api/local-share/status') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      return sendJson(res, 200, { ok: true, status: getLocalShareStatus() });
    }

    if (req.method === 'POST' && pathname === '/api/local-share/enable') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const out = await enableLocalShare({
        requestHandler: handleRequest,
        primaryPort: PORT,
        actor: sess.user.username,
        role: sess.user.role,
        getSessionUser: (r) => getSessionFromRequest(r)?.user || null
      });
      if (out.ok) {
        appendAudit({
          actor: sess.user.username,
          role: sess.user.role,
          action: 'local_share_enabled',
          entity_type: 'local_share',
          details: `Enabled Local Share on ${out.status?.primary_url || 'hr.local'}`
        });
      }
      return sendJson(res, out.ok ? 200 : 400, out);
    }

    if (req.method === 'POST' && pathname === '/api/local-share/disable') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const out = await disableLocalShare({ actor: sess.user.username, role: sess.user.role });
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: 'local_share_disabled',
        entity_type: 'local_share',
        details: 'Disabled Local Share (network access closed)'
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/local-share/logs') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      const search = url.searchParams.get('search') || '';
      const category = url.searchParams.get('category') || 'ALL';
      const limit = Number(url.searchParams.get('limit') || 250);
      return sendJson(res, 200, getLocalShareLogs({ search, category, limit }));
    }

    if (req.method === 'POST' && pathname === '/api/local-share/logs/clear') {
      const sess = requireAuth(req, res, 'manage_backups', true);
      if (!sess) return;
      const out = clearLocalShareLogs({ actor: sess.user.username, role: sess.user.role });
      appendAudit({
        actor: sess.user.username,
        role: sess.user.role,
        action: 'local_share_logs_cleared',
        entity_type: 'local_share',
        details: 'Cleared Local Share activity log history'
      });
      return sendJson(res, 200, out);
    }

    if (req.method === 'GET' && pathname === '/api/local-share/logs/export') {
      const sess = requireAuth(req, res, 'manage_backups');
      if (!sess) return;
      const csv = exportLocalShareLogsCsv();
      const stamp = new Date().toISOString().slice(0, 10);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="SimpleHR_LocalShare_Logs_${stamp}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(csv);
    }

    if (req.method === 'GET' && pathname === '/local-share/ca.crt') {
      const certPath = getCaCertPath();
      if (!certPath || !fs.existsSync(certPath)) {
        return sendJson(res, 404, { ok: false, error: 'Local Share HTTPS certificate not generated yet' });
      }
      const pem = fs.readFileSync(certPath);
      res.writeHead(200, {
        'Content-Type': 'application/x-x509-ca-cert',
        'Content-Disposition': 'attachment; filename="SimpleHR-Local-CA.crt"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(pem);
    }

    // 13. Guard against path traversal & unknown /api/* routes
    if (req.url.includes('..') || pathname.includes('..')) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden path' });
    }
    if (pathname.startsWith('/api/') || req.method !== 'GET') {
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
}

const server = http.createServer(handleRequest);

// Slowloris & Socket Exhaustion Timeouts
server.headersTimeout = 15000;
server.requestTimeout = 55000;
server.keepAliveTimeout = 5000;


let _shuttingDown = false;
function gracefulShutdown(signal, exitCode = 0) {
  if (_shuttingDown) return;
  _shuttingDown = true;
  console.log(`[HRMS] Graceful shutdown initiated (${signal})...`);
  try {
    shutdownLocalShare();
  } catch (lsErr) {
    console.warn('[HRMS] Local Share shutdown skipped:', lsErr.message);
  }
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
  });
}

module.exports = { server, gracefulShutdown };
