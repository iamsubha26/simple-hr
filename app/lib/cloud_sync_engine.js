'use strict';

// ============================================================================
// Simple HR v2.16 — Unified Cloud Sync Engine
// Supports BOTH:
//   1. Direct Google Drive Login (In-App OAuth 2.0 PKCE + Google Drive API v3)
//   2. Zero-Config Encrypted Sync Folder (Google Drive Desktop / OneDrive / iCloud / Dropbox / Custom)
//
// Security Architecture:
//   - AES-256-GCM + scrypt (N=16384, r=8, p=1) passphrase encryption before any upload/write
//   - SHA-256 integrity verification on the inner Unified Data Bundle (.zip)
//   - Device ID + monotonic sync_revision conflict detection
//   - OAuth tokens & client_secret encrypted at rest using app/lib/security.js (encryptPII)
//   - Zero npm dependencies (native Node crypto, https, fs, os, path)
//   - 100% cross-platform: Windows 11, macOS, Linux
// ============================================================================

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');

const { DATA_DIR, appendAudit } = require('./db');
const { encryptPII, decryptPII } = require('./security');
const { exportUnifiedBundle, importUnifiedBundle } = require('./data_transfer_engine');

const SYNC_ENVELOPE_FORMAT = 'simple-hr-encrypted-sync-v1';
const SYNC_VAULT_FILENAME = 'SimpleHR_Vault.simplehr.enc';
const GOOGLE_DRIVE_FOLDER_NAME = 'Simple HR Sync';
const GOOGLE_OAUTH_SCOPE = 'https://www.googleapis.com/auth/drive.file openid email profile';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_DRIVE_API = 'https://www.googleapis.com/drive/v3/files';
const GOOGLE_DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

const CONFIG_PATH = path.join(DATA_DIR, 'cloud_sync_config.json');

// In-memory short-lived PKCE OAuth state store (10-min TTL, single-use)
const pendingOAuthStates = new Map();
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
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
    } catch (err) {
      if (err?.code !== 'EPERM' && err?.code !== 'ENOTSUP') {
        console.warn('[SimpleHR:cloud_sync] chmod warning:', err?.message || err);
      }
    }
  }
}

function getConfigPath(customDataDir) {
  return customDataDir ? path.join(customDataDir, 'cloud_sync_config.json') : CONFIG_PATH;
}

function defaultDeviceName() {
  const host = os.hostname() || 'Workstation';
  const plat = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux';
  return `${host} (${plat})`;
}

function defaultConfig() {
  return {
    schema_version: 1,
    device_id: crypto.randomBytes(12).toString('hex'),
    device_name: defaultDeviceName(),
    local_revision: 0,
    last_synced_revision: 0,
    last_synced_at: null,
    last_synced_provider: null,
    last_synced_sha256: null,
    has_saved_passphrase: false,
    passphrase_enc: null,
    folder_sync: {
      enabled: false,
      folder_path: '',
      auto_sync_on_save: false,
      last_push_at: null,
      last_pull_at: null
    },
    google_drive: {
      client_id: '',
      client_secret_enc: null,
      connected: false,
      account_email: '',
      account_name: '',
      folder_id: '',
      file_id: '',
      access_token_enc: null,
      refresh_token_enc: null,
      token_expiry_ms: 0,
      auto_sync_on_save: false,
      last_push_at: null,
      last_pull_at: null
    },
    history: []
  };
}

function loadSyncConfig(options = {}) {
  const cfgPath = getConfigPath(options.dataDir);
  if (!fs.existsSync(cfgPath)) {
    const cfg = defaultConfig();
    saveSyncConfig(cfg, options);
    return cfg;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const base = defaultConfig();
    return {
      ...base,
      ...raw,
      folder_sync: { ...base.folder_sync, ...(raw.folder_sync || {}) },
      google_drive: { ...base.google_drive, ...(raw.google_drive || {}) },
      history: Array.isArray(raw.history) ? raw.history.slice(0, 40) : []
    };
  } catch (err) {
    console.warn('[SimpleHR:cloud_sync] Config read error, resetting defaults:', err?.message || err);
    const cfg = defaultConfig();
    saveSyncConfig(cfg, options);
    return cfg;
  }
}

function saveSyncConfig(cfg, options = {}) {
  const cfgPath = getConfigPath(options.dataDir);
  cfg.history = Array.isArray(cfg.history) ? cfg.history.slice(0, 40) : [];
  writeFileAtomic(cfgPath, Buffer.from(JSON.stringify(cfg, null, 2), 'utf8'), 0o600);
  return cfg;
}

