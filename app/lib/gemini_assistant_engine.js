'use strict';

// ============================================================================
// Simple HR — Gemini API Assistant, Multi-Key Vault, Logs Manager,
// Constant Behavior Rules, Excel Attendance Analyzer & Full-ERP Fixer
// Zero external npm dependencies (pure Node.js built-ins).
// All config, keys, rules & logs persist inside PAYROLL_ROOT/data/.
// PII (PAN, Aadhaar, Bank Account, UAN) is NEVER sent to external APIs.
// ============================================================================

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const { PAYROLL_ROOT } = require('./db');
const { encryptPII, decryptPII } = require('./security');
const { parseSpreadsheetBuffer } = require('./xlsx_engine');
const { ensureCompaniesModel, getActiveCompany, addDepartment, addBranch } = require('./company_engine');
const { recalcRecord, roundMoney } = require('./payroll_math');
const { buildReportDataset, getReportCatalog } = require('./report_engine');
const { answerDatabaseQuestion, runSentinelScan } = require('./ai_sentinel_engine');

const DATA_DIR = path.join(PAYROLL_ROOT, 'data');
const DEFAULT_CONFIG_PATH = path.join(DATA_DIR, 'ai_gemini_config.json');
const DEFAULT_RULES_PATH = path.join(DATA_DIR, 'ai_behavior_rules.json');
const DEFAULT_LOGS_PATH = path.join(DATA_DIR, 'ai_gemini_logs.jsonl');
const DEFAULT_CHAT_HISTORY_PATH = path.join(DATA_DIR, 'ai_chat_history.json');
const MAX_LOG_ENTRIES = 200;
const MAX_CHAT_THREADS = 50;
const MAX_MESSAGES_PER_THREAD = 80;
const MAX_CONTEXT_TURNS = 24;

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEPRECATED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);
const SUPPORTED_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast & Recommended)' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Smart & Complex Excel)' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Legacy Compatible)' }
];

const RULE_CATEGORIES = [
  { id: 'attendance', label: 'Attendance & Late Marks' },
  { id: 'payroll', label: 'Payroll & Deductions' },
  { id: 'excel', label: 'Excel Cleanup & Mapping' },
  { id: 'reports', label: 'Reports & Summaries' },
  { id: 'general', label: 'General AI Behavior' }
];

const ALLOWED_EMP_FIX_FIELDS = new Set([
  'department', 'designation', 'branch', 'shift_name', 'status',
  'base_gross', 'salary_mode', 'pf_enabled', 'esi_enabled', 'ptax_enabled',
  'phone', 'email', 'doj'
]);
const ALLOWED_EMP_BOOL_FIELDS = new Set(['pf_enabled', 'esi_enabled', 'ptax_enabled']);
const ALLOWED_EMP_NUM_FIELDS = new Set(['base_gross']);
const ALLOWED_ATT_FIX_FIELDS = new Set([
  'present_from_system', 'cl_used', 'late_deduction_days',
  'advance_deduction', 'extra_h', 'extra_cl'
]);

function isLikelyFilePath(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  return /^(\/|~\/|file:\/\/|[A-Za-z]:\\)/.test(s) || /\.(png|jpe?g|gif|webp|pdf|xls|xlsx|csv|txt|zip)$/i.test(s);
}

function normalizeGeminiModel(model) {
  const m = String(model || '').trim();
  if (!m || DEPRECATED_MODELS.has(m)) return DEFAULT_GEMINI_MODEL;
  return m;
}

