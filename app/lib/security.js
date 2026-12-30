'use strict';

// Security, Local Auth (scrypt), 5-Role RBAC, CSRF, Rate Limiting, and AES-256-GCM PII Vault
// Zero external npm dependencies; all secrets stay strictly inside PAYROLL_ROOT/data/.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PAYROLL_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(PAYROLL_ROOT, 'data');
const KEY_PATH = path.join(DATA_DIR, '.hrms_secret.key');
const USERS_PATH = path.join(DATA_DIR, 'users_auth.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadOrCreateKeys() {
  if (fs.existsSync(KEY_PATH)) {
    const raw = JSON.parse(fs.readFileSync(KEY_PATH, 'utf8'));
    return {
      hmacKey: Buffer.from(raw.hmacKey, 'hex'),
      aesKey: Buffer.from(raw.aesKey, 'hex')
    };
  }
  const hmacKey = crypto.randomBytes(32);
  const aesKey = crypto.randomBytes(32);
  fs.writeFileSync(
    KEY_PATH,
    JSON.stringify({ hmacKey: hmacKey.toString('hex'), aesKey: aesKey.toString('hex'), created_at: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  return { hmacKey, aesKey };
}

const KEYS = loadOrCreateKeys();

function reloadSecurityKeys() {
  const next = loadOrCreateKeys();
  KEYS.hmacKey = next.hmacKey;
  KEYS.aesKey = next.aesKey;
  return KEYS;
}

// ---------- Password Hashing (scrypt) ----------
function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(plain, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, salt, expectedHex] = stored.split('$');
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(String(plain), salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

// ---------- Default Local Users Store (strictly inside external SSD) ----------
function ensureUsersFile() {
  if (fs.existsSync(USERS_PATH)) {
    return JSON.parse(fs.readFileSync(USERS_PATH, 'utf8'));
  }
  const seeded = {
    version: 1,
    users: [
      { id: 'u-admin', username: 'admin', display_name: 'Super Admin', role: 'super_admin', employee_ref: null, password_hash: hashPassword('Admin@2026'), is_active: true, created_at: new Date().toISOString() },
      { id: 'u-hr', username: 'hr', display_name: 'HR Manager', role: 'hr_manager', employee_ref: null, password_hash: hashPassword('Hr@2026'), is_active: true, created_at: new Date().toISOString() },
      { id: 'u-acc', username: 'accounts', display_name: 'Payroll Accountant', role: 'payroll_accountant', employee_ref: null, password_hash: hashPassword('Acc@2026'), is_active: true, created_at: new Date().toISOString() },
      { id: 'u-aud', username: 'auditor', display_name: 'External Auditor', role: 'auditor', employee_ref: null, password_hash: hashPassword('Audit@2026'), is_active: true, created_at: new Date().toISOString() },
      { id: 'u-ess', username: 'staff', display_name: 'Employee Self-Service', role: 'ess', employee_ref: 'emp-001', password_hash: hashPassword('Staff@2026'), is_active: true, created_at: new Date().toISOString() }
    ]
  };
  fs.writeFileSync(USERS_PATH, JSON.stringify(seeded, null, 2), { mode: 0o600 });
  return seeded;
}

function listUsersSanitized() {
  const db = ensureUsersFile();
  return db.users.map(({ password_hash, ...safe }) => safe);
}

function findUser(username) {
  const db = ensureUsersFile();
  return db.users.find((u) => u.username.toLowerCase() === String(username || '').trim().toLowerCase()) || null;
}

function updateUserPassword(username, newPassword) {
  const db = ensureUsersFile();
  const u = db.users.find((x) => x.username.toLowerCase() === String(username || '').trim().toLowerCase());
  if (!u) return false;
  u.password_hash = hashPassword(newPassword);
  u.updated_at = new Date().toISOString();
  fs.writeFileSync(USERS_PATH, JSON.stringify(db, null, 2), { mode: 0o600 });
  destroyUserSessions(username);
  return true;
}

// ---------- 5-Role RBAC Matrix ----------
const ROLE_PERMISSIONS = {
  super_admin: new Set([
    'view_all', 'edit_employees', 'edit_attendance', 'edit_payroll', 'edit_increments',
    'edit_policies', 'transition_payroll', 'reopen_payroll', 'export_statutory',
    'export_bank', 'reveal_pii', 'view_audit', 'manage_backups', 'manage_users',
    'import_biometric', 'manage_fnf', 'reconcile_bank', 'download_payslip'
  ]),
  hr_manager: new Set([
    'view_all', 'edit_employees', 'edit_attendance', 'edit_increments',
    'transition_payroll', 'reveal_pii', 'view_audit', 'import_biometric',
    'manage_fnf', 'download_payslip'
  ]),
  payroll_accountant: new Set([
    'view_all', 'edit_payroll', 'edit_policies', 'transition_payroll',
    'export_statutory', 'export_bank', 'reveal_pii', 'view_audit',
    'manage_fnf', 'reconcile_bank', 'download_payslip'
  ]),
  auditor: new Set([
    'view_all', 'export_statutory', 'view_audit', 'download_payslip'
  ]),
  ess: new Set([
    'view_self', 'download_own_payslip'
  ])
};

function hasPermission(role, perm) {
  const set = ROLE_PERMISSIONS[role];
  return Boolean(set && set.has(perm));
}

// ---------- Session Store + Signed Cookie + CSRF ----------
const sessions = new Map(); // sid -> { sid, user, csrfToken, createdAt, expiresAt }
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_SESSIONS = 250;

function pruneExpiredSessions(now = Date.now()) {
  let removed = 0;
  for (const [sid, s] of sessions.entries()) {
    if (!s || now > s.expiresAt) {
      sessions.delete(sid);
      removed += 1;
    }
  }
  return removed;
}

function destroyUserSessions(username) {
  if (!username) return 0;
  const target = String(username).toLowerCase();
  let removed = 0;
  for (const [sid, s] of sessions.entries()) {
    if (s && s.user && String(s.user.username || '').toLowerCase() === target) {
      sessions.delete(sid);
      removed += 1;
    }
  }
  return removed;
}

function getActiveSessionCount() {
  pruneExpiredSessions();
  return sessions.size;
}

function signToken(val) {
  const sig = crypto.createHmac('sha256', KEYS.hmacKey).update(val).digest('base64url');
  return `${val}.${sig}`;
}

function verifySignedToken(token) {
  if (!token || !token.includes('.')) return null;
  const idx = token.lastIndexOf('.');
  const val = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac('sha256', KEYS.hmacKey).update(val).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return val;
}

function createSession(user) {
  const now = Date.now();
  pruneExpiredSessions(now);
  while (sessions.size >= MAX_SESSIONS) {
    const oldestSid = sessions.keys().next().value;
    if (!oldestSid) break;
    sessions.delete(oldestSid);
  }
  const sid = crypto.randomBytes(24).toString('base64url');
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const sess = {
    sid,
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
      employee_ref: user.employee_ref || null
    },
    csrfToken,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS
  };
  sessions.set(sid, sess);
  return {
    session: sess,
    cookieHeader: `hrms_sid=${signToken(sid)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
  };
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return out;
}

function getSessionFromRequest(req) {
  const cookies = parseCookies(req);
  const signed = cookies.hrms_sid;
  if (!signed) return null;
  const sid = verifySignedToken(signed);
  if (!sid) return null;
  const sess = sessions.get(sid);
  if (!sess) return null;
  if (Date.now() > sess.expiresAt) {
    sessions.delete(sid);
    return null;
  }
  return sess;
}

function destroySession(req) {
  const sess = getSessionFromRequest(req);
  if (sess) sessions.delete(sess.sid);
  return 'hrms_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0';
}

function verifyCsrf(req, sess) {
  if (!sess) return false;
  const hdr = req.headers['x-csrf-token'];
  if (!hdr) return false;
  const a = Buffer.from(String(hdr));
  const b = Buffer.from(String(sess.csrfToken));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Brute-Force Login Rate Limiter ----------
const loginAttempts = new Map(); // key -> { count, resetAt }
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

function checkLoginRateLimit(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) return { allowed: true, remaining: MAX_LOGIN_ATTEMPTS };
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, remaining: MAX_LOGIN_ATTEMPTS - entry.count };
}

function recordFailedLogin(key) {
  const now = Date.now();
  if (loginAttempts.size > 500) {
    for (const [k, v] of loginAttempts.entries()) {
      if (now > v.resetAt) loginAttempts.delete(k);
    }
  }
  const entry = loginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedLogin(key) {
  loginAttempts.delete(key);
}

// ---------- AES-256-GCM PII Encryption & Masking ----------
function encryptPII(plaintext) {
  const raw = String(plaintext ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('enc:')) return raw; // already encrypted
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEYS.aesKey, iv);
  const enc = Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptPII(val) {
  const raw = String(val ?? '').trim();
  if (!raw) return '';
  if (!raw.startsWith('enc:')) return raw;
  try {
    const [, ivHex, tagHex, dataHex] = raw.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', KEYS.aesKey, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch (_) {
    return '';
  }
}

function maskPII(val, keepLast = 4) {
  const plain = decryptPII(val);
  if (!plain) return '';
  if (plain.length <= keepLast) return '*'.repeat(plain.length);
  return 'X'.repeat(plain.length - keepLast) + plain.slice(-keepLast);
}

const PII_FIELDS = ['bank_account', 'pan', 'aadhaar', 'uan', 'esic_ip'];

function maskEmployeePII(emp) {
  const copy = { ...emp };
  for (const f of PII_FIELDS) {
    if (copy[f]) {
      copy[`${f}_masked`] = maskPII(copy[f], 4);
      copy[f] = maskPII(copy[f], 4);
    }
  }
  return copy;
}

function decryptEmployeePII(emp) {
  const copy = { ...emp };
  for (const f of PII_FIELDS) {
    if (copy[f]) copy[f] = decryptPII(copy[f]);
  }
  return copy;
}

function encryptEmployeePII(emp, existingEmp = null) {
  const copy = { ...emp };
  for (const f of PII_FIELDS) {
    const v = String(copy[f] ?? '').trim();
    if (!v) {
      copy[f] = '';
    } else if (/^X{2,}/.test(v) && existingEmp && existingEmp[f]) {
      // Masked value submitted back untouched — preserve existing encrypted value
      copy[f] = encryptPII(existingEmp[f]);
    } else {
      copy[f] = encryptPII(v);
    }
  }
  delete copy.bank_account_masked;
  delete copy.pan_masked;
  delete copy.aadhaar_masked;
  delete copy.uan_masked;
  delete copy.esic_ip_masked;
  return copy;
}

// ---------- Security Headers ----------
function applySecurityHeaders(headers = {}) {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none';",
    ...headers
  };
}

module.exports = {
  hashPassword,
  verifyPassword,
  ensureUsersFile,
  listUsersSanitized,
  findUser,
  updateUserPassword,
  hasPermission,
  ROLE_PERMISSIONS,
  MAX_SESSIONS,
  pruneExpiredSessions,
  destroyUserSessions,
  getActiveSessionCount,
  createSession,
  getSessionFromRequest,
  destroySession,
  verifyCsrf,
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogin,
  encryptPII,
  decryptPII,
  maskPII,
  maskEmployeePII,
  decryptEmployeePII,
  encryptEmployeePII,
  PII_FIELDS,
  applySecurityHeaders,
  reloadSecurityKeys,
  KEY_PATH,
  USERS_PATH
};