function pushHistory(cfg, entry) {
  cfg.history = Array.isArray(cfg.history) ? cfg.history : [];
  cfg.history.unshift({
    id: `sync-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    at: new Date().toISOString(),
    ...entry
  });
  if (cfg.history.length > 40) cfg.history = cfg.history.slice(0, 40);
}


function loadBundledGoogleOAuthClient() {
  const envId = String(process.env.SIMPLEHR_GOOGLE_CLIENT_ID || '').trim();
  const envSecret = String(process.env.SIMPLEHR_GOOGLE_CLIENT_SECRET || '').trim();
  if (envId) return { clientId: envId, clientSecret: envSecret, source: 'env' };
  const bundledPath = path.join(__dirname, '..', 'config', 'google_oauth_client.json');
  if (fs.existsSync(bundledPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(bundledPath, 'utf8'));
      const node = raw.installed || raw.web || raw;
      const cid = String(node.client_id || '').trim();
      const csec = String(node.client_secret || '').trim();
      if (cid) return { clientId: cid, clientSecret: csec, source: 'bundled' };
    } catch (_err) {
      return null;
    }
  }
  return null;
}

function resolveGoogleOAuthCredentials(cfg) {
  const userCid = String(cfg?.google_drive?.client_id || '').trim();
  if (userCid) {
    const userSec = cfg.google_drive.client_secret_enc ? decryptPII(cfg.google_drive.client_secret_enc) : '';
    return { clientId: userCid, clientSecret: userSec || '', source: 'user' };
  }
  const bundled = loadBundledGoogleOAuthClient();
  if (bundled) return bundled;
  return { clientId: '', clientSecret: '', source: 'none' };
}

function importGoogleCredentialsJson(rawInput, options = {}) {
  let obj = rawInput;
  if (typeof rawInput === 'string') {
    try {
      obj = JSON.parse(rawInput);
    } catch (err) {
      throw new Error('Invalid JSON file. Please select the credentials.json file downloaded from Google Cloud Console.');
    }
  }
  const node = (obj && (obj.installed || obj.web)) || obj || {};
  const clientId = String(node.client_id || '').trim();
  const clientSecret = String(node.client_secret || '').trim();
  if (!clientId) {
    throw new Error('Could not find client_id inside that JSON file. Please upload a valid Google Desktop OAuth credentials.json.');
  }
  if (!options.dataDir && options.saveAsBuiltIn !== false) {
    try {
      const bundledPath = path.join(__dirname, '..', 'config', 'google_oauth_client.json');
      const payload = JSON.stringify({
        installed: {
          client_id: clientId,
          client_secret: clientSecret
        }
      }, null, 2);
      writeFileAtomic(bundledPath, Buffer.from(payload, 'utf8'), 0o600);
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync] Built-in OAuth config write warning:', err?.message || err);
    }
  }
  return updateSyncSettings({ google_drive: { client_id: clientId, client_secret: clientSecret } }, options);
}

function scanLocalGoogleCredentials(options = {}) {
  const home = os.homedir();
  const dirs = Array.isArray(options.searchDirs) && options.searchDirs.length
    ? options.searchDirs.map((d) => ({ path: d, label: path.basename(d) || d }))
    : [
        { path: path.join(home, 'Downloads'), label: 'Downloads' },
        { path: path.join(home, 'Desktop'), label: 'Desktop' },
        { path: options.dataDir || DATA_DIR, label: 'Simple HR Data' }
      ];
  const matches = [];
  for (const dir of dirs) {
    try {
      if (!dir.path || !fs.existsSync(dir.path)) continue;
      const entries = fs.readdirSync(dir.path);
      for (const name of entries) {
        if (!name.toLowerCase().endsWith('.json')) continue;
        const fullPath = path.join(dir.path, name);
        let stat;
        try {
          stat = fs.statSync(fullPath);
        } catch (_e) {
          continue;
        }
        if (!stat.isFile() || stat.size === 0 || stat.size > 65536) continue;
        let parsed;
        try {
          parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        } catch (_e) {
          continue;
        }
        const clientType = parsed?.installed ? 'desktop' : (parsed?.web ? 'web' : '');
        const node = parsed?.installed || parsed?.web;
        const cid = String(node?.client_id || '').trim();
        if (!cid || !cid.includes('.apps.googleusercontent.com')) continue;
        matches.push({
          filename: name,
          dir_label: dir.label,
          full_path: fullPath,
          modified_ms: stat.mtimeMs,
          modified_at: new Date(stat.mtimeMs).toISOString(),
          client_type: clientType,
          client_id_preview: cid.slice(0, 14) + '…' + cid.slice(-26),
          raw: parsed
        });
      }
    } catch (_err) {
      // Ignore unreadable directories
    }
  }
  matches.sort((a, b) => b.modified_ms - a.modified_ms);
  return {
    found: matches.length > 0,
    count: matches.length,
    matches: matches.slice(0, 5).map(({ raw, full_path, modified_ms, ...safe }) => safe),
    newest_raw: matches[0]?.raw || null,
    newest_filename: matches[0]?.filename || '',
    newest_dir: matches[0]?.dir_label || ''
  };
}

function deriveAutoPassphrase(cfg) {
  const acct = String(cfg?.google_drive?.account_email || '').trim().toLowerCase();
  if (acct) {
    return 'shr_auto_' + sha256Hex(Buffer.from('SimpleHR-AutoVault-v1|google|' + acct, 'utf8')).slice(0, 40);
  }
  return 'shr_auto_' + sha256Hex(Buffer.from('SimpleHR-AutoVault-v1|local-folder-sync', 'utf8')).slice(0, 40);
}

function resolvePassphrase(cfg, providedPassphrase) {
  const direct = String(providedPassphrase || '').trim();
  if (direct.length >= 6) return direct;
  if (cfg.passphrase_enc) {
    const dec = decryptPII(cfg.passphrase_enc);
    if (dec && dec.length >= 6) return dec;
  }
  return deriveAutoPassphrase(cfg);
}

function getSanitizedConfig(options = {}) {
  const cfg = loadSyncConfig(options);
  return {
    device_id: cfg.device_id,
    device_name: cfg.device_name,
    local_revision: Number(cfg.local_revision || 0),
    last_synced_revision: Number(cfg.last_synced_revision || 0),
    last_synced_at: cfg.last_synced_at,
    last_synced_provider: cfg.last_synced_provider,
    last_synced_sha256: cfg.last_synced_sha256,
    has_saved_passphrase: Boolean(cfg.passphrase_enc),
    folder_sync: {
      enabled: Boolean(cfg.folder_sync.enabled),
      folder_path: cfg.folder_sync.folder_path || '',
      auto_sync_on_save: Boolean(cfg.folder_sync.auto_sync_on_save),
      last_push_at: cfg.folder_sync.last_push_at,
      last_pull_at: cfg.folder_sync.last_pull_at
    },
    google_drive: {
      client_id: cfg.google_drive.client_id || '',
      has_client_secret: Boolean(cfg.google_drive.client_secret_enc),
      is_ready: Boolean(resolveGoogleOAuthCredentials(cfg).clientId),
      using_builtin_app: resolveGoogleOAuthCredentials(cfg).source === 'bundled' || resolveGoogleOAuthCredentials(cfg).source === 'env',
      connected: Boolean(cfg.google_drive.connected && cfg.google_drive.refresh_token_enc),
      account_email: cfg.google_drive.account_email || '',
      account_name: cfg.google_drive.account_name || '',
      folder_name: GOOGLE_DRIVE_FOLDER_NAME,
      folder_id: cfg.google_drive.folder_id || '',
      file_id: cfg.google_drive.file_id || '',
      auto_sync_on_save: Boolean(cfg.google_drive.auto_sync_on_save),
      last_push_at: cfg.google_drive.last_push_at,
      last_pull_at: cfg.google_drive.last_pull_at
    },
    history: cfg.history.slice(0, 25)
  };
}

function updateSyncSettings(patch = {}, options = {}) {
  const cfg = loadSyncConfig(options);

  if (typeof patch.device_name === 'string' && patch.device_name.trim()) {
    cfg.device_name = patch.device_name.trim().slice(0, 80);
  }

  if (patch.passphrase !== undefined) {
    const pp = String(patch.passphrase || '').trim();
    if (pp === '') {
      cfg.passphrase_enc = null;
      cfg.has_saved_passphrase = false;
    } else if (pp.length < 6) {
      throw new Error('Sync encryption passphrase must be at least 6 characters.');
    } else {
      cfg.passphrase_enc = encryptPII(pp);
      cfg.has_saved_passphrase = true;
    }
  }

  if (patch.folder_sync && typeof patch.folder_sync === 'object') {
    if (patch.folder_sync.folder_path !== undefined) {
      const fp = String(patch.folder_sync.folder_path || '').trim();
      cfg.folder_sync.folder_path = fp;
      cfg.folder_sync.enabled = Boolean(fp);
    }
    if (patch.folder_sync.enabled !== undefined) {
      cfg.folder_sync.enabled = Boolean(patch.folder_sync.enabled && cfg.folder_sync.folder_path);
    }
    if (patch.folder_sync.auto_sync_on_save !== undefined) {
      cfg.folder_sync.auto_sync_on_save = Boolean(patch.folder_sync.auto_sync_on_save);
    }
  }

  if (patch.google_drive && typeof patch.google_drive === 'object') {
    if (patch.google_drive.client_id !== undefined) {
      cfg.google_drive.client_id = String(patch.google_drive.client_id || '').trim();
    }
    if (patch.google_drive.client_secret !== undefined) {
      const sec = String(patch.google_drive.client_secret || '').trim();
      cfg.google_drive.client_secret_enc = sec ? encryptPII(sec) : null;
    }
    if (patch.google_drive.auto_sync_on_save !== undefined) {
      cfg.google_drive.auto_sync_on_save = Boolean(patch.google_drive.auto_sync_on_save);
    }
  }

  saveSyncConfig(cfg, options);
  return getSanitizedConfig(options);
}

// ============================================================================
// 1. Encrypted Sync Vault Pack / Inspect / Unpack (AES-256-GCM + scrypt + SHA-256)
// ============================================================================
function packEncryptedSnapshot({ passphrase, deviceId, deviceName, syncRevision, actor = 'admin', dataDir } = {}) {
  const pass = String(passphrase || '').trim();
  if (pass.length < 6) {
    throw new Error('Sync encryption passphrase must be at least 6 characters.');
  }

  const { buffer: zipBuf, manifest } = exportUnifiedBundle({ actor, dataDir });
  const bundleSha = sha256Hex(zipBuf);

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(pass, salt, 32, { N: 16384, r: 8, p: 1 });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(SYNC_ENVELOPE_FORMAT, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(zipBuf), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope = {
    format: SYNC_ENVELOPE_FORMAT,
    version: 1,
    created_at: new Date().toISOString(),
    device_id: String(deviceId || 'unknown'),
    device_name: String(deviceName || defaultDeviceName()),
    sync_revision: Number(syncRevision || 1),
    company_name: manifest.company_name || 'Simple HR',
    companies_count: Number(manifest.companies_count || 1),
    employees_count: Number(manifest.employees_count || 0),
    payroll_months_count: Number(manifest.payroll_months_count || 0),
    bundle_bytes: zipBuf.length,
    bundle_sha256: bundleSha,
    kdf: {
      algo: 'scrypt',
      salt: salt.toString('hex'),
      N: 16384,
      r: 8,
      p: 1,
      keylen: 32
    },
    cipher: {
      algo: 'aes-256-gcm',
      iv: iv.toString('hex'),
      tag: tag.toString('hex')
    },
    ciphertext_b64: encrypted.toString('base64')
  };

  const outBuffer = Buffer.from(JSON.stringify(envelope), 'utf8');
  const envelopeMeta = {
    format: envelope.format,
    created_at: envelope.created_at,
    device_id: envelope.device_id,
    device_name: envelope.device_name,
    sync_revision: envelope.sync_revision,
    company_name: envelope.company_name,
    companies_count: envelope.companies_count,
    employees_count: envelope.employees_count,
    payroll_months_count: envelope.payroll_months_count,
    bundle_bytes: envelope.bundle_bytes,
    bundle_sha256: envelope.bundle_sha256,
    vault_bytes: outBuffer.length
  };

  return { buffer: outBuffer, envelopeMeta, manifest };
}

function inspectEncryptedSnapshot(rawBuf) {
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf || '');
  if (buf.length < 16) throw new Error('Encrypted sync vault file is empty or invalid.');
  let env;
  try {
    env = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    throw new Error(`Encrypted sync vault is not valid JSON: ${err.message}`);
  }
  if (!env || env.format !== SYNC_ENVELOPE_FORMAT || !env.kdf || !env.cipher || !env.ciphertext_b64) {
    throw new Error('File is not a valid Simple HR encrypted sync vault (.simplehr.enc).');
  }
  return {
    format: env.format,
    version: env.version || 1,
    created_at: env.created_at || null,
    device_id: env.device_id || 'unknown',
    device_name: env.device_name || 'Unknown Device',
    sync_revision: Number(env.sync_revision || 0),
    company_name: env.company_name || 'Simple HR',
    companies_count: Number(env.companies_count || 0),
    employees_count: Number(env.employees_count || 0),
    payroll_months_count: Number(env.payroll_months_count || 0),
    bundle_bytes: Number(env.bundle_bytes || 0),
    bundle_sha256: env.bundle_sha256 || '',
    vault_bytes: buf.length
  };
}

function unpackEncryptedSnapshot(rawBuf, passphrase) {
  const pass = String(passphrase || '').trim();
  if (pass.length < 6) {
    throw new Error('Sync encryption passphrase (min 6 characters) is required to decrypt.');
  }
  const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf || '');
  let env;
  try {
    env = JSON.parse(buf.toString('utf8'));
  } catch (err) {
    throw new Error(`Encrypted sync vault is corrupted: ${err.message}`);
  }
  if (!env || env.format !== SYNC_ENVELOPE_FORMAT || !env.kdf?.salt || !env.cipher?.iv || !env.cipher?.tag || !env.ciphertext_b64) {
    throw new Error('Invalid Simple HR encrypted sync vault structure.');
  }

  const salt = Buffer.from(env.kdf.salt, 'hex');
  const iv = Buffer.from(env.cipher.iv, 'hex');
  const tag = Buffer.from(env.cipher.tag, 'hex');
  const key = crypto.scryptSync(pass, salt, Number(env.kdf.keylen || 32), {
    N: Number(env.kdf.N || 16384),
    r: Number(env.kdf.r || 8),
    p: Number(env.kdf.p || 1)
  });

  let decrypted;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(SYNC_ENVELOPE_FORMAT, 'utf8'));
    decipher.setAuthTag(tag);
    decrypted = Buffer.concat([decipher.update(Buffer.from(env.ciphertext_b64, 'base64')), decipher.final()]);
  } catch (_err) {
    throw new Error('Incorrect sync passphrase or corrupted encrypted vault (AES-256-GCM authentication failed).');
  }

  if (env.bundle_sha256) {
    const actualSha = sha256Hex(decrypted);
    if (actualSha !== env.bundle_sha256) {
      throw new Error('Encrypted vault integrity check failed (SHA-256 mismatch).');
    }
  }

  const meta = inspectEncryptedSnapshot(buf);
  return { bundleBuffer: decrypted, meta };
}

function evaluateSyncConflict(cfg, remoteMeta, direction = 'push') {
  if (!remoteMeta) {
    return { conflict: false, reason: '' };
  }
  const sameDevice = remoteMeta.device_id === cfg.device_id;
  const remoteRev = Number(remoteMeta.sync_revision || 0);
  const lastSyncedRev = Number(cfg.last_synced_revision || 0);

  if (direction === 'push') {
    if (!sameDevice && remoteRev > lastSyncedRev) {
      return {
        conflict: true,
        reason: `Remote vault was updated by "${remoteMeta.device_name}" (rev ${remoteRev}, ${remoteMeta.created_at || 'recent'}) after this device's last sync (rev ${lastSyncedRev}). Pull first or confirm overwrite.`
      };
    }
    if (remoteMeta.bundle_sha256 && cfg.last_synced_sha256 && !sameDevice && remoteMeta.bundle_sha256 !== cfg.last_synced_sha256 && remoteRev >= lastSyncedRev) {
      return {
        conflict: true,
        reason: `Remote vault from "${remoteMeta.device_name}" differs from your last synced snapshot. Pull first or confirm overwrite.`
      };
    }
  } else if (direction === 'pull') {
    const localRev = Number(cfg.local_revision || 0);
    if (localRev > lastSyncedRev && !sameDevice) {
      return {
        conflict: true,
        reason: `This device has unsynced local changes (local rev ${localRev} vs last synced rev ${lastSyncedRev}). Pulling from "${remoteMeta.device_name}" will replace local data (a safety backup is created automatically).`
      };
    }
  }

  return { conflict: false, reason: '' };
}

