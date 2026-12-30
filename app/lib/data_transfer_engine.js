'use strict';

// ============================================================================
// Simple HR v2.7 — Unified Full Data Export & Import Engine
// Packages 100% of portable data/ (company, logo, branches, employees, payroll,
// increments, biometric devices, encrypted PII key, RBAC auth, audit log) into
// one SHA-256-verified .zip bundle so importing on any Windows/macOS/Linux
// device restores the exact same setup in 1 click.
// Zero external dependencies · Strictly inside single data/ folder.
// ============================================================================

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { buildZip, readZip } = require('./xlsx_engine');
const {
  DATA_DIR, STORE_PATH, AUDIT_LOG_PATH, readRawStore, invalidateStoreCache,
  createBackupSnapshot, appendAudit
} = require('./db');
const { KEY_PATH, USERS_PATH, reloadSecurityKeys } = require('./security');
const { ensureCompaniesModel, getActiveCompany } = require('./company_engine');

const BUNDLE_FORMAT = 'simple-hr-unified-bundle';
const BUNDLE_SCHEMA_VERSION = '2.7';

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function safeFileSlug(name) {
  return String(name || 'SimpleHR')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'SimpleHR';
}

function writeFileAtomic(targetPath, contentBuf, mode) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  const opts = mode ? { mode } : undefined;
  fs.writeFileSync(tmpPath, contentBuf, opts);
  fs.renameSync(tmpPath, targetPath);
  if (mode && process.platform !== 'win32') {
    try {
      fs.chmodSync(targetPath, mode);
    } catch (chmodErr) {
      if (chmodErr?.code !== 'EPERM' && chmodErr?.code !== 'ENOTSUP') {
        console.warn('[SimpleHR:transfer] chmod failed:', chmodErr?.message || chmodErr);
      }
    }
  }
}

function summarizeStore(store) {
  const normalized = ensureCompaniesModel(JSON.parse(JSON.stringify(store)));
  const active = getActiveCompany(normalized);
  const branchesCount = active
    ? (active.branches || []).length
    : (normalized.policies?.branches || []).length;
  return {
    company_name: active?.name || normalized.meta?.company_name || 'Simple HR',
    has_logo: Boolean(active?.logo_data_url || normalized.meta?.company_logo),
    companies_count: (normalized.companies || []).length,
    branches_count: branchesCount,
    employees_count: (normalized.employees || []).length,
    payroll_months_count: Object.keys(normalized.payroll_months || {}).length,
    increments_count: (normalized.increments || []).length,
    biometric_devices_count: (normalized.biometric_devices || []).length,
    setup_completed: Boolean(normalized.meta?.setup_completed && (normalized.companies || []).length > 0)
  };
}

function exportUnifiedBundle(options = {}) {
  const targetDataDir = options.dataDir || DATA_DIR;
  const storeFile = options.dataDir ? path.join(targetDataDir, 'hrms_store.json') : STORE_PATH;
  const usersFile = options.dataDir ? path.join(targetDataDir, 'users_auth.json') : USERS_PATH;
  const keyFile = options.dataDir ? path.join(targetDataDir, '.hrms_secret.key') : KEY_PATH;
  const auditFile = options.dataDir ? path.join(targetDataDir, 'audit_log.jsonl') : AUDIT_LOG_PATH;

  const storeObj = options.dataDir
    ? ensureCompaniesModel(JSON.parse(fs.readFileSync(storeFile, 'utf8')))
    : ensureCompaniesModel(readRawStore());
  const summary = summarizeStore(storeObj);

  const filesMap = {};
  const entries = [];

  const addEntry = (entryName, buf) => {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
    filesMap[entryName] = { bytes: b.length, sha256: sha256Hex(b) };
    entries.push({ name: entryName, data: b });
  };

  addEntry('hrms_store.json', Buffer.from(JSON.stringify(storeObj, null, 2), 'utf8'));

  let includesAuth = false;
  if (fs.existsSync(usersFile)) {
    addEntry('users_auth.json', fs.readFileSync(usersFile));
    includesAuth = true;
  }

  let includesPiiKey = false;
  if (fs.existsSync(keyFile)) {
    addEntry('.hrms_secret.key', fs.readFileSync(keyFile));
    includesPiiKey = true;
  }

  let includesAudit = false;
  if (fs.existsSync(auditFile)) {
    addEntry('audit_log.jsonl', fs.readFileSync(auditFile));
    includesAudit = true;
  }

  const manifest = {
    format: BUNDLE_FORMAT,
    schema_version: BUNDLE_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    exported_by: String(options.actor || 'admin'),
    source_platform: process.platform,
    ...summary,
    includes_auth: includesAuth,
    includes_pii_key: includesPiiKey,
    includes_audit: includesAudit,
    files: filesMap
  };

  entries.unshift({
    name: 'manifest.json',
    data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')
  });

  const buffer = buildZip(entries);
  const datePart = new Date().toISOString().slice(0, 10);
  const filename = `SimpleHR-FullData-${safeFileSlug(summary.company_name)}-${datePart}.zip`;

  return { buffer, filename, manifest };
}