function validateApiKeyString(raw) {
  const trimmed = String(raw || '').trim().replace(/^["']|["']$/g, '');
  if (!trimmed) throw new Error('Please paste your Gemini API key.');
  if (isLikelyFilePath(trimmed)) {
    throw new Error('That looks like a file path, not a Gemini API key. Copy your key from Google AI Studio (aistudio.google.com/apikey).');
  }
  if (/\s/.test(trimmed)) {
    throw new Error('Gemini API keys cannot contain spaces or line breaks. Paste only the key string.');
  }
  if (trimmed.length < 16) {
    throw new Error('That API key looks too short or truncated. Please copy the full key from Google AI Studio.');
  }
  return trimmed;
}

function ensureDataDir(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(filePath, data, mode = null) {
  ensureDataDir(filePath);
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  if (mode && process.platform !== 'win32') {
    try { fs.chmodSync(tmp, mode); } catch (err) { console.warn('[Gemini] chmod warning:', err.message); }
  }
  fs.renameSync(tmp, filePath);
}

function maskApiKey(rawKey) {
  const s = String(rawKey || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

// ============================================================================
// 1. Encrypted Multi-Key Gemini Vault (data/ai_gemini_config.json)
// ============================================================================
function decryptKeyEntry(entry) {
  if (!entry || !entry.api_key_enc) return '';
  try {
    return String(decryptPII(entry.api_key_enc) || '').trim();
  } catch (err) {
    console.warn('[Gemini] Key decrypt warning:', err.message);
    return '';
  }
}

function loadGeminiConfig(configPath = DEFAULT_CONFIG_PATH) {
  const defaults = {
    enabled: false,
    model: DEFAULT_GEMINI_MODEL,
    api_key_enc: '',
    active_key_id: '',
    api_keys: [],
    auto_apply_rules: true,
    auto_failover: true,
    last_tested_at: null,
    last_test_status: 'untested',
    last_test_message: '',
    updated_at: null
  };
  if (!fs.existsSync(configPath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const merged = { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    merged.model = normalizeGeminiModel(merged.model);
    if (!Array.isArray(merged.api_keys)) merged.api_keys = [];

    // Seamless migration from single api_key_enc to multi-key vault
    if (merged.api_keys.length === 0 && merged.api_key_enc) {
      const raw = decryptKeyEntry({ api_key_enc: merged.api_key_enc });
      if (raw && !isLikelyFilePath(raw)) {
        const migratedId = 'key_primary';
        merged.api_keys.push({
          id: migratedId,
          label: 'Primary Gemini Key',
          api_key_enc: merged.api_key_enc,
          masked: maskApiKey(raw),
          created_at: merged.updated_at || new Date().toISOString(),
          last_used_at: merged.last_tested_at || null,
          last_status: merged.last_test_status || 'untested',
          last_error: merged.last_test_status === 'error' ? (merged.last_test_message || '') : '',
          usage_count: 0
        });
        merged.active_key_id = migratedId;
      }
    }

    if (merged.api_keys.length > 0 && !merged.api_keys.some((k) => k.id === merged.active_key_id)) {
      merged.active_key_id = merged.api_keys[0].id;
    }
    return merged;
  } catch (err) {
    console.warn('[Gemini] Config read warning:', err.message);
    return defaults;
  }
}

function getActiveKeyRecord(configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  if (!cfg.api_keys.length) return null;
  const active = cfg.api_keys.find((k) => k.id === cfg.active_key_id) || cfg.api_keys[0];
  const raw = decryptKeyEntry(active);
  if (!raw) return null;
  return { ...active, raw_key: raw };
}

function getDecryptedApiKey(configPath = DEFAULT_CONFIG_PATH) {
  const rec = getActiveKeyRecord(configPath);
  return rec ? rec.raw_key : '';
}

function getSanitizedGeminiConfig(configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  const activeRec = getActiveKeyRecord(configPath);
  const rawKey = activeRec ? activeRec.raw_key : '';
  const keyLooksInvalid = isLikelyFilePath(rawKey);
  const sanitizedKeys = cfg.api_keys.map((k) => ({
    id: k.id,
    label: k.label || 'Gemini Key',
    masked: k.masked || maskApiKey(decryptKeyEntry(k)),
    is_active: k.id === cfg.active_key_id,
    created_at: k.created_at || null,
    last_used_at: k.last_used_at || null,
    last_status: k.last_status || 'untested',
    last_error: k.last_error || '',
    usage_count: Number(k.usage_count || 0)
  }));

  return {
    enabled: Boolean(cfg.enabled && rawKey && !keyLooksInvalid),
    model: normalizeGeminiModel(cfg.model),
    has_api_key: Boolean(rawKey),
    key_looks_invalid: keyLooksInvalid,
    masked_api_key: maskApiKey(rawKey),
    active_key_id: activeRec ? activeRec.id : '',
    active_key_label: activeRec ? activeRec.label : '',
    api_keys: sanitizedKeys,
    auto_apply_rules: cfg.auto_apply_rules !== false,
    auto_failover: cfg.auto_failover !== false,
    last_tested_at: cfg.last_tested_at || null,
    last_test_status: keyLooksInvalid ? 'error' : (cfg.last_test_status || 'untested'),
    last_test_message: keyLooksInvalid
      ? 'Saved value looks like a file path instead of a Gemini API key. Remove it and add your key from Google AI Studio.'
      : (cfg.last_test_message || ''),
    updated_at: cfg.updated_at || null,
    supported_models: SUPPORTED_MODELS
  };
}

function saveGeminiConfig(patch = {}, configPath = DEFAULT_CONFIG_PATH) {
  const current = loadGeminiConfig(configPath);
  const next = { ...current, api_keys: [...current.api_keys] };

  if (typeof patch.api_key === 'string' && patch.api_key.trim()) {
    const cleanKey = validateApiKeyString(patch.api_key);
    const enc = encryptPII(cleanKey);
    const masked = maskApiKey(cleanKey);
    const label = String(patch.key_label || '').trim() || `Gemini Key ${next.api_keys.length + 1}`;
    const existingActiveIdx = next.api_keys.findIndex((k) => k.id === next.active_key_id);
    if (patch.add_new_key || existingActiveIdx < 0) {
      const id = `key_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      next.api_keys.push({
        id,
        label,
        api_key_enc: enc,
        masked,
        created_at: new Date().toISOString(),
        last_used_at: null,
        last_status: 'untested',
        last_error: '',
        usage_count: 0
      });
      next.active_key_id = id;
    } else {
      next.api_keys[existingActiveIdx] = {
        ...next.api_keys[existingActiveIdx],
        label: patch.key_label ? label : next.api_keys[existingActiveIdx].label,
        api_key_enc: enc,
        masked,
        last_status: 'untested',
        last_error: ''
      };
    }
    next.api_key_enc = enc;
    // Always auto-enable when saving a brand-new key unless explicitly disabled
    next.enabled = patch.enabled === false ? false : true;
    next.last_test_status = 'untested';
    next.last_test_message = '';
  }

  if (patch.clear_api_key === true) {
    next.api_key_enc = '';
    next.api_keys = [];
    next.active_key_id = '';
    next.enabled = false;
    next.last_test_status = 'untested';
    next.last_test_message = '';
  }

  if (typeof patch.model === 'string' && patch.model.trim()) {
    const m = normalizeGeminiModel(patch.model.trim());
    const valid = SUPPORTED_MODELS.some((x) => x.id === m) || /^[a-z0-9._-]+$/i.test(m);
    if (!valid) throw new Error('Invalid Gemini model name');
    next.model = m;
  }
  if (typeof patch.enabled === 'boolean' && !(typeof patch.api_key === 'string' && patch.api_key.trim())) {
    next.enabled = patch.enabled;
  }
  if (typeof patch.auto_apply_rules === 'boolean') next.auto_apply_rules = patch.auto_apply_rules;
  if (typeof patch.auto_failover === 'boolean') next.auto_failover = patch.auto_failover;
  if (patch.last_tested_at !== undefined) next.last_tested_at = patch.last_tested_at;
  if (patch.last_test_status !== undefined) next.last_test_status = patch.last_test_status;
  if (patch.last_test_message !== undefined) next.last_test_message = patch.last_test_message;
  next.updated_at = new Date().toISOString();

  writeJsonAtomic(configPath, next, 0o600);
  return getSanitizedGeminiConfig(configPath);
}

function addApiKey({ label = '', api_key = '', make_active = true } = {}, configPath = DEFAULT_CONFIG_PATH) {
  const cleanKey = validateApiKeyString(api_key);
  const cfg = loadGeminiConfig(configPath);
  const id = `key_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const enc = encryptPII(cleanKey);
  const entry = {
    id,
    label: String(label || '').trim() || `Gemini Key ${cfg.api_keys.length + 1}`,
    api_key_enc: enc,
    masked: maskApiKey(cleanKey),
    created_at: new Date().toISOString(),
    last_used_at: null,
    last_status: 'untested',
    last_error: '',
    usage_count: 0
  };
  cfg.api_keys.push(entry);
  if (make_active || !cfg.active_key_id) {
    cfg.active_key_id = id;
    cfg.api_key_enc = enc;
    cfg.enabled = true;
    cfg.last_test_status = 'untested';
    cfg.last_test_message = '';
  }
  cfg.updated_at = new Date().toISOString();
  writeJsonAtomic(configPath, cfg, 0o600);
  return { ok: true, key_id: id, config: getSanitizedGeminiConfig(configPath) };
}

function activateApiKey(keyId, configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  const found = cfg.api_keys.find((k) => k.id === keyId);
  if (!found) throw new Error('API key not found');
  cfg.active_key_id = found.id;
  cfg.api_key_enc = found.api_key_enc;
  cfg.enabled = true;
  cfg.last_test_status = found.last_status || 'untested';
  cfg.last_test_message = found.last_error || '';
  cfg.updated_at = new Date().toISOString();
  writeJsonAtomic(configPath, cfg, 0o600);
  return { ok: true, config: getSanitizedGeminiConfig(configPath) };
}

function deleteApiKey(keyId, configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  const idx = cfg.api_keys.findIndex((k) => k.id === keyId);
  if (idx < 0) throw new Error('API key not found');
  cfg.api_keys.splice(idx, 1);
  if (cfg.active_key_id === keyId) {
    if (cfg.api_keys.length > 0) {
      cfg.active_key_id = cfg.api_keys[0].id;
      cfg.api_key_enc = cfg.api_keys[0].api_key_enc;
    } else {
      cfg.active_key_id = '';
      cfg.api_key_enc = '';
      cfg.enabled = false;
      cfg.last_test_status = 'untested';
      cfg.last_test_message = '';
    }
  }
  cfg.updated_at = new Date().toISOString();
  writeJsonAtomic(configPath, cfg, 0o600);
  return { ok: true, config: getSanitizedGeminiConfig(configPath) };
}

function recordKeyUsage(keyId, { ok, error = '' }, configPath = DEFAULT_CONFIG_PATH) {
  if (!keyId) return;
  try {
    const cfg = loadGeminiConfig(configPath);
    const k = cfg.api_keys.find((x) => x.id === keyId);
    if (!k) return;
    k.last_used_at = new Date().toISOString();
    k.last_status = ok ? 'ok' : 'error';
    k.last_error = ok ? '' : String(error || 'Request failed').slice(0, 240);
    k.usage_count = Number(k.usage_count || 0) + 1;
    if (cfg.active_key_id === keyId) {
      cfg.last_tested_at = k.last_used_at;
      cfg.last_test_status = k.last_status;
      cfg.last_test_message = ok ? `Connected (${cfg.model})` : k.last_error;
    }
    writeJsonAtomic(configPath, cfg, 0o600);
  } catch (err) {
    console.warn('[Gemini] Key usage record warning:', err.message);
  }
}

// ============================================================================
// 2. Gemini API Logs Manager (data/ai_gemini_logs.jsonl)
// ============================================================================
function appendGeminiLog(entry = {}, logsPath = DEFAULT_LOGS_PATH) {
  try {
    ensureDataDir(logsPath);
    const rec = {
      id: `glog_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      ts: new Date().toISOString(),
      action: String(entry.action || 'chat'),
      model: String(entry.model || DEFAULT_GEMINI_MODEL),
      key_label: String(entry.key_label || 'Active Key'),
      ok: Boolean(entry.ok),
      status_code: Number(entry.status_code || (entry.ok ? 200 : 0)),
      latency_ms: Math.max(0, Number(entry.latency_ms || 0)),
      input_tokens: Number(entry.input_tokens || 0),
      output_tokens: Number(entry.output_tokens || 0),
      rules_count: Number(entry.rules_count || 0),
      filename: String(entry.filename || ''),
      summary: String(entry.summary || '').slice(0, 180),
      error: String(entry.error || '').slice(0, 260)
    };
    fs.appendFileSync(logsPath, JSON.stringify(rec) + '\n', 'utf8');

    // Keep log file compact (max MAX_LOG_ENTRIES lines)
    const raw = fs.readFileSync(logsPath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    if (lines.length > MAX_LOG_ENTRIES + 25) {
      fs.writeFileSync(logsPath, lines.slice(-MAX_LOG_ENTRIES).join('\n') + '\n', 'utf8');
    }
    return rec;
  } catch (err) {
    console.warn('[Gemini] Log write warning:', err.message);
    return null;
  }
}

function listGeminiLogs({ limit = 100, status = 'all' } = {}, logsPath = DEFAULT_LOGS_PATH) {
  if (!fs.existsSync(logsPath)) {
    return { ok: true, logs: [], stats: { total: 0, success: 0, errors: 0, avg_latency_ms: 0, total_tokens: 0 } };
  }
  try {
    const lines = fs.readFileSync(logsPath, 'utf8').split('\n').filter(Boolean);
    const parsed = [];
    for (const line of lines) {
      try { parsed.push(JSON.parse(line)); } catch (err) { void err; }
    }
    const total = parsed.length;
    const success = parsed.filter((x) => x.ok).length;
    const errors = total - success;
    const avgLatency = total ? Math.round(parsed.reduce((s, x) => s + Number(x.latency_ms || 0), 0) / total) : 0;
    const totalTokens = parsed.reduce((s, x) => s + Number(x.input_tokens || 0) + Number(x.output_tokens || 0), 0);

    let filtered = parsed;
    if (status === 'ok' || status === 'success') filtered = parsed.filter((x) => x.ok);
    else if (status === 'error' || status === 'errors') filtered = parsed.filter((x) => !x.ok);

    const maxItems = Math.max(1, Math.min(200, Number(limit || 100)));
    return {
      ok: true,
      logs: filtered.slice(-maxItems).reverse(),
      stats: { total, success, errors, avg_latency_ms: avgLatency, total_tokens: totalTokens }
    };
  } catch (err) {
    console.warn('[Gemini] Log read warning:', err.message);
    return { ok: true, logs: [], stats: { total: 0, success: 0, errors: 0, avg_latency_ms: 0, total_tokens: 0 } };
  }
}

function clearGeminiLogs(logsPath = DEFAULT_LOGS_PATH) {
  try {
    if (fs.existsSync(logsPath)) fs.writeFileSync(logsPath, '', 'utf8');
  } catch (err) {
    console.warn('[Gemini] Log clear warning:', err.message);
  }
  return { ok: true, logs: [], stats: { total: 0, success: 0, errors: 0, avg_latency_ms: 0, total_tokens: 0 } };
}

// ============================================================================
// 3. Constant AI Behavior Rules Store (data/ai_behavior_rules.json)
// ============================================================================
function loadBehaviorRulesDoc(rulesPath = DEFAULT_RULES_PATH) {
  const empty = { version: 1, constant_by_default: true, rules: [], updated_at: null };
  if (!fs.existsSync(rulesPath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.rules)) return empty;
    const normalizedRules = parsed.rules.map((r) => {
      const isBranch = r.scope === 'branch' || r.scope === 'department';
      const branch = isBranch ? String(r.branch || r.department || '').trim() : '';
      return { ...r, scope: isBranch ? 'branch' : 'global', branch };
    });
    return { ...empty, ...parsed, rules: normalizedRules };
  } catch (err) {
    console.warn('[Gemini] Rules read warning:', err.message);
    return empty;
  }
}

function saveBehaviorRulesDoc(doc, rulesPath = DEFAULT_RULES_PATH) {
  const next = {
    version: 1,
    constant_by_default: true,
    rules: Array.isArray(doc.rules) ? doc.rules : [],
    updated_at: new Date().toISOString()
  };
  writeJsonAtomic(rulesPath, next);
  return next;
}

function listBehaviorRules(rulesPath = DEFAULT_RULES_PATH) {
  const doc = loadBehaviorRulesDoc(rulesPath);
  const sorted = [...doc.rules].sort((a, b) => {
    const pa = Number(a.priority || 50);
    const pb = Number(b.priority || 50);
    if (pa !== pb) return pa - pb;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  return {
    ok: true,
    constant_by_default: true,
    categories: RULE_CATEGORIES,
    rules: sorted,
    active_count: sorted.filter((r) => r.is_active !== false).length,
    total_count: sorted.length,
    updated_at: doc.updated_at
  };
}

function createBehaviorRule(payload = {}, rulesPath = DEFAULT_RULES_PATH) {
  const title = String(payload.title || '').trim();
  const instruction = String(payload.instruction || '').trim();
  if (!instruction) throw new Error('Rule instruction text is required');
  const scope = (payload.scope === 'branch' || payload.scope === 'department') ? 'branch' : 'global';
  const branch = scope === 'branch' ? String(payload.branch || payload.department || '').trim() : '';
  if (scope === 'branch' && !branch) {
    throw new Error('Please choose a branch for a branch-wise rule');
  }
  const category = RULE_CATEGORIES.some((c) => c.id === payload.category) ? payload.category : 'attendance';
  const now = new Date().toISOString();
  const rule = {
    id: `rule_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title: title || (scope === 'branch' ? `${branch} Branch Rule` : 'Global AI Rule'),
    scope,
    branch,
    category,
    instruction,
    is_active: payload.is_active !== false,
    is_default: payload.is_default !== false,
    priority: Number.isFinite(Number(payload.priority)) ? Math.max(1, Math.min(999, Number(payload.priority))) : 50,
    created_at: now,
    updated_at: now
  };
  const doc = loadBehaviorRulesDoc(rulesPath);
  doc.rules.push(rule);
  saveBehaviorRulesDoc(doc, rulesPath);
  return { ok: true, rule, ...listBehaviorRules(rulesPath) };
}

function updateBehaviorRule(ruleId, patch = {}, rulesPath = DEFAULT_RULES_PATH) {
  const doc = loadBehaviorRulesDoc(rulesPath);
  const idx = doc.rules.findIndex((r) => r.id === ruleId);
  if (idx < 0) throw new Error('Rule not found');
  const cur = doc.rules[idx];
  const nextScope = patch.scope !== undefined
    ? ((patch.scope === 'branch' || patch.scope === 'department') ? 'branch' : 'global')
    : (cur.scope === 'department' ? 'branch' : cur.scope);
  const nextBranch = nextScope === 'branch'
    ? String(patch.branch !== undefined ? patch.branch : (patch.department !== undefined ? patch.department : (cur.branch || cur.department || ''))).trim()
    : '';
  if (nextScope === 'branch' && !nextBranch) {
    throw new Error('Branch name is required for a branch-wise rule');
  }
  const nextInstruction = patch.instruction !== undefined ? String(patch.instruction).trim() : cur.instruction;
  if (!nextInstruction) throw new Error('Rule instruction text cannot be empty');

  const updated = {
    ...cur,
    title: patch.title !== undefined ? (String(patch.title).trim() || cur.title) : cur.title,
    scope: nextScope,
    branch: nextBranch,
    category: patch.category !== undefined && RULE_CATEGORIES.some((c) => c.id === patch.category) ? patch.category : cur.category,
    instruction: nextInstruction,
    is_active: patch.is_active !== undefined ? Boolean(patch.is_active) : cur.is_active,
    is_default: patch.is_default !== undefined ? Boolean(patch.is_default) : cur.is_default,
    priority: patch.priority !== undefined && Number.isFinite(Number(patch.priority))
      ? Math.max(1, Math.min(999, Number(patch.priority)))
      : cur.priority,
    updated_at: new Date().toISOString()
  };
  doc.rules[idx] = updated;
  saveBehaviorRulesDoc(doc, rulesPath);
  return { ok: true, rule: updated, ...listBehaviorRules(rulesPath) };
}

function deleteBehaviorRule(ruleId, rulesPath = DEFAULT_RULES_PATH) {
  const doc = loadBehaviorRulesDoc(rulesPath);
  const idx = doc.rules.findIndex((r) => r.id === ruleId);
  if (idx < 0) throw new Error('Rule not found');
  const [removed] = doc.rules.splice(idx, 1);
  saveBehaviorRulesDoc(doc, rulesPath);
  return { ok: true, removed, ...listBehaviorRules(rulesPath) };
}

function getActiveBehaviorRules(rulesPath = DEFAULT_RULES_PATH) {
  const { rules } = listBehaviorRules(rulesPath);
  return rules.filter((r) => r.is_active !== false);
}

// ============================================================================
// 4. Zero-Dependency HTTPS Gemini API Client (Supports AQ. & AIza keys + Failover)
// ============================================================================
function extractJsonFromModelText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch (err) { void err; }
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    try { return JSON.parse(fenced[1].trim()); } catch (err) { void err; }
  }
  const firstBrace = s.indexOf('{');
  const lastBrace = s.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try { return JSON.parse(s.slice(firstBrace, lastBrace + 1)); } catch (err) { void err; }
  }
  return null;
}

function callGeminiApi({ apiKey, model = DEFAULT_GEMINI_MODEL, systemInstruction = '', userPrompt = '', historyContents = [], timeoutMs = 45000, expectJson = true }) {
  return new Promise((resolve, reject) => {
    if (!apiKey) return reject(new Error('Gemini API key is not configured'));
    const activeModel = normalizeGeminiModel(model);
    const priorTurns = Array.isArray(historyContents)
      ? historyContents.filter((t) => t && (t.role === 'user' || t.role === 'model') && Array.isArray(t.parts) && t.parts.length)
      : [];
    const bodyObj = {
      contents: [...priorTurns, { role: 'user', parts: [{ text: String(userPrompt || '') }] }],
      generationConfig: {
        maxOutputTokens: 8192
      }
    };
    if (systemInstruction) {
      bodyObj.systemInstruction = { parts: [{ text: String(systemInstruction) }] };
    }
    if (expectJson) {
      bodyObj.generationConfig.responseMimeType = 'application/json';
    }
    const payload = Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const reqPath = `/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;

    const req = https.request({
      hostname: 'generativelanguage.googleapis.com',
      port: 443,
      path: reqPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': payload.length,
        'x-goog-api-key': apiKey
      },
      timeout: timeoutMs
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (err) { void err; }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const apiErr = parsed?.error?.message || `Gemini API returned HTTP ${res.statusCode}`;
          const err = new Error(apiErr);
          err.statusCode = res.statusCode;
          return reject(err);
        }
        const parts = parsed?.candidates?.[0]?.content?.parts || [];
        const text = parts.map((p) => p.text || '').join('\n').trim();
        resolve({
          text,
          json: expectJson ? extractJsonFromModelText(text) : null,
          usage: parsed?.usageMetadata || null,
          statusCode: res.statusCode
        });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Gemini API request timed out. Try a smaller file or Gemini 3.5 Flash-Lite.'));
    });
    req.on('error', (err) => {
      reject(new Error(`Unable to reach Gemini API: ${err.message}`));
    });
    req.write(payload);
    req.end();
  });
}

async function callGeminiWithFailover({
  model,
  systemInstruction,
  userPrompt,
  historyContents = [],
  timeoutMs = 45000,
  expectJson = true,
  configPath = DEFAULT_CONFIG_PATH,
  logsPath = DEFAULT_LOGS_PATH,
  action = 'chat',
  rulesCount = 0,
  filename = '',
  apiCaller = callGeminiApi
}) {
  const cfg = loadGeminiConfig(configPath);
  const ordered = [];
  const active = cfg.api_keys.find((k) => k.id === cfg.active_key_id);
  if (active) ordered.push(active);
  if (cfg.auto_failover !== false) {
    for (const k of cfg.api_keys) {
      if (!active || k.id !== active.id) ordered.push(k);
    }
  }
  if (!ordered.length) throw new Error('No Gemini API key configured');

  let lastErr = null;
  for (let i = 0; i < ordered.length; i += 1) {
    const keyEntry = ordered[i];
    const rawKey = decryptKeyEntry(keyEntry);
    if (!rawKey) continue;
    const t0 = Date.now();
    try {
      const res = await apiCaller({
        apiKey: rawKey,
        model: normalizeGeminiModel(model || cfg.model),
        systemInstruction,
        userPrompt,
        historyContents,
        timeoutMs,
        expectJson
      });
      const latencyMs = Date.now() - t0;
      recordKeyUsage(keyEntry.id, { ok: true }, configPath);
      appendGeminiLog({
        action,
        model: normalizeGeminiModel(model || cfg.model),
        key_label: keyEntry.label || 'Gemini Key',
        ok: true,
        status_code: res.statusCode || 200,
        latency_ms: latencyMs,
        input_tokens: res.usage?.promptTokenCount || 0,
        output_tokens: res.usage?.candidatesTokenCount || 0,
        rules_count: rulesCount,
        filename,
        summary: res.json?.title || 'Completed'
      }, logsPath);
      return { res, keyUsed: keyEntry };
    } catch (err) {
      const latencyMs = Date.now() - t0;
      lastErr = err;
      recordKeyUsage(keyEntry.id, { ok: false, error: err.message }, configPath);
      appendGeminiLog({
        action,
        model: normalizeGeminiModel(model || cfg.model),
        key_label: keyEntry.label || 'Gemini Key',
        ok: false,
        status_code: err.statusCode || 0,
        latency_ms: latencyMs,
        rules_count: rulesCount,
        filename,
        error: err.message
      }, logsPath);
      // Fail over to backup key on 429 quota/rate-limit or 401/403 key error
      const canRetry = (err.statusCode === 429 || err.statusCode === 401 || err.statusCode === 403) && i + 1 < ordered.length;
      if (!canRetry) throw err;
    }
  }
  throw lastErr || new Error('Gemini API call failed');
}

async function testGeminiConnection({ apiKey = '', keyId = '', model = '', configPath = DEFAULT_CONFIG_PATH, logsPath = DEFAULT_LOGS_PATH, apiCaller = callGeminiApi } = {}) {
  const cfg = loadGeminiConfig(configPath);
  let targetKeyEntry = null;
  let keyToUse = String(apiKey || '').trim();
  if (!keyToUse && keyId) {
    targetKeyEntry = cfg.api_keys.find((k) => k.id === keyId) || null;
    if (targetKeyEntry) keyToUse = decryptKeyEntry(targetKeyEntry);
  }
  if (!keyToUse) {
    targetKeyEntry = cfg.api_keys.find((k) => k.id === cfg.active_key_id) || cfg.api_keys[0] || null;
    if (targetKeyEntry) keyToUse = decryptKeyEntry(targetKeyEntry);
  }

  const modelToUse = normalizeGeminiModel(model || cfg.model);
  if (!keyToUse) {
    return { ok: false, error: 'Please add or paste a Gemini API key first.' };
  }
  if (isLikelyFilePath(keyToUse)) {
    return { ok: false, error: 'The saved value looks like a file path, not a Gemini API key. Remove it and paste your key from Google AI Studio.' };
  }
  const keyLabel = targetKeyEntry ? targetKeyEntry.label : 'Direct Key Test';
  const t0 = Date.now();
  try {
    const res = await apiCaller({
      apiKey: keyToUse,
      model: modelToUse,
      userPrompt: 'Respond with JSON {"status":"ok","message":"Gemini connected"}',
      timeoutMs: 15000,
      expectJson: true
    });
    const latencyMs = Date.now() - t0;
    const msg = `Connected to ${modelToUse} in ${latencyMs}ms`;
    if (targetKeyEntry) {
      recordKeyUsage(targetKeyEntry.id, { ok: true }, configPath);
      saveGeminiConfig({
        enabled: true,
        last_tested_at: new Date().toISOString(),
        last_test_status: 'ok',
        last_test_message: msg
      }, configPath);
    }
    appendGeminiLog({
      action: 'test_connection',
      model: modelToUse,
      key_label: keyLabel,
      ok: true,
      status_code: res.statusCode || 200,
      latency_ms: latencyMs,
      input_tokens: res.usage?.promptTokenCount || 0,
      output_tokens: res.usage?.candidatesTokenCount || 0,
      summary: msg
    }, logsPath);
    return { ok: true, model: modelToUse, latency_ms: latencyMs, message: msg, reply: res.json || res.text, config: getSanitizedGeminiConfig(configPath) };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const msg = err.message || 'Connection failed';
    if (targetKeyEntry) {
      recordKeyUsage(targetKeyEntry.id, { ok: false, error: msg }, configPath);
      saveGeminiConfig({
        last_tested_at: new Date().toISOString(),
        last_test_status: 'error',
        last_test_message: msg
      }, configPath);
    }
    appendGeminiLog({
      action: 'test_connection',
      model: modelToUse,
      key_label: keyLabel,
      ok: false,
      status_code: err.statusCode || 0,
      latency_ms: latencyMs,
      error: msg
    }, logsPath);
    return { ok: false, model: modelToUse, error: msg, config: getSanitizedGeminiConfig(configPath) };
  }
}

// ============================================================================
// 5. Attendance Excel / CSV / DAT Parsing & Full-ERP Context Assembly
// ============================================================================
function parseAttendanceFileForAssistant(buffer, filename = 'attendance.xlsx') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded file is empty');
  }
  const parsed = parseSpreadsheetBuffer(buffer, filename);
  const sheets = Array.isArray(parsed?.sheets) ? parsed.sheets : [];
  const compactSheets = [];
  let totalRows = 0;
  const MAX_ROWS_FOR_PROMPT = 350;
  let capturedRows = 0;

  for (const sh of sheets) {
    const rawRows = Array.isArray(sh.rows) ? sh.rows : [];
    const nonEmpty = rawRows
      .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []))
      .filter((row) => row.some((c) => c !== ''));
    totalRows += nonEmpty.length;
    const remaining = Math.max(0, MAX_ROWS_FOR_PROMPT - capturedRows);
    const slice = nonEmpty.slice(0, remaining).map((row) => row.slice(0, 40));
    capturedRows += slice.length;
    compactSheets.push({
      name: sh.name || 'Sheet1',
      total_rows: nonEmpty.length,
      included_rows: slice.length,
      rows: slice
    });
  }

  return {
    filename: String(filename || 'attendance.xlsx'),
    format: parsed?.format || path.extname(filename).toLowerCase() || 'unknown',
    sheet_names: compactSheets.map((s) => s.name),
    total_rows: totalRows,
    included_rows: capturedRows,
    truncated: totalRows > capturedRows,
    sheets: compactSheets
  };
}

function buildSafeCompanyContext(store, activeMonth = '', reportId = '') {
  const normalized = ensureCompaniesModel(store);
  const activeCmp = getActiveCompany(normalized);
  const months = Object.keys(normalized.payroll_months || {}).sort();
  const ym = activeMonth && /^\d{4}-\d{2}$/.test(activeMonth)
    ? activeMonth
    : (months[months.length - 1] || new Date().toISOString().slice(0, 7));

  const mobj = normalized.payroll_months?.[ym] || null;
  const employees = (normalized.employees || []).map((e) => ({
    id: e.id,
    code: e.code || '',
    name: e.name || '',
    department: e.department || 'General',
    branch: e.branch || '',
    designation: e.designation || '',
    shift_name: e.shift_name || '',
    status: e.status || 'active',
    salary_mode: e.salary_mode || 'gross',
    base_gross: Number(e.base_gross || 0),
    pf_enabled: Boolean(e.pf_enabled),
    esi_enabled: Boolean(e.esi_enabled),
    ptax_enabled: Boolean(e.ptax_enabled)
  }));

  const departments = Array.from(new Set([
    ...((activeCmp?.departments || []).map((d) => (typeof d === 'string' ? d : d.name)).filter(Boolean)),
    ...employees.map((e) => e.department).filter(Boolean)
  ]));

  const branches = (normalized.policies?.branches || []).map((b) => ({
    name: b.name,
    target_days: b.target_days || 27,
    weekly_off: b.weekly_off || 'Sunday'
  }));

  const monthRecords = mobj ? (mobj.records || []).map((r) => ({
    employee_id: r.employee_id,
    present_from_system: Number(r.present_from_system || 0),
    cl_used: Number(r.cl_used || 0),
    late_deduction_days: Number(r.late_deduction_days || 0),
    payable_days: Number(r.payable_days || 0),
    advance_deduction: Number(r.advance_deduction || 0),
    net_pay: Number(r.net_pay || 0),
    in_hand_bank: Number(r.in_hand_bank || 0)
  })) : [];

  // Live ERP health alerts (zero PII) so Gemini can directly fix detected issues
  let liveAlerts = [];
  try {
    const scan = runSentinelScan(normalized, { activeMonth: ym, recordLearning: false });
    if (scan && Array.isArray(scan.findings)) {
      liveAlerts = scan.findings.slice(0, 15).map((f) => ({
        severity: f.severity,
        code: f.code,
        title: f.title,
        message: f.message,
        target_view: f.target_view
      }));
    }
  } catch (err) {
    console.warn('[Gemini] Sentinel context warning:', err.message);
  }

  let attachedReport = null;
  if (reportId) {
    try {
      const ds = buildReportDataset(normalized, {
        report_id: reportId,
        filters: { month: ym, period_mode: 'active_month' },
        unmask_pii: false
      });
      if (ds && ds.ok) {
        attachedReport = {
          report_id: reportId,
          title: ds.report?.title || reportId,
          period_label: ds.period_label,
          row_count: ds.row_count,
          columns: (ds.columns || []).map((c) => c.label || c.key),
          totals: ds.totals || null,
          sample_rows: (ds.rows || []).slice(0, 80)
        };
      }
    } catch (err) {
      console.warn('[Gemini] Report attach warning:', err.message);
    }
  }

  return {
    company_name: activeCmp?.name || normalized.meta?.company_name || 'Simple HR',
    active_month: ym,
    month_status: mobj?.status || 'uninitialized',
    calendar_days: Number(mobj?.calendar_days || 30),
    target_days: Number(mobj?.target_days || 27),
    branches,
    departments,
    employees_count: employees.length,
    employees,
    month_records: monthRecords,
    pending_leaves_count: (normalized.leaves || []).filter((l) => l.status === 'pending').length,
    active_loans_count: (normalized.arrears_loans || []).filter((x) => x.status === 'active').length,
    live_erp_alerts: liveAlerts,
    attached_report: attachedReport
  };
}

function buildGeminiPrompts({ message, context, activeRules, parsedFile, conversationMemory = null }) {
  const globalRules = activeRules.filter((r) => r.scope !== 'branch');
  const branchRules = activeRules.filter((r) => r.scope === 'branch');

  const rulesBlock = [
    '=== CONSTANT AI BEHAVIOR RULES (MANDATORY — FOLLOW ON EVERY REQUEST) ===',
    globalRules.length
      ? 'Global Rules:\n' + globalRules.map((r, i) => `${i + 1}. [${r.category}] ${r.title}: ${r.instruction}`).join('\n')
      : 'Global Rules: None configured.',
    branchRules.length
      ? 'Branch-Wise Rules:\n' + branchRules.map((r, i) => `${i + 1}. [Branch: ${r.branch} | ${r.category}] ${r.title}: ${r.instruction}`).join('\n')
      : 'Branch-Wise Rules: None configured.'
  ].join('\n\n');

  const memoryGuidance = conversationMemory && conversationMemory.total_prior_messages > 0
    ? [
        '=== CONVERSATION MEMORY & CONTINUATION ===',
        `You are continuing an ongoing conversation ("${conversationMemory.thread_title || 'Saved Chat'}", ${conversationMemory.total_prior_messages} earlier message(s)).`,
        'Always remember and build upon prior messages, earlier uploaded attendance files, branch calculations, and proposed fixes in this thread.',
        'When the user gives follow-up instructions like "now change that", "recalculate for that branch", "what about him", or "apply that instead", resolve references seamlessly from conversation history without asking them to repeat earlier data.',
        conversationMemory.prior_files && conversationMemory.prior_files.length
          ? `Files previously discussed in this thread: ${conversationMemory.prior_files.join(', ')}`
          : '',
        conversationMemory.earlier_summary
          ? `Earlier thread summary (older than recent window):\n${conversationMemory.earlier_summary}`
          : ''
      ].filter(Boolean).join('\n')
    : '';

  const systemInstruction = [
    'You are the Simple HR Smart Assistant powered by Gemini API inside a full Indian HRMS & Payroll ERP.',
    'You MUST strictly obey all Constant AI Behavior Rules (both Global and Branch-Wise) on every request, file analysis, attendance calculation, late-mark calculation, ERP fix, and report review.',
    'Maintain seamless multi-turn conversation continuity: remember prior questions, answers, uploaded attendance tables, branch summaries, and proposed fixes from this chat thread.',
    'When a biometric or attendance Excel/CSV file is attached:',
    '1. Detect the file layout automatically (even messy device exports like ONtime, Secureye, matrix sheets, or punch logs).',
    '2. Match each person in the file to the company employee list by employee code or closest name.',
    '3. Apply the matching Branch-Wise Constant Rules (and Global Rules) to compute present_days, absent_days, late_marks, late_deduction_days, paid_leaves, and final payable_days.',
    '4. Rearrange the messy data into a clean structured `rearranged_attendance` array.',
    'When the user asks to fix issues anywhere in the ERP (employees, departments, branches, attendance, payroll math, or saving a new constant rule), populate `proposed_fixes` using these supported action types:',
    '- `update_employee`: target_id = employee_id, field in (department, designation, branch, shift_name, status, base_gross, salary_mode, pf_enabled, esi_enabled, ptax_enabled, phone, email, doj), new_value',
    '- `update_attendance`: target_id = employee_id, field in (present_from_system, cl_used, late_deduction_days, advance_deduction, extra_h, extra_cl), new_value',
    '- `add_department`: field = "name", new_value = department name',
    '- `add_branch`: field = "name", new_value = branch name',
    '- `create_rule`: field = "instruction", new_value = { title, scope: "global"|"branch", branch, category, instruction }',
    '- `recalc_month`: field = "month", new_value = YYYY-MM',
    'Always respond with valid JSON matching this exact schema:',
    JSON.stringify({
      title: 'Short clear title',
      answer: 'Plain-English summary answering the user and explaining calculations or fixes',
      bullets: ['Key finding or rule applied'],
      branch_summary: [
        { branch: 'Head Office', employees: 0, total_late_marks: 0, total_deduction_days: 0, avg_payable_days: 0, rule_applied: 'Summary of rule used' }
      ],
      rearranged_attendance: [
        {
          employee_id: 'Exact id from employees list or empty string if unmatched',
          employee_code: 'Code',
          employee_name: 'Name',
          department: 'Department',
          branch: 'Branch',
          present_days: 0,
          absent_days: 0,
          late_marks: 0,
          late_deduction_days: 0,
          paid_leaves: 0,
          payable_days: 0,
          notes: 'How late marks and payable days were calculated'
        }
      ],
      proposed_fixes: [
        {
          id: 'fix_1',
          type: 'update_employee | update_attendance | add_department | add_branch | create_rule | recalc_month',
          target_id: 'employee_id or empty for company-level action',
          label: 'Short plain-English description of fix',
          field: 'field name',
          new_value: 'New value',
          reason: 'Why this fix helps'
        }
      ],
      target_view: 'attendance | payroll | employees | reports | company | ai'
    })
  ].join('\n');

  const userPayload = {
    user_command: String(message || '').trim() || (parsedFile ? 'Analyze this uploaded attendance file, rearrange the data cleanly, and calculate attendance, late marks, and payable days branch-wise using my constant rules.' : 'Check my full ERP health, highlight any issues, and propose 1-click fixes.'),
    constant_rules_count: activeRules.length,
    conversation_memory: conversationMemory || null,
    company_context: context,
    uploaded_file: parsedFile || null
  };

  return {
    systemInstruction: [systemInstruction, rulesBlock, memoryGuidance].filter(Boolean).join('\n\n'),
    userPrompt: JSON.stringify(userPayload)
  };
}

function resolveEmployeeIdForRow(row, employees) {
  if (row.employee_id && employees.some((e) => e.id === row.employee_id)) return row.employee_id;
  const code = String(row.employee_code || '').trim().toLowerCase();
  if (code) {
    const byCode = employees.find((e) => String(e.code || '').trim().toLowerCase() === code);
    if (byCode) return byCode.id;
  }
  const name = String(row.employee_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (name) {
    const exact = employees.find((e) => String(e.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === name);
    if (exact) return exact.id;
    const partial = employees.find((e) => String(e.name || '').trim().toLowerCase().includes(name) || name.includes(String(e.name || '').trim().toLowerCase()));
    if (partial) return partial.id;
  }
  return '';
}

const SUPPORTED_FIX_TYPES = new Set([
  'update_employee', 'update_attendance', 'add_department', 'add_branch', 'create_rule', 'recalc_month'
]);

// ============================================================================
// 5b. Persistent Multi-Turn Chat History Store (data/ai_chat_history.json)
// ============================================================================
function loadChatHistoryDoc(historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const empty = { version: 1, threads: [], updated_at: null };
  if (!fs.existsSync(historyPath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.threads)) return empty;
    return { ...empty, ...parsed };
  } catch (err) {
    console.warn('[Gemini] Chat history read warning:', err.message);
    return empty;
  }
}

function saveChatHistoryDoc(doc, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const threads = Array.isArray(doc.threads) ? doc.threads.slice(0, MAX_CHAT_THREADS) : [];
  const next = { version: 1, threads, updated_at: new Date().toISOString() };
  writeJsonAtomic(historyPath, next);
  return next;
}

function deriveThreadTitle(text, filename = '') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean) return clean.length > 54 ? `${clean.slice(0, 51)}…` : clean;
  if (filename) return `Excel: ${String(filename).slice(0, 44)}`;
  return 'New Chat';
}

function summarizeChatThread(t) {
  const msgs = Array.isArray(t.messages) ? t.messages : [];
  const lastMsg = msgs[msgs.length - 1];
  const previewRaw = lastMsg
    ? (lastMsg.role === 'assistant' ? (lastMsg.result?.summary || lastMsg.result?.title || lastMsg.text || '') : (lastMsg.text || lastMsg.filename || ''))
    : '';
  return {
    id: t.id,
    title: t.title || 'New Chat',
    created_at: t.created_at || null,
    updated_at: t.updated_at || t.created_at || null,
    message_count: msgs.length,
    preview: String(previewRaw).replace(/\s+/g, ' ').trim().slice(0, 90)
  };
}

function listChatThreads(historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const doc = loadChatHistoryDoc(historyPath);
  const sorted = [...doc.threads].sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));
  return { ok: true, threads: sorted.map(summarizeChatThread) };
}

function getChatThread(threadId, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const doc = loadChatHistoryDoc(historyPath);
  const found = doc.threads.find((t) => t.id === threadId);
  if (!found) throw new Error('Chat thread not found');
  return { ok: true, thread: found };
}

function createChatThread({ title = 'New Chat' } = {}, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const doc = loadChatHistoryDoc(historyPath);
  const now = new Date().toISOString();
  const thread = {
    id: `chat_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title: String(title || '').trim().slice(0, 80) || 'New Chat',
    created_at: now,
    updated_at: now,
    messages: []
  };
  doc.threads.unshift(thread);
  saveChatHistoryDoc(doc, historyPath);
  return { ok: true, thread, threads: listChatThreads(historyPath).threads };
}

function renameChatThread(threadId, title, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const clean = String(title || '').trim().slice(0, 80);
  if (!clean) throw new Error('Chat title cannot be empty');
  const doc = loadChatHistoryDoc(historyPath);
  const found = doc.threads.find((t) => t.id === threadId);
  if (!found) throw new Error('Chat thread not found');
  found.title = clean;
  found.updated_at = new Date().toISOString();
  saveChatHistoryDoc(doc, historyPath);
  return { ok: true, thread: found, threads: listChatThreads(historyPath).threads };
}

function deleteChatThread(threadId, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const doc = loadChatHistoryDoc(historyPath);
  const idx = doc.threads.findIndex((t) => t.id === threadId);
  if (idx < 0) throw new Error('Chat thread not found');
  doc.threads.splice(idx, 1);
  saveChatHistoryDoc(doc, historyPath);
  return { ok: true, threads: listChatThreads(historyPath).threads };
}

function clearChatHistory(historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  saveChatHistoryDoc({ version: 1, threads: [] }, historyPath);
  return { ok: true, threads: [] };
}

function summarizeAssistantTurnForMemory(m) {
  const r = m.result || {};
  const pieces = [
    r.title ? `Title: ${r.title}` : '',
    r.summary ? `Answer: ${r.summary}` : (m.text || ''),
    r.file_info && r.file_info.filename ? `Analyzed File: ${r.file_info.filename} (${r.file_info.total_rows || 0} rows)` : '',
    Array.isArray(r.bullets) && r.bullets.length ? `Key Points: ${r.bullets.slice(0, 6).join('; ')}` : ''
  ];
  const bSum = Array.isArray(r.branch_summary) && r.branch_summary.length ? r.branch_summary : (Array.isArray(r.department_summary) ? r.department_summary : []);
  if (bSum.length) {
    pieces.push('Branch Summary: ' + bSum.slice(0, 10).map((b) => `${b.branch || b.department || 'Branch'} (${b.employees || 0} staff, lates ${b.total_late_marks || 0}, ded ${b.total_deduction_days || 0}d, avg pay ${b.avg_payable_days || 0}d)`).join(' | '));
  }
  if (Array.isArray(r.rearranged_attendance) && r.rearranged_attendance.length) {
    const compactRows = r.rearranged_attendance.slice(0, 25).map((row) =>
      `${row.employee_name || row.employee_code || 'Staff'} [${row.branch || '-'}] P:${row.present_days} A:${row.absent_days} L:${row.late_marks} Ded:${row.late_deduction_days} Pay:${row.payable_days}`
    );
    pieces.push(`Rearranged Attendance (${r.rearranged_attendance.length} rows): ${compactRows.join('; ')}`);
  }
  if (Array.isArray(r.proposed_fixes) && r.proposed_fixes.length) {
    pieces.push('Proposed Fixes: ' + r.proposed_fixes.slice(0, 8).map((f) => `${f.label || f.type} (${f.field}=${JSON.stringify(f.new_value)})`).join('; '));
  }
  return pieces.filter(Boolean).join('\n').slice(0, 2800);
}

function buildConversationMemory(thread, maxTurns = MAX_CONTEXT_TURNS) {
  if (!thread || !Array.isArray(thread.messages) || !thread.messages.length) {
    return { historyContents: [], memoryMeta: null };
  }
  const allMsgs = thread.messages;
  const cutoff = Math.max(0, allMsgs.length - maxTurns);
  const older = allMsgs.slice(0, cutoff);
  const recent = allMsgs.slice(cutoff);
  const priorFiles = [];
  for (const m of allMsgs) {
    if (m.filename && !priorFiles.includes(m.filename)) priorFiles.push(m.filename);
    if (m.result && m.result.file_info && m.result.file_info.filename && !priorFiles.includes(m.result.file_info.filename)) {
      priorFiles.push(m.result.file_info.filename);
    }
  }
  const earlierSummary = older.length
    ? older.slice(-12).map((m) => {
        if (m.role === 'user') return `User: ${String(m.text || '').slice(0, 140)}${m.filename ? ` [${m.filename}]` : ''}`;
        return `Assistant: ${String((m.result && m.result.summary) || m.text || '').slice(0, 180)}`;
      }).join('\n').slice(0, 1400)
    : '';

  const historyContents = [];
  for (const m of recent) {
    if (m.role === 'user') {
      const parts = [String(m.text || '').trim()];
      if (m.filename) parts.push(`[Attached file: ${m.filename}]`);
      if (m.report_id) parts.push(`[Attached report: ${m.report_id}]`);
      const txt = parts.filter(Boolean).join(' ');
      if (txt) historyContents.push({ role: 'user', parts: [{ text: txt }] });
    } else if (m.role === 'assistant') {
      const txt = summarizeAssistantTurnForMemory(m);
      if (txt) historyContents.push({ role: 'model', parts: [{ text: txt }] });
    }
  }

  return {
    historyContents,
    memoryMeta: {
      thread_id: thread.id,
      thread_title: thread.title || 'Saved Chat',
      total_prior_messages: allMsgs.length,
      memory_turns_sent: historyContents.length,
      prior_files: priorFiles.slice(-6),
      earlier_summary: earlierSummary
    }
  };
}

function buildHistoryContents(thread) {
  return buildConversationMemory(thread).historyContents;
}

function appendChatExchange({ threadId = '', userMessage = '', filename = '', reportId = '', assistantResult = null, historyPath = DEFAULT_CHAT_HISTORY_PATH }) {
  const doc = loadChatHistoryDoc(historyPath);
  const now = new Date().toISOString();
  let thread = threadId ? doc.threads.find((t) => t.id === threadId) : null;
  if (!thread) {
    thread = {
      id: `chat_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      title: deriveThreadTitle(userMessage, filename),
      created_at: now,
      updated_at: now,
      messages: []
    };
    doc.threads.unshift(thread);
  } else {
    if ((!thread.title || thread.title === 'New Chat') && (!thread.messages || thread.messages.length === 0)) {
      thread.title = deriveThreadTitle(userMessage, filename);
    }
    doc.threads = [thread, ...doc.threads.filter((t) => t.id !== thread.id)];
  }

  const userMsgObj = {
    id: `msg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    role: 'user',
    ts: now,
    text: String(userMessage || '').trim() || (filename ? `Analyze ${filename}` : 'Check ERP workspace'),
    filename: String(filename || ''),
    report_id: String(reportId || '')
  };
  const asstMsgObj = {
    id: `msg_${(Date.now() + 1).toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    role: 'assistant',
    ts: new Date().toISOString(),
    text: String(assistantResult?.summary || assistantResult?.title || ''),
    result: assistantResult
  };
  thread.messages = [...(thread.messages || []), userMsgObj, asstMsgObj].slice(-MAX_MESSAGES_PER_THREAD);
  thread.updated_at = asstMsgObj.ts;
  saveChatHistoryDoc(doc, historyPath);
  return { thread, threads: listChatThreads(historyPath).threads };
}

async function runGeminiAssistantChat({
  store,
  message = '',
  month = '',
  fileBase64 = '',
  filename = '',
  reportId = '',
  threadId = '',
  useMemory = true,
  configPath = DEFAULT_CONFIG_PATH,
  rulesPath = DEFAULT_RULES_PATH,
  logsPath = DEFAULT_LOGS_PATH,
  historyPath = DEFAULT_CHAT_HISTORY_PATH,
  apiCaller = callGeminiApi
}) {
  const t0 = Date.now();
  const cfg = loadGeminiConfig(configPath);
  const apiKey = getDecryptedApiKey(configPath);
  const activeRules = cfg.auto_apply_rules !== false ? getActiveBehaviorRules(rulesPath) : [];
  const context = buildSafeCompanyContext(store, month, reportId);

  let existingThread = null;
  if (threadId) {
    try { existingThread = getChatThread(threadId, historyPath).thread; } catch (err) { console.warn('[Gemini] Thread lookup warning:', err.message); }
  }
  const memBundle = useMemory !== false ? buildConversationMemory(existingThread) : { historyContents: [], memoryMeta: null };
  const historyContents = memBundle.historyContents;
  const conversationMemory = memBundle.memoryMeta;

  let parsedFile = null;
  if (fileBase64) {
    const buf = Buffer.from(String(fileBase64), 'base64');
    parsedFile = parseAttendanceFileForAssistant(buf, filename || 'attendance.xlsx');
  }

  // Fallback to local on-device engine if Gemini API is not configured or disabled
  if (!apiKey || !cfg.enabled) {
    const localAns = answerDatabaseQuestion(store, message || 'Show payroll summary and anomalies', { activeMonth: context.active_month });
    const bullets = [...(localAns.bullets || [])];
    if (parsedFile) {
      bullets.unshift(`Parsed "${parsedFile.filename}" (${parsedFile.total_rows} rows across ${parsedFile.sheet_names.length} sheet(s): ${parsedFile.sheet_names.join(', ')}). Click "Gemini Keys & Logs" above to enable Gemini API for automatic rearrangement and branch-wise late-mark math.`);
    }
    if (activeRules.length) {
      bullets.push(`${activeRules.length} Constant AI Behavior Rule(s) are saved and ready — they will automatically execute on every Gemini API call.`);
    }
    const fallbackResult = {
      ok: true,
      engine: 'on-device-fallback',
      model: 'local-sentinel',
      question: message || (parsedFile ? `Uploaded ${parsedFile.filename}` : 'Workspace overview'),
      title: parsedFile ? `File Parsed Locally: ${parsedFile.filename}` : (localAns.title || 'On-Device Assistant'),
      summary: parsedFile
        ? 'Your Excel file was parsed cleanly on this device. Open "Gemini Keys & Logs" to activate your Gemini API key for full AI rearrangement and 1-click ERP fixes.'
        : (localAns.summary || 'Instant on-device answer (Gemini API is paused or not configured).'),
      bullets,
      branch_summary: [],
      department_summary: [],
      rearranged_attendance: [],
      proposed_fixes: [],
      file_info: parsedFile ? { filename: parsedFile.filename, total_rows: parsedFile.total_rows, sheet_names: parsedFile.sheet_names } : null,
      rules_applied: activeRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope, branch: r.branch || '' })),
      active_month: context.active_month,
      target_view: localAns.target_view || 'ai',
      memory_enabled: useMemory !== false,
      memory_turns_used: historyContents.length,
      latency_ms: Date.now() - t0
    };
    const persisted = appendChatExchange({
      threadId: existingThread ? existingThread.id : '',
      userMessage: message,
      filename: parsedFile ? parsedFile.filename : filename,
      reportId,
      assistantResult: fallbackResult,
      historyPath
    });
    return { ...fallbackResult, thread_id: persisted.thread.id, thread: persisted.thread, chat_threads: persisted.threads };
  }

  const { systemInstruction, userPrompt } = buildGeminiPrompts({ message, context, activeRules, parsedFile, conversationMemory });
  const { res: apiRes } = await callGeminiWithFailover({
    model: normalizeGeminiModel(cfg.model),
    systemInstruction,
    userPrompt,
    historyContents,
    timeoutMs: 45000,
    expectJson: true,
    configPath,
    logsPath,
    action: parsedFile ? 'excel_analysis' : 'erp_chat',
    rulesCount: activeRules.length,
    filename: parsedFile ? parsedFile.filename : '',
    apiCaller
  });

  const data = apiRes.json && typeof apiRes.json === 'object' ? apiRes.json : {
    title: 'Gemini Assistant Response',
    answer: apiRes.text || 'Completed analysis.',
    bullets: [],
    branch_summary: [],
    department_summary: [],
    rearranged_attendance: [],
    proposed_fixes: [],
    target_view: 'ai'
  };

  const empList = context.employees || [];
  const empById = new Map(empList.map((e) => [e.id, e]));

  const rearranged = Array.isArray(data.rearranged_attendance)
    ? data.rearranged_attendance.map((row) => {
        const resolvedId = resolveEmployeeIdForRow(row, empList);
        const emp = resolvedId ? empById.get(resolvedId) : null;
        return {
          employee_id: resolvedId,
          matched: Boolean(resolvedId),
          employee_code: String(row.employee_code || emp?.code || ''),
          employee_name: String(row.employee_name || emp?.name || ''),
          department: String(row.department || emp?.department || 'General'),
          branch: String(row.branch || emp?.branch || ''),
          present_days: Number(row.present_days || 0),
          absent_days: Number(row.absent_days || 0),
          late_marks: Number(row.late_marks || 0),
          late_deduction_days: Number(row.late_deduction_days || 0),
          paid_leaves: Number(row.paid_leaves || 0),
          payable_days: Number(row.payable_days || row.present_days || 0),
          notes: String(row.notes || '')
        };
      })
    : [];

  const proposedFixes = Array.isArray(data.proposed_fixes)
    ? data.proposed_fixes
        .filter((f) => f && SUPPORTED_FIX_TYPES.has(f.type))
        .map((f, idx) => ({
          id: String(f.id || `fix_${idx + 1}`),
          type: f.type,
          target_id: String(f.target_id || ''),
          label: String(f.label || `Apply ${f.type}`),
          field: String(f.field || ''),
          new_value: f.new_value,
          reason: String(f.reason || '')
        }))
        .filter((f) => {
          if (f.type === 'update_employee') return ALLOWED_EMP_FIX_FIELDS.has(f.field);
          if (f.type === 'update_attendance') return ALLOWED_ATT_FIX_FIELDS.has(f.field);
          return true;
        })
    : [];

  const branchSummary = Array.isArray(data.branch_summary)
    ? data.branch_summary
    : (Array.isArray(data.department_summary) ? data.department_summary : []);

  const resultObj = {
    ok: true,
    engine: 'gemini-api',
    model: normalizeGeminiModel(cfg.model),
    question: message || (parsedFile ? `Analyze ${parsedFile.filename}` : 'Assistant Request'),
    title: String(data.title || 'Gemini Analysis'),
    summary: String(data.answer || data.summary || ''),
    bullets: Array.isArray(data.bullets) ? data.bullets.map((b) => String(b)) : [],
    branch_summary: branchSummary,
    department_summary: Array.isArray(data.department_summary) ? data.department_summary : [],
    rearranged_attendance: rearranged,
    proposed_fixes: proposedFixes,
    file_info: parsedFile ? { filename: parsedFile.filename, total_rows: parsedFile.total_rows, sheet_names: parsedFile.sheet_names, truncated: parsedFile.truncated } : null,
    rules_applied: activeRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope, branch: r.branch || '' })),
    active_month: context.active_month,
    target_view: String(data.target_view || (rearranged.length ? 'attendance' : 'ai')),
    memory_enabled: useMemory !== false,
    memory_turns_used: historyContents.length,
    latency_ms: Date.now() - t0
  };

  const persisted = appendChatExchange({
    threadId: existingThread ? existingThread.id : '',
    userMessage: message,
    filename: parsedFile ? parsedFile.filename : filename,
    reportId,
    assistantResult: resultObj,
    historyPath
  });
  return { ...resultObj, thread_id: persisted.thread.id, thread: persisted.thread, chat_threads: persisted.threads };
}

// ============================================================================
// 6. Safe Validated Full-ERP Appliers (Attendance Plan + Full ERP Fixes)
// ============================================================================
function ensureDraftMonth(store, ym) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) throw new Error('Valid month (YYYY-MM) is required');
  if (!store.payroll_months) store.payroll_months = {};
  let mobj = store.payroll_months[ym];
  if (mobj && (mobj.status === 'locked' || mobj.status === 'paid')) {
    throw new Error(`Payroll month ${ym} is ${mobj.status}. Reopen it before applying attendance updates.`);
  }
  if (!mobj) {
    const [y, m] = ym.split('-').map(Number);
    const calDays = new Date(y, m, 0).getDate();
    const targetDays = Math.max(24, calDays - 4);
    mobj = {
      month: ym,
      status: 'draft',
      calendar_days: calDays,
      target_days: targetDays,
      created_at: new Date().toISOString(),
      records: []
    };
    const activeEmps = (store.employees || []).filter((e) => e.status === 'active');
    mobj.records = activeEmps.map((emp) => {
      const rec = {
        employee_id: emp.id,
        branch: emp.branch || '',
        department: emp.department || '',
        base_gross: Number(emp.base_gross || 0),
        salary_mode: emp.salary_mode || 'gross',
        present_from_system: targetDays,
        cl_used: 0,
        late_deduction_days: 0,
        late_marks: 0,
        advance_deduction: 0,
        extra_h: 0,
        extra_cl: 0
      };
      recalcRecord(rec, mobj, emp, store.policies || {}, true);
      return rec;
    });
    store.payroll_months[ym] = mobj;
  }
  return mobj;
}

function applyAttendancePlanToStore(store, { month, rows = [] } = {}) {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('No attendance rows provided to apply');
  }
  const mobj = ensureDraftMonth(store, month);
  const empMap = new Map((store.employees || []).map((e) => [e.id, e]));
  const recMap = new Map((mobj.records || []).map((r) => [r.employee_id, r]));

  let updated = 0;
  let created = 0;
  const unmatched = [];

  for (const row of rows) {
    const empId = resolveEmployeeIdForRow(row, store.employees || []);
    const emp = empId ? empMap.get(empId) : null;
    if (!emp) {
      unmatched.push(row.employee_name || row.employee_code || 'Unknown');
      continue;
    }
    const targetDays = Number(mobj.target_days || 27);
    const present = Number(row.present_days);
    const paidLeaves = Math.max(0, Number(row.paid_leaves || 0));
    const lateMarks = Math.max(0, Number(row.late_marks || 0));
    const lateDedDays = Math.max(0, Number(row.late_deduction_days || 0));
    const effectivePresent = Number.isFinite(present) ? Math.max(0, roundMoney(present, 'exact_paise')) : targetDays;

    let rec = recMap.get(emp.id);
    if (!rec) {
      rec = {
        employee_id: emp.id,
        branch: emp.branch || '',
        department: emp.department || '',
        base_gross: Number(emp.base_gross || 0),
        salary_mode: emp.salary_mode || 'gross',
        present_from_system: effectivePresent,
        cl_used: paidLeaves,
        late_deduction_days: lateDedDays,
        late_marks: lateMarks,
        advance_deduction: 0,
        extra_h: 0,
        extra_cl: 0
      };
      mobj.records.push(rec);
      recMap.set(emp.id, rec);
      created += 1;
    } else {
      rec.present_from_system = effectivePresent;
      rec.cl_used = paidLeaves;
      rec.late_deduction_days = lateDedDays;
      rec.late_marks = lateMarks;
      updated += 1;
    }
    rec.ai_attendance_note = String(row.notes || 'Applied via Gemini Smart Assistant');
    recalcRecord(rec, mobj, emp, store.policies || {}, true);
  }

  return {
    ok: true,
    month,
    updated_count: updated,
    created_count: created,
    unmatched_count: unmatched.length,
    unmatched: unmatched.slice(0, 20)
  };
}

function applyProposedFixesToStore(store, { month, fixes = [], rulesPath = DEFAULT_RULES_PATH } = {}) {
  if (!Array.isArray(fixes) || !fixes.length) {
    throw new Error('No fixes provided to apply');
  }
  ensureCompaniesModel(store);
  const activeCmp = getActiveCompany(store);
  const empMap = new Map((store.employees || []).map((e) => [e.id, e]));
  let applied = 0;
  let skipped = 0;
  const details = [];

  for (const fix of fixes) {
    if (!fix || !SUPPORTED_FIX_TYPES.has(fix.type)) { skipped += 1; continue; }

    if (fix.type === 'update_employee') {
      if (!fix.target_id || !ALLOWED_EMP_FIX_FIELDS.has(fix.field)) { skipped += 1; continue; }
      const emp = empMap.get(fix.target_id);
      if (!emp) { skipped += 1; continue; }
      if (ALLOWED_EMP_BOOL_FIELDS.has(fix.field)) {
        emp[fix.field] = Boolean(fix.new_value === true || fix.new_value === 'true' || fix.new_value === 1);
      } else if (ALLOWED_EMP_NUM_FIELDS.has(fix.field)) {
        const n = Number(fix.new_value);
        if (!Number.isFinite(n) || n < 0) { skipped += 1; continue; }
        emp[fix.field] = n;
      } else {
        emp[fix.field] = String(fix.new_value ?? '').trim();
      }
      applied += 1;
      details.push(`${emp.name}: set ${fix.field} = ${emp[fix.field]}`);
    } else if (fix.type === 'update_attendance') {
      if (!fix.target_id || !ALLOWED_ATT_FIX_FIELDS.has(fix.field)) { skipped += 1; continue; }
      const mobj = ensureDraftMonth(store, month);
      const emp = empMap.get(fix.target_id);
      const rec = (mobj.records || []).find((r) => r.employee_id === fix.target_id);
      if (!emp || !rec) { skipped += 1; continue; }
      const numVal = Number(fix.new_value);
      if (!Number.isFinite(numVal) || numVal < 0) { skipped += 1; continue; }
      rec[fix.field] = numVal;
      recalcRecord(rec, mobj, emp, store.policies || {}, true);
      applied += 1;
      details.push(`${emp.name} (${month}): set ${fix.field} = ${numVal}`);
    } else if (fix.type === 'add_department') {
      const name = String(typeof fix.new_value === 'object' ? fix.new_value?.name : fix.new_value || '').trim();
      if (!name || !activeCmp) { skipped += 1; continue; }
      try {
        addDepartment(store, activeCmp.id, { name });
        applied += 1;
        details.push(`Added department: ${name}`);
      } catch (err) {
        console.warn('[Gemini] add_department skipped:', err.message);
        skipped += 1;
      }
    } else if (fix.type === 'add_branch') {
      const name = String(typeof fix.new_value === 'object' ? fix.new_value?.name : fix.new_value || '').trim();
      if (!name || !activeCmp) { skipped += 1; continue; }
      try {
        addBranch(store, activeCmp.id, { name });
        applied += 1;
        details.push(`Added branch: ${name}`);
      } catch (err) {
        console.warn('[Gemini] add_branch skipped:', err.message);
        skipped += 1;
      }
    } else if (fix.type === 'create_rule') {
      const payload = typeof fix.new_value === 'object' && fix.new_value
        ? fix.new_value
        : { title: fix.label || 'Assistant Rule', scope: 'global', category: 'general', instruction: String(fix.new_value || '') };
      try {
        createBehaviorRule(payload, rulesPath);
        applied += 1;
        details.push(`Saved constant rule: ${payload.title || 'Assistant Rule'}`);
      } catch (err) {
        console.warn('[Gemini] create_rule skipped:', err.message);
        skipped += 1;
      }
    } else if (fix.type === 'recalc_month') {
      const ym = String(fix.new_value || month || '').trim();
      try {
        const mobj = ensureDraftMonth(store, ym);
        for (const rec of mobj.records || []) {
          const emp = empMap.get(rec.employee_id);
          if (emp) recalcRecord(rec, mobj, emp, store.policies || {}, true);
        }
        applied += 1;
        details.push(`Recalculated full payroll for ${ym} (${(mobj.records || []).length} records)`);
      } catch (err) {
        console.warn('[Gemini] recalc_month skipped:', err.message);
        skipped += 1;
      }
    } else {
      skipped += 1;
    }
  }

  return { ok: true, applied_count: applied, skipped_count: skipped, details };
}

function getAssistantMeta(store, configPath = DEFAULT_CONFIG_PATH, rulesPath = DEFAULT_RULES_PATH, logsPath = DEFAULT_LOGS_PATH, historyPath = DEFAULT_CHAT_HISTORY_PATH) {
  const normalized = ensureCompaniesModel(store);
  const activeCmp = getActiveCompany(normalized);
  const branches = Array.from(new Set([
    ...((activeCmp?.branches || []).map((b) => (typeof b === 'string' ? b : b.name)).filter(Boolean)),
    ...((normalized.policies?.branches || []).map((b) => b.name).filter(Boolean)),
    ...((normalized.employees || []).map((e) => e.branch).filter(Boolean))
  ])).sort();
  const departments = Array.from(new Set([
    ...((activeCmp?.departments || []).map((d) => (typeof d === 'string' ? d : d.name)).filter(Boolean)),
    ...((normalized.employees || []).map((e) => e.department).filter(Boolean))
  ])).sort();
  const catalog = getReportCatalog(normalized);
  return {
    ok: true,
    gemini: getSanitizedGeminiConfig(configPath),
    rules: listBehaviorRules(rulesPath),
    logs: listGeminiLogs({ limit: 50 }, logsPath),
    chat_threads: listChatThreads(historyPath).threads,
    branches,
    departments,
    reports: (catalog.reports || []).map((r) => ({ id: r.id, title: r.title }))
  };
}

module.exports = {
  SUPPORTED_MODELS,
  RULE_CATEGORIES,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_CONFIG_PATH,
  DEFAULT_RULES_PATH,
  DEFAULT_LOGS_PATH,
  DEFAULT_CHAT_HISTORY_PATH,
  loadGeminiConfig,
  getSanitizedGeminiConfig,
  saveGeminiConfig,
  addApiKey,
  activateApiKey,
  deleteApiKey,
  getDecryptedApiKey,
  appendGeminiLog,
  listGeminiLogs,
  clearGeminiLogs,
  testGeminiConnection,
  listBehaviorRules,
  createBehaviorRule,
  updateBehaviorRule,
  deleteBehaviorRule,
  getActiveBehaviorRules,
  listChatThreads,
  getChatThread,
  createChatThread,
  renameChatThread,
  deleteChatThread,
  clearChatHistory,
  parseAttendanceFileForAssistant,
  buildSafeCompanyContext,
  buildGeminiPrompts,
  callGeminiApi,
  runGeminiAssistantChat,
  applyAttendancePlanToStore,
  applyProposedFixesToStore,
  getAssistantMeta
};