// ============================================================================
// 2. Option A — Cross-Platform Cloud Sync Folder Auto-Detection & Atomic Sync
// ============================================================================
function detectCloudSyncFolders() {
  const home = os.homedir();
  const detected = [];
  const seen = new Set();

  const addCandidate = (provider, rootPath) => {
    if (!rootPath || seen.has(rootPath)) return;
    try {
      if (fs.existsSync(rootPath) && fs.statSync(rootPath).isDirectory()) {
        seen.add(rootPath);
        const suggested = path.join(rootPath, GOOGLE_DRIVE_FOLDER_NAME);
        const vaultExists = fs.existsSync(path.join(suggested, SYNC_VAULT_FILENAME));
        detected.push({
          provider,
          label: provider,
          root_path: rootPath,
          path: suggested,
          suggested_path: suggested,
          vault_exists: vaultExists
        });
      }
    } catch (err) {
      if (err?.code !== 'EACCES' && err?.code !== 'ENOENT') {
        console.warn('[SimpleHR:cloud_sync] Folder probe warning:', err?.message || err);
      }
    }
  };

  if (process.platform === 'darwin') {
    const cloudStorage = path.join(home, 'Library', 'CloudStorage');
    try {
      if (fs.existsSync(cloudStorage)) {
        for (const entry of fs.readdirSync(cloudStorage)) {
          const full = path.join(cloudStorage, entry);
          if (entry.startsWith('GoogleDrive-')) {
            const myDrive = path.join(full, 'My Drive');
            addCandidate('Google Drive for Desktop', fs.existsSync(myDrive) ? myDrive : full);
          } else if (entry.startsWith('OneDrive-')) {
            addCandidate('Microsoft OneDrive', full);
          } else if (entry.toLowerCase().includes('dropbox')) {
            addCandidate('Dropbox', full);
          }
        }
      }
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync] CloudStorage scan warning:', err?.message || err);
    }
    addCandidate('Google Drive', path.join(home, 'Google Drive', 'My Drive'));
    addCandidate('Google Drive', path.join(home, 'Google Drive'));
    addCandidate('iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
    addCandidate('Microsoft OneDrive', path.join(home, 'OneDrive'));
    addCandidate('Dropbox', path.join(home, 'Dropbox'));
  } else if (process.platform === 'win32') {
    addCandidate('Google Drive for Desktop', path.join('G:\\', 'My Drive'));
    addCandidate('Google Drive', path.join(home, 'Google Drive'));
    if (process.env.OneDrive) addCandidate('Microsoft OneDrive', process.env.OneDrive);
    addCandidate('Microsoft OneDrive', path.join(home, 'OneDrive'));
    addCandidate('Dropbox', path.join(home, 'Dropbox'));
  } else {
    addCandidate('Google Drive', path.join(home, 'Google Drive'));
    addCandidate('Dropbox', path.join(home, 'Dropbox'));
    addCandidate('Nextcloud', path.join(home, 'Nextcloud'));
    addCandidate('ownCloud', path.join(home, 'ownCloud'));
  }

  return detected;
}