function inspectUnifiedBundle(rawBuf) {
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
  if (!buf || buf.length < 2) throw new Error('Uploaded file is empty.');

  // Support both Unified .zip bundle AND plain hrms_store.json fallback
  const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (!isZip) {
    let parsed;
    try {
      parsed = JSON.parse(buf.toString('utf8'));
    } catch (_) {
      throw new Error('Unsupported file format. Please upload a Simple HR Data Bundle (.zip) or hrms_store.json.');
    }
    if (!parsed || typeof parsed !== 'object' || (!parsed.employees && !parsed.companies && !parsed.meta)) {
      throw new Error('JSON file does not look like a valid Simple HR database.');
    }
    const summary = summarizeStore(parsed);
    return {
      ok: true,
      format: 'raw-json-store',
      schema_version: parsed.meta?.version || '2.0',
      exported_at: parsed.meta?.last_saved_at || parsed.meta?.generated_at || null,
      source_platform: 'unknown',
      ...summary,
      includes_auth: false,
      includes_pii_key: false,
      includes_audit: false,
      checksums_verified: true,
      _extracted: { storeObj: ensureCompaniesModel(parsed) }
    };
  }

  let files;
  try {
    files = readZip(buf);
  } catch (err) {
    throw new Error(`Invalid or corrupted ZIP bundle: ${err.message}`);
  }

  const manifestBuf = files.get('manifest.json');
  const storeBuf = files.get('hrms_store.json');
  if (!storeBuf) {
    throw new Error('ZIP bundle is missing hrms_store.json. Please upload a valid Simple HR Full Data Bundle.');
  }

  let manifest = null;
  if (manifestBuf) {
    try {
      manifest = JSON.parse(manifestBuf.toString('utf8'));
    } catch (_) {
      throw new Error('Bundle manifest.json is corrupted.');
    }
    if (manifest.format && manifest.format !== BUNDLE_FORMAT) {
      throw new Error(`Unsupported bundle format: ${manifest.format}`);
    }
    // Verify SHA-256 checksums for every declared file
    if (manifest.files && typeof manifest.files === 'object') {
      for (const [fname, meta] of Object.entries(manifest.files)) {
        const entryBuf = files.get(fname);
        if (!entryBuf) throw new Error(`Bundle is missing declared file: ${fname}`);
        if (meta && meta.sha256) {
          const actual = sha256Hex(entryBuf);
          if (actual !== meta.sha256) {
            throw new Error(`Integrity check failed for ${fname} (SHA-256 mismatch — file may be corrupted or modified).`);
          }
        }
      }
    }
  }

  let storeObj;
  try {
    storeObj = ensureCompaniesModel(JSON.parse(storeBuf.toString('utf8')));
  } catch (_) {
    throw new Error('hrms_store.json inside the bundle is not valid JSON.');
  }

  const usersBuf = files.get('users_auth.json') || null;
  if (usersBuf) {
    try {
      const u = JSON.parse(usersBuf.toString('utf8'));
      if (!u || !Array.isArray(u.users)) throw new Error('Invalid users list');
    } catch (_) {
      throw new Error('users_auth.json inside the bundle is corrupted.');
    }
  }

  const keyBuf = files.get('.hrms_secret.key') || null;
  if (keyBuf) {
    try {
      const k = JSON.parse(keyBuf.toString('utf8'));
      if (!k || typeof k.aesKey !== 'string' || typeof k.hmacKey !== 'string') throw new Error('Invalid key fields');
    } catch (_) {
      throw new Error('.hrms_secret.key inside the bundle is corrupted.');
    }
  }

  const auditBuf = files.get('audit_log.jsonl') || null;
  const summary = summarizeStore(storeObj);

  return {
    ok: true,
    format: BUNDLE_FORMAT,
    schema_version: manifest?.schema_version || BUNDLE_SCHEMA_VERSION,
    exported_at: manifest?.exported_at || storeObj.meta?.last_saved_at || null,
    exported_by: manifest?.exported_by || 'admin',
    source_platform: manifest?.source_platform || 'unknown',
    ...summary,
    includes_auth: Boolean(usersBuf),
    includes_pii_key: Boolean(keyBuf),
    includes_audit: Boolean(auditBuf),
    checksums_verified: Boolean(manifest?.files),
    _extracted: { storeObj, usersBuf, keyBuf, auditBuf }
  };
}