function inspectSyncFolder(folderPath, options = {}) {
  const cfg = loadSyncConfig(options);
  const targetDir = String(folderPath || cfg.folder_sync.folder_path || '').trim();
  if (!targetDir) {
    return { ok: true, configured: false, exists: false, remote: null, conflict: { conflict: false, reason: '' } };
  }
  const vaultPath = path.join(targetDir, SYNC_VAULT_FILENAME);
  if (!fs.existsSync(vaultPath)) {
    return {
      ok: true,
      configured: true,
      folder_path: targetDir,
      vault_path: vaultPath,
      exists: false,
      remote: null,
      conflict: { conflict: false, reason: '' }
    };
  }
  const raw = fs.readFileSync(vaultPath);
  const remote = inspectEncryptedSnapshot(raw);
  return {
    ok: true,
    configured: true,
    folder_path: targetDir,
    vault_path: vaultPath,
    exists: true,
    remote,
    conflict: evaluateSyncConflict(cfg, remote, 'push'),
    pull_conflict: evaluateSyncConflict(cfg, remote, 'pull')
  };
}

function pushToSyncFolder({ folderPath, passphrase, actor = 'admin', force = false, dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const targetDir = String(folderPath || cfg.folder_sync.folder_path || '').trim();
  if (!targetDir) throw new Error('Sync folder path is not configured.');
  const pass = resolvePassphrase(cfg, passphrase);

  const vaultPath = path.join(targetDir, SYNC_VAULT_FILENAME);
  let remoteMeta = null;
  if (fs.existsSync(vaultPath)) {
    try {
      remoteMeta = inspectEncryptedSnapshot(fs.readFileSync(vaultPath));
    } catch (err) {
      if (!force) {
        throw new Error(`Existing file at ${vaultPath} is unreadable (${err.message}). Pass force=true to overwrite.`);
      }
    }
  }

  const conflictCheck = evaluateSyncConflict(cfg, remoteMeta, 'push');
  if (conflictCheck.conflict && !force) {
    return {
      ok: false,
      conflict: true,
      error: conflictCheck.reason,
      remote: remoteMeta
    };
  }

  const nextRev = Math.max(Number(cfg.local_revision || 0), Number(remoteMeta?.sync_revision || 0)) + 1;
  const { buffer, envelopeMeta } = packEncryptedSnapshot({
    passphrase: pass,
    deviceId: cfg.device_id,
    deviceName: cfg.device_name,
    syncRevision: nextRev,
    actor,
    dataDir
  });

  writeFileAtomic(vaultPath, buffer);

  cfg.local_revision = nextRev;
  cfg.last_synced_revision = nextRev;
  cfg.last_synced_at = envelopeMeta.created_at;
  cfg.last_synced_provider = 'folder';
  cfg.last_synced_sha256 = envelopeMeta.bundle_sha256;
  cfg.folder_sync.folder_path = targetDir;
  cfg.folder_sync.enabled = true;
  cfg.folder_sync.last_push_at = envelopeMeta.created_at;
  pushHistory(cfg, {
    provider: 'folder',
    direction: 'push',
    status: 'success',
    actor,
    revision: nextRev,
    bytes: envelopeMeta.vault_bytes,
    detail: `Pushed encrypted vault (rev ${nextRev}, ${envelopeMeta.employees_count} employees) to ${targetDir}`
  });
  saveSyncConfig(cfg, { dataDir });

  if (!dataDir) {
    try {
      appendAudit({
        actor,
        action: 'CLOUD_SYNC_FOLDER_PUSH',
        entity_type: 'cloud_sync',
        entity_id: targetDir,
        details: { revision: nextRev, bytes: envelopeMeta.vault_bytes }
      });
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync] Audit append warning:', err?.message || err);
    }
  }

  return {
    ok: true,
    provider: 'folder',
    vault_path: vaultPath,
    meta: envelopeMeta,
    config: getSanitizedConfig({ dataDir })
  };
}

function pullFromSyncFolder({ folderPath, passphrase, actor = 'admin', force = false, dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const targetDir = String(folderPath || cfg.folder_sync.folder_path || '').trim();
  if (!targetDir) throw new Error('Sync folder path is not configured.');
  const vaultPath = path.join(targetDir, SYNC_VAULT_FILENAME);
  if (!fs.existsSync(vaultPath)) {
    throw new Error(`No encrypted sync vault found at ${vaultPath}. Push from another device first.`);
  }

  const pass = resolvePassphrase(cfg, passphrase);
  const raw = fs.readFileSync(vaultPath);
  const remoteMeta = inspectEncryptedSnapshot(raw);
  const conflictCheck = evaluateSyncConflict(cfg, remoteMeta, 'pull');
  if (conflictCheck.conflict && !force) {
    return {
      ok: false,
      conflict: true,
      error: conflictCheck.reason,
      remote: remoteMeta
    };
  }

  const { bundleBuffer, meta } = unpackEncryptedSnapshot(raw, pass);
  const imported = importUnifiedBundle(bundleBuffer, { actor, dataDir });

  cfg.local_revision = Number(meta.sync_revision || 0);
  cfg.last_synced_revision = Number(meta.sync_revision || 0);
  cfg.last_synced_at = new Date().toISOString();
  cfg.last_synced_provider = 'folder';
  cfg.last_synced_sha256 = meta.bundle_sha256;
  cfg.folder_sync.folder_path = targetDir;
  cfg.folder_sync.enabled = true;
  cfg.folder_sync.last_pull_at = cfg.last_synced_at;
  pushHistory(cfg, {
    provider: 'folder',
    direction: 'pull',
    status: 'success',
    actor,
    revision: meta.sync_revision,
    bytes: meta.vault_bytes,
    detail: `Pulled encrypted vault (rev ${meta.sync_revision} from ${meta.device_name}) and restored ${imported.summary.employees_count} employees`
  });
  saveSyncConfig(cfg, { dataDir });

  return {
    ok: true,
    provider: 'folder',
    meta,
    import_result: imported,
    config: getSanitizedConfig({ dataDir })
  };
}

function smartSyncFolder({ folderPath, passphrase, actor = 'admin', dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const targetFolder = String(folderPath || cfg.folder_sync?.folder_path || '').trim();
  if (!targetFolder) throw new Error('Please connect a Sync Folder first.');
  const inspected = inspectSyncFolder(targetFolder, { dataDir });
  if (!inspected.exists) {
    const res = pushToSyncFolder({ folderPath: targetFolder, passphrase, actor, force: true, dataDir });
    return { ...res, action: 'pushed', message: 'Created first encrypted backup in your Sync Folder.' };
  }
  const remote = inspected.remote;
  const localChanged = Number(cfg.local_revision || 0) > Number(cfg.last_synced_revision || 0);
  const remoteChanged = Boolean(remote?.bundle_sha256 && remote.bundle_sha256 !== cfg.last_synced_sha256);
  if (localChanged && remoteChanged) {
    return {
      ok: false,
      conflict: true,
      remote,
      local_revision: cfg.local_revision,
      last_synced_revision: cfg.last_synced_revision
    };
  }
  if (remoteChanged && !localChanged) {
    const res = pullFromSyncFolder({ folderPath: targetFolder, passphrase, actor, force: true, dataDir });
    return { ...res, action: 'pulled', message: 'Downloaded latest company data from your Sync Folder.' };
  }
  if (localChanged) {
    const res = pushToSyncFolder({ folderPath: targetFolder, passphrase, actor, force: true, dataDir });
    return { ...res, action: 'pushed', message: 'Uploaded latest changes to your Sync Folder.' };
  }
  return {
    ok: true,
    action: 'noop',
    message: 'Already up to date with your Sync Folder.',
    config: getSanitizedConfig({ dataDir })
  };
}

// ============================================================================
// 3. Option B — Native HTTPS Google OAuth 2.0 PKCE + Google Drive API v3
// ============================================================================
function httpsRequest(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers,
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode || 0, headers: res.headers, body: buf });
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function generatePkcePair() {
  const verifier = base64UrlEncode(crypto.randomBytes(32));
  const challenge = base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function pruneExpiredOAuthStates() {
  const now = Date.now();
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (now - v.createdAt > OAUTH_STATE_TTL_MS) pendingOAuthStates.delete(k);
  }
}

function startGoogleOAuth({ host = '127.0.0.1', port = 4321, dataDir } = {}) {
  pruneExpiredOAuthStates();
  const cfg = loadSyncConfig({ dataDir });
  const { clientId } = resolveGoogleOAuthCredentials(cfg);
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Import your Google credentials.json once to enable 1-click Sign in with Google.');
  }

  const redirectHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const redirectUri = `http://${redirectHost}:${port}/api/cloud-sync/google/callback`;
  const state = crypto.randomBytes(24).toString('hex');
  const { verifier, challenge } = generatePkcePair();

  pendingOAuthStates.set(state, {
    verifier,
    redirectUri,
    createdAt: Date.now(),
    dataDir: dataDir || null
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_OAUTH_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256'
  });

  return {
    ok: true,
    auth_url: `${GOOGLE_AUTH_URL}?${params.toString()}`,
    redirect_uri: redirectUri,
    state
  };
}