function importUnifiedBundle(rawBuf, options = {}) {
  const inspected = inspectUnifiedBundle(rawBuf);
  const { storeObj, usersBuf, keyBuf, auditBuf } = inspected._extracted;

  const isDefaultDataDir = !options.dataDir;
  const targetDataDir = options.dataDir || DATA_DIR;
  const storeFile = isDefaultDataDir ? STORE_PATH : path.join(targetDataDir, 'hrms_store.json');
  const usersFile = isDefaultDataDir ? USERS_PATH : path.join(targetDataDir, 'users_auth.json');
  const keyFile = isDefaultDataDir ? KEY_PATH : path.join(targetDataDir, '.hrms_secret.key');
  const auditFile = isDefaultDataDir ? AUDIT_LOG_PATH : path.join(targetDataDir, 'audit_log.jsonl');

  let preImportBackup = null;
  if (isDefaultDataDir && !options.skipBackup && fs.existsSync(storeFile)) {
    try {
      const snap = createBackupSnapshot('pre_unified_import');
      preImportBackup = snap?.filename || snap?.file || 'created';
    } catch (backupErr) {
      console.warn('[SimpleHR:transfer] Pre-import backup snapshot warning:', backupErr?.message || backupErr);
    }
  }

  storeObj.meta = storeObj.meta || {};
  storeObj.meta.last_imported_at = new Date().toISOString();
  storeObj.meta.last_imported_by = String(options.actor || 'admin');
  storeObj.meta.last_saved_at = storeObj.meta.last_imported_at;

  // Atomic writes strictly inside data/
  writeFileAtomic(storeFile, Buffer.from(JSON.stringify(storeObj, null, 2), 'utf8'));
  if (usersBuf) writeFileAtomic(usersFile, usersBuf, 0o600);
  if (keyBuf) writeFileAtomic(keyFile, keyBuf, 0o600);
  if (auditBuf) writeFileAtomic(auditFile, auditBuf);

  if (isDefaultDataDir) {
    invalidateStoreCache();
    if (keyBuf) reloadSecurityKeys();
    try {
      appendAudit({
        actor: String(options.actor || 'admin'),
        action: 'UNIFIED_DATA_IMPORTED',
        entity: inspected.company_name,
        details: `Imported ${inspected.format}: ${inspected.companies_count} company, ${inspected.branches_count} branch(es), ${inspected.employees_count} employee(s), ${inspected.payroll_months_count} payroll month(s)`
      });
    } catch (auditErr) {
      console.warn('[SimpleHR:transfer] Post-import audit warning:', auditErr?.message || auditErr);
    }
  }

  const publicSummary = { ...inspected };
  delete publicSummary._extracted;
  return {
    ok: true,
    summary: publicSummary,
    pre_import_backup: preImportBackup,
    keys_reloaded: Boolean(keyBuf && isDefaultDataDir)
  };
}

module.exports = {
  BUNDLE_FORMAT,
  exportUnifiedBundle,
  inspectUnifiedBundle,
  importUnifiedBundle
};