async function completeGoogleOAuth({ code, state, error }) {
  pruneExpiredOAuthStates();
  if (error) {
    return { ok: false, error: `Google sign-in declined: ${error}` };
  }
  if (!state || !pendingOAuthStates.has(state)) {
    return { ok: false, error: 'OAuth state is invalid or expired. Please click "Sign in with Google" again.' };
  }
  const pending = pendingOAuthStates.get(state);
  pendingOAuthStates.delete(state);

  if (!code) {
    return { ok: false, error: 'Missing authorization code from Google.' };
  }

  const cfg = loadSyncConfig({ dataDir: pending.dataDir });
  const { clientId, clientSecret } = resolveGoogleOAuthCredentials(cfg);

  const form = new URLSearchParams({
    code: String(code),
    client_id: clientId,
    redirect_uri: pending.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: pending.verifier
  });
  if (clientSecret) form.set('client_secret', clientSecret);

  const tokenRes = await httpsRequest(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });

  let tokenJson = {};
  try {
    tokenJson = JSON.parse(tokenRes.body.toString('utf8'));
  } catch (err) {
    return { ok: false, error: `Invalid token response from Google (${tokenRes.status}): ${err.message}` };
  }

  if (tokenRes.status < 200 || tokenRes.status >= 300 || !tokenJson.access_token) {
    return { ok: false, error: tokenJson.error_description || tokenJson.error || `Google token exchange failed (${tokenRes.status})` };
  }

  // Fetch Google user email & name
  let accountEmail = '';
  let accountName = '';
  try {
    const uiRes = await httpsRequest(GOOGLE_USERINFO_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenJson.access_token}` }
    });
    if (uiRes.status >= 200 && uiRes.status < 300) {
      const ui = JSON.parse(uiRes.body.toString('utf8'));
      accountEmail = String(ui.email || '');
      accountName = String(ui.name || '');
    }
  } catch (err) {
    console.warn('[SimpleHR:cloud_sync] Userinfo lookup warning:', err?.message || err);
  }

  cfg.google_drive.connected = true;
  cfg.google_drive.auto_sync_on_save = true;
  cfg.google_drive.account_email = accountEmail;
  cfg.google_drive.account_name = accountName;
  cfg.google_drive.access_token_enc = encryptPII(tokenJson.access_token);
  if (tokenJson.refresh_token) {
    cfg.google_drive.refresh_token_enc = encryptPII(tokenJson.refresh_token);
  }
  cfg.google_drive.token_expiry_ms = Date.now() + Math.max(60, Number(tokenJson.expires_in || 3600)) * 1000;
  pushHistory(cfg, {
    provider: 'google_drive',
    direction: 'auth',
    status: 'success',
    actor: 'admin',
    detail: `Connected Google Drive account ${accountEmail || '(Google Account)'}`
  });
  saveSyncConfig(cfg, { dataDir: pending.dataDir });

  if (!pending.dataDir) {
    try {
      appendAudit({
        actor: 'admin',
        action: 'GOOGLE_DRIVE_CONNECTED',
        entity_type: 'cloud_sync',
        entity_id: accountEmail || 'google_drive'
      });
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync] Audit warning:', err?.message || err);
    }
  }

  return { ok: true, account_email: accountEmail, account_name: accountName };
}

async function getValidGoogleAccessToken(cfg, options = {}) {
  if (!cfg.google_drive.connected || !cfg.google_drive.refresh_token_enc) {
    throw new Error('Google Drive is not connected. Click "Sign in with Google" first.');
  }
  const now = Date.now();
  if (cfg.google_drive.access_token_enc && Number(cfg.google_drive.token_expiry_ms || 0) - now > 120000) {
    const existing = decryptPII(cfg.google_drive.access_token_enc);
    if (existing) return existing;
  }

  const refreshToken = decryptPII(cfg.google_drive.refresh_token_enc);
  if (!refreshToken) throw new Error('Stored Google refresh token could not be decrypted. Please reconnect Google Drive.');

  const { clientId, clientSecret } = resolveGoogleOAuthCredentials(cfg);

  const form = new URLSearchParams({
    client_id: clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  });
  if (clientSecret) form.set('client_secret', clientSecret);

  const res = await httpsRequest(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString()
  });

  let data = {};
  try {
    data = JSON.parse(res.body.toString('utf8'));
  } catch (err) {
    throw new Error(`Invalid Google token refresh response (${res.status}): ${err.message}`);
  }
  if (res.status < 200 || res.status >= 300 || !data.access_token) {
    throw new Error(data.error_description || data.error || `Failed to refresh Google access token (${res.status}). Reconnect Google Drive.`);
  }

  cfg.google_drive.access_token_enc = encryptPII(data.access_token);
  cfg.google_drive.token_expiry_ms = Date.now() + Math.max(60, Number(data.expires_in || 3600)) * 1000;
  saveSyncConfig(cfg, options);
  return data.access_token;
}

async function ensureGoogleDriveFolder(accessToken, cfg, options = {}) {
  const q = encodeURIComponent(`mimeType='application/vnd.google-apps.folder' and name='${GOOGLE_DRIVE_FOLDER_NAME}' and trashed=false`);
  const listRes = await httpsRequest(`${GOOGLE_DRIVE_API}?q=${q}&fields=files(id,name)&spaces=drive`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (listRes.status >= 200 && listRes.status < 300) {
    const parsed = JSON.parse(listRes.body.toString('utf8'));
    if (Array.isArray(parsed.files) && parsed.files.length > 0) {
      const folderId = parsed.files[0].id;
      if (cfg.google_drive.folder_id !== folderId) {
        cfg.google_drive.folder_id = folderId;
        saveSyncConfig(cfg, options);
      }
      return folderId;
    }
  }

  const createBody = JSON.stringify({
    name: GOOGLE_DRIVE_FOLDER_NAME,
    mimeType: 'application/vnd.google-apps.folder'
  });
  const createRes = await httpsRequest(`${GOOGLE_DRIVE_API}?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: createBody
  });
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(`Could not create "${GOOGLE_DRIVE_FOLDER_NAME}" folder in Google Drive (${createRes.status}).`);
  }
  const created = JSON.parse(createRes.body.toString('utf8'));
  cfg.google_drive.folder_id = created.id;
  saveSyncConfig(cfg, options);
  return created.id;
}

async function findGoogleDriveVaultFile(accessToken, folderId) {
  const q = encodeURIComponent(`name='${SYNC_VAULT_FILENAME}' and '${folderId}' in parents and trashed=false`);
  const res = await httpsRequest(`${GOOGLE_DRIVE_API}?q=${q}&fields=files(id,name,size,modifiedTime,appProperties)&spaces=drive`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Google Drive file lookup failed (${res.status}).`);
  }
  const parsed = JSON.parse(res.body.toString('utf8'));
  return (Array.isArray(parsed.files) && parsed.files.length > 0) ? parsed.files[0] : null;
}

function driveFileToRemoteMeta(file) {
  if (!file) return null;
  const ap = file.appProperties || {};
  return {
    file_id: file.id,
    name: file.name,
    created_at: ap.created_at || file.modifiedTime || null,
    device_id: ap.device_id || 'unknown',
    device_name: ap.device_name || 'Remote Device',
    sync_revision: Number(ap.sync_revision || 0),
    company_name: ap.company_name || 'Simple HR',
    employees_count: Number(ap.employees_count || 0),
    bundle_sha256: ap.bundle_sha256 || '',
    vault_bytes: Number(file.size || 0)
  };
}

async function inspectGoogleDriveRemote(options = {}) {
  const cfg = loadSyncConfig(options);
  if (!cfg.google_drive.connected || !cfg.google_drive.refresh_token_enc) {
    return { ok: true, connected: false, exists: false, remote: null };
  }
  const accessToken = await getValidGoogleAccessToken(cfg, options);
  const folderId = await ensureGoogleDriveFolder(accessToken, cfg, options);
  const file = await findGoogleDriveVaultFile(accessToken, folderId);
  const remote = driveFileToRemoteMeta(file);
  return {
    ok: true,
    connected: true,
    folder_id: folderId,
    exists: Boolean(remote),
    remote,
    conflict: evaluateSyncConflict(cfg, remote, 'push'),
    pull_conflict: evaluateSyncConflict(cfg, remote, 'pull')
  };
}

async function pushToGoogleDrive({ passphrase, actor = 'admin', force = false, dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const pass = resolvePassphrase(cfg, passphrase);
  const accessToken = await getValidGoogleAccessToken(cfg, { dataDir });
  const folderId = await ensureGoogleDriveFolder(accessToken, cfg, { dataDir });
  const existingFile = await findGoogleDriveVaultFile(accessToken, folderId);
  const remoteMeta = driveFileToRemoteMeta(existingFile);

  const conflictCheck = evaluateSyncConflict(cfg, remoteMeta, 'push');
  if (conflictCheck.conflict && !force) {
    return {
      ok: false,
      conflict: true,
      error: conflictCheck.reason,
      remote: remoteMeta
    };
  }

  const nextRev = Math.max(Number(cfg.local_revision || 0), Number(remoteMeta?.sync_revision || 0)) + 1;
  const { buffer, envelopeMeta } = packEncryptedSnapshot({
    passphrase: pass,
    deviceId: cfg.device_id,
    deviceName: cfg.device_name,
    syncRevision: nextRev,
    actor,
    dataDir
  });

  const metadata = {
    name: SYNC_VAULT_FILENAME,
    mimeType: 'application/octet-stream',
    appProperties: {
      device_id: String(envelopeMeta.device_id).slice(0, 100),
      device_name: String(envelopeMeta.device_name).slice(0, 100),
      sync_revision: String(nextRev),
      company_name: String(envelopeMeta.company_name).slice(0, 100),
      employees_count: String(envelopeMeta.employees_count),
      bundle_sha256: String(envelopeMeta.bundle_sha256),
      created_at: String(envelopeMeta.created_at)
    }
  };
  if (!existingFile) metadata.parents = [folderId];

  const boundary = `SimpleHRBoundary_${crypto.randomBytes(8).toString('hex')}`;
  const part1 = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
    'utf8'
  );
  const part2 = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([part1, buffer, part2]);

  const uploadUrl = existingFile
    ? `${GOOGLE_DRIVE_UPLOAD_API}/${encodeURIComponent(existingFile.id)}?uploadType=multipart&fields=id,name,size,modifiedTime`
    : `${GOOGLE_DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,size,modifiedTime`;

  const uploadRes = await httpsRequest(uploadUrl, {
    method: existingFile ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
      'Content-Length': multipartBody.length
    },
    body: multipartBody,
    timeoutMs: 60000
  });

  if (uploadRes.status < 200 || uploadRes.status >= 300) {
    throw new Error(`Google Drive upload failed (${uploadRes.status}): ${uploadRes.body.toString('utf8').slice(0, 240)}`);
  }

  const uploaded = JSON.parse(uploadRes.body.toString('utf8'));
  cfg.local_revision = nextRev;
  cfg.last_synced_revision = nextRev;
  cfg.last_synced_at = envelopeMeta.created_at;
  cfg.last_synced_provider = 'google_drive';
  cfg.last_synced_sha256 = envelopeMeta.bundle_sha256;
  cfg.google_drive.folder_id = folderId;
  cfg.google_drive.file_id = uploaded.id || cfg.google_drive.file_id;
  cfg.google_drive.last_push_at = envelopeMeta.created_at;
  pushHistory(cfg, {
    provider: 'google_drive',
    direction: 'push',
    status: 'success',
    actor,
    revision: nextRev,
    bytes: envelopeMeta.vault_bytes,
    detail: `Uploaded encrypted vault (rev ${nextRev}, ${envelopeMeta.employees_count} employees) to Google Drive/${GOOGLE_DRIVE_FOLDER_NAME}`
  });
  saveSyncConfig(cfg, { dataDir });

  if (!dataDir) {
    try {
      appendAudit({
        actor,
        action: 'GOOGLE_DRIVE_SYNC_PUSH',
        entity_type: 'cloud_sync',
        entity_id: uploaded.id || SYNC_VAULT_FILENAME,
        details: { revision: nextRev, bytes: envelopeMeta.vault_bytes }
      });
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync] Audit warning:', err?.message || err);
    }
  }

  return {
    ok: true,
    provider: 'google_drive',
    file_id: uploaded.id,
    meta: envelopeMeta,
    config: getSanitizedConfig({ dataDir })
  };
}

async function pullFromGoogleDrive({ passphrase, actor = 'admin', force = false, dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const pass = resolvePassphrase(cfg, passphrase);
  const accessToken = await getValidGoogleAccessToken(cfg, { dataDir });
  const folderId = await ensureGoogleDriveFolder(accessToken, cfg, { dataDir });
  const existingFile = await findGoogleDriveVaultFile(accessToken, folderId);
  if (!existingFile) {
    throw new Error(`No encrypted vault (${SYNC_VAULT_FILENAME}) found in Google Drive folder "${GOOGLE_DRIVE_FOLDER_NAME}". Push from a device first.`);
  }

  const remoteMeta = driveFileToRemoteMeta(existingFile);
  const conflictCheck = evaluateSyncConflict(cfg, remoteMeta, 'pull');
  if (conflictCheck.conflict && !force) {
    return {
      ok: false,
      conflict: true,
      error: conflictCheck.reason,
      remote: remoteMeta
    };
  }

  const dlRes = await httpsRequest(`${GOOGLE_DRIVE_API}/${encodeURIComponent(existingFile.id)}?alt=media`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    timeoutMs: 60000
  });
  if (dlRes.status < 200 || dlRes.status >= 300) {
    throw new Error(`Google Drive download failed (${dlRes.status}).`);
  }

  const { bundleBuffer, meta } = unpackEncryptedSnapshot(dlRes.body, pass);
  const imported = importUnifiedBundle(bundleBuffer, { actor, dataDir });

  cfg.local_revision = Number(meta.sync_revision || 0);
  cfg.last_synced_revision = Number(meta.sync_revision || 0);
  cfg.last_synced_at = new Date().toISOString();
  cfg.last_synced_provider = 'google_drive';
  cfg.last_synced_sha256 = meta.bundle_sha256;
  cfg.google_drive.folder_id = folderId;
  cfg.google_drive.file_id = existingFile.id;
  cfg.google_drive.last_pull_at = cfg.last_synced_at;
  pushHistory(cfg, {
    provider: 'google_drive',
    direction: 'pull',
    status: 'success',
    actor,
    revision: meta.sync_revision,
    bytes: meta.vault_bytes,
    detail: `Downloaded encrypted vault (rev ${meta.sync_revision} from ${meta.device_name}) from Google Drive and restored ${imported.summary.employees_count} employees`
  });
  saveSyncConfig(cfg, { dataDir });

  return {
    ok: true,
    provider: 'google_drive',
    meta,
    import_result: imported,
    config: getSanitizedConfig({ dataDir })
  };
}


async function smartSyncGoogleDrive({ passphrase, actor = 'admin', dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  if (!cfg.google_drive.connected) {
    throw new Error('Google Drive is not connected. Click Sign in with Google first.');
  }
  const inspected = await inspectGoogleDriveRemote({ dataDir });
  if (!inspected.exists || !inspected.remote) {
    const pushed = await pushToGoogleDrive({ passphrase, actor, force: true, dataDir });
    return { ...pushed, action: 'pushed', message: 'Backed up your company data to Google Drive.' };
  }

  const remote = inspected.remote;
  const localUnsynced = Number(cfg.local_revision || 0) > Number(cfg.last_synced_revision || 0);
  const sameAsLastSync = Boolean(cfg.last_synced_sha256 && remote.bundle_sha256 && remote.bundle_sha256 === cfg.last_synced_sha256);

  if (sameAsLastSync && !localUnsynced) {
    return { ok: true, action: 'up_to_date', remote, message: 'Already up to date with Google Drive.' };
  }
  if (!localUnsynced && !sameAsLastSync && remote.device_id !== cfg.device_id) {
    const pulled = await pullFromGoogleDrive({ passphrase, actor, force: true, dataDir });
    return { ...pulled, action: 'pulled', message: 'Pulled latest updates from ' + (remote.device_name || 'another computer') + '.' };
  }
  if (localUnsynced && (sameAsLastSync || remote.device_id === cfg.device_id)) {
    const pushed = await pushToGoogleDrive({ passphrase, actor, force: true, dataDir });
    return { ...pushed, action: 'pushed', message: 'Synced latest local changes to Google Drive.' };
  }

  // Both devices changed since last sync -> return clean conflict choice
  const pushedCheck = await pushToGoogleDrive({ passphrase, actor, force: false, dataDir });
  if (pushedCheck.ok) {
    return { ...pushedCheck, action: 'pushed', message: 'Synced latest changes to Google Drive.' };
  }
  return { ...pushedCheck, action: 'conflict' };
}

function disconnectGoogleDrive({ clearCredentials = false, dataDir } = {}) {
  const cfg = loadSyncConfig({ dataDir });
  const prevEmail = cfg.google_drive.account_email || '';
  cfg.google_drive.connected = false;
  cfg.google_drive.account_email = '';
  cfg.google_drive.account_name = '';
  cfg.google_drive.access_token_enc = null;
  cfg.google_drive.refresh_token_enc = null;
  cfg.google_drive.token_expiry_ms = 0;
  cfg.google_drive.auto_sync_on_save = false;
  if (clearCredentials) {
    cfg.google_drive.client_id = '';
    cfg.google_drive.client_secret_enc = null;
  }
  pushHistory(cfg, {
    provider: 'google_drive',
    direction: 'auth',
    status: 'disconnected',
    actor: 'admin',
    detail: `Disconnected Google Drive account ${prevEmail || '(cleared)'}`
  });
  saveSyncConfig(cfg, { dataDir });
  return getSanitizedConfig({ dataDir });
}

// ============================================================================
// 4. Local Change Revision Tracker & Debounced Auto-Sync Hook (called after /api/save)
// ============================================================================
let _autoSyncTimer = null;

function notifyLocalDataChanged(actor = 'admin') {
  try {
    const cfg = loadSyncConfig();
    cfg.local_revision = Number(cfg.local_revision || 0) + 1;
    saveSyncConfig(cfg);

    const wantFolder = Boolean(cfg.folder_sync.enabled && cfg.folder_sync.folder_path && cfg.folder_sync.auto_sync_on_save && cfg.passphrase_enc);
    const wantDrive = Boolean(cfg.google_drive.connected && cfg.google_drive.refresh_token_enc && cfg.google_drive.auto_sync_on_save && cfg.passphrase_enc);
    if (!wantFolder && !wantDrive) return;

    if (_autoSyncTimer) clearTimeout(_autoSyncTimer);
    _autoSyncTimer = setTimeout(async () => {
      _autoSyncTimer = null;
      if (wantFolder) {
        try {
          pushToSyncFolder({ actor, force: false });
        } catch (err) {
          console.warn('[SimpleHR:cloud_sync] Auto folder sync skipped:', err?.message || err);
        }
      }
      if (wantDrive) {
        try {
          await pushToGoogleDrive({ actor, force: false });
        } catch (err) {
          console.warn('[SimpleHR:cloud_sync] Auto Google Drive sync skipped:', err?.message || err);
        }
      }
    }, 3500);
    if (typeof _autoSyncTimer.unref === 'function') _autoSyncTimer.unref();
  } catch (err) {
    console.warn('[SimpleHR:cloud_sync] Change notification warning:', err?.message || err);
  }
}

module.exports = {
  SYNC_ENVELOPE_FORMAT,
  SYNC_VAULT_FILENAME,
  GOOGLE_DRIVE_FOLDER_NAME,
  GOOGLE_OAUTH_SCOPE,
  loadSyncConfig,
  getSanitizedConfig,
  updateSyncSettings,
  packEncryptedSnapshot,
  inspectEncryptedSnapshot,
  unpackEncryptedSnapshot,
  evaluateSyncConflict,
  detectCloudSyncFolders,
  inspectSyncFolder,
  pushToSyncFolder,
  pullFromSyncFolder,
  smartSyncFolder,
  generatePkcePair,
  startGoogleOAuth,
  completeGoogleOAuth,
  inspectGoogleDriveRemote,
  pushToGoogleDrive,
  pullFromGoogleDrive,
  importGoogleCredentialsJson,
  scanLocalGoogleCredentials,
  smartSyncGoogleDrive,
  disconnectGoogleDrive,
  notifyLocalDataChanged
};
