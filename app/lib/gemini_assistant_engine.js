'use strict';

// ============================================================================
// Simple HR — Gemini API Assistant, Constant Behavior Rules & Excel Analyzer
// Zero external npm dependencies (pure Node.js built-ins).
// All config & rules persist inside PAYROLL_ROOT/data/ (portable single folder).
// PII (PAN, Aadhaar, Bank Account, UAN) is NEVER sent to external APIs.
// ============================================================================

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');

const { PAYROLL_ROOT } = require('./db');
const { encryptPII, decryptPII } = require('./security');
const { parseSpreadsheetBuffer } = require('./xlsx_engine');
const { ensureCompaniesModel, getActiveCompany } = require('./company_engine');
const { recalcRecord, roundMoney } = require('./payroll_math');
const { buildReportDataset, getReportCatalog } = require('./report_engine');
const { answerDatabaseQuestion } = require('./ai_sentinel_engine');

const DATA_DIR = path.join(PAYROLL_ROOT, 'data');
const DEFAULT_CONFIG_PATH = path.join(DATA_DIR, 'ai_gemini_config.json');
const DEFAULT_RULES_PATH = path.join(DATA_DIR, 'ai_behavior_rules.json');

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEPRECATED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.0-flash-lite']);
const SUPPORTED_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast & Recommended)' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Smart & Complex Excel)' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Legacy Compatible)' }
];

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

const RULE_CATEGORIES = [
  { id: 'attendance', label: 'Attendance & Late Marks' },
  { id: 'payroll', label: 'Payroll & Deductions' },
  { id: 'excel', label: 'Excel Cleanup & Mapping' },
  { id: 'reports', label: 'Reports & Summaries' },
  { id: 'general', label: 'General AI Behavior' }
];

const ALLOWED_EMP_FIX_FIELDS = new Set(['department', 'designation', 'branch', 'shift_name', 'status']);
const ALLOWED_ATT_FIX_FIELDS = new Set(['present_from_system', 'cl_used', 'late_deduction_days', 'advance_deduction', 'extra_h', 'extra_cl']);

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
// 1. Encrypted Gemini API Configuration (data/ai_gemini_config.json)
// ============================================================================
function loadGeminiConfig(configPath = DEFAULT_CONFIG_PATH) {
  const defaults = {
    enabled: false,
    model: DEFAULT_GEMINI_MODEL,
    api_key_enc: '',
    temperature: 0.2,
    auto_apply_rules: true,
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
    return merged;
  } catch (err) {
    console.warn('[Gemini] Config read warning:', err.message);
    return defaults;
  }
}

function getDecryptedApiKey(configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  if (!cfg.api_key_enc) return '';
  try {
    return String(decryptPII(cfg.api_key_enc) || '').trim();
  } catch (err) {
    console.warn('[Gemini] Key decrypt warning:', err.message);
    return '';
  }
}

function getSanitizedGeminiConfig(configPath = DEFAULT_CONFIG_PATH) {
  const cfg = loadGeminiConfig(configPath);
  const rawKey = getDecryptedApiKey(configPath);
  const keyLooksInvalid = isLikelyFilePath(rawKey);
  return {
    enabled: Boolean(cfg.enabled && rawKey && !keyLooksInvalid),
    model: normalizeGeminiModel(cfg.model),
    has_api_key: Boolean(rawKey),
    key_looks_invalid: keyLooksInvalid,
    masked_api_key: maskApiKey(rawKey),
    temperature: Number.isFinite(Number(cfg.temperature)) ? Number(cfg.temperature) : 0.2,
    auto_apply_rules: cfg.auto_apply_rules !== false,
    last_tested_at: cfg.last_tested_at || null,
    last_test_status: keyLooksInvalid ? 'error' : (cfg.last_test_status || 'untested'),
    last_test_message: keyLooksInvalid
      ? 'Saved value looks like a file path instead of a Gemini API key. Click Remove Key and paste your API key from Google AI Studio (aistudio.google.com/apikey).'
      : (cfg.last_test_message || ''),
    updated_at: cfg.updated_at || null,
    supported_models: SUPPORTED_MODELS
  };
}

function saveGeminiConfig(patch = {}, configPath = DEFAULT_CONFIG_PATH) {
  const current = loadGeminiConfig(configPath);
  const next = { ...current };

  if (typeof patch.api_key === 'string') {
    const trimmed = patch.api_key.trim();
    if (trimmed) {
      if (isLikelyFilePath(trimmed)) {
        throw new Error('That looks like a file path, not a Gemini API key. Paste your API key from Google AI Studio (aistudio.google.com/apikey).');
      }
      if (/\s/.test(trimmed)) {
        throw new Error('Gemini API keys cannot contain spaces. Paste only the key string.');
      }
      next.api_key_enc = encryptPII(trimmed);
      next.last_test_status = 'untested';
      next.last_test_message = '';
      if (patch.enabled === undefined) next.enabled = true;
    }
  }
  if (patch.clear_api_key === true) {
    next.api_key_enc = '';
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
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (typeof patch.auto_apply_rules === 'boolean') next.auto_apply_rules = patch.auto_apply_rules;
  if (patch.temperature !== undefined) {
    const t = Number(patch.temperature);
    if (Number.isFinite(t)) next.temperature = Math.max(0, Math.min(1, t));
  }
  if (patch.last_tested_at !== undefined) next.last_tested_at = patch.last_tested_at;
  if (patch.last_test_status !== undefined) next.last_test_status = patch.last_test_status;
  if (patch.last_test_message !== undefined) next.last_test_message = patch.last_test_message;
  next.updated_at = new Date().toISOString();

  writeJsonAtomic(configPath, next, 0o600);
  return getSanitizedGeminiConfig(configPath);
}

// ============================================================================
// 2. Constant AI Behavior Rules Store (data/ai_behavior_rules.json)
//    Stays constant by default across all chats, Excel analyses, and reports.
// ============================================================================
function loadBehaviorRulesDoc(rulesPath = DEFAULT_RULES_PATH) {
  const empty = { version: 1, constant_by_default: true, rules: [], updated_at: null };
  if (!fs.existsSync(rulesPath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.rules)) return empty;
    return { ...empty, ...parsed };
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
  const scope = payload.scope === 'department' ? 'department' : 'global';
  const department = scope === 'department' ? String(payload.department || '').trim() : '';
  if (scope === 'department' && !department) {
    throw new Error('Please choose a department for a department-wise rule');
  }
  const category = RULE_CATEGORIES.some((c) => c.id === payload.category) ? payload.category : 'attendance';
  const now = new Date().toISOString();
  const rule = {
    id: `rule_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title: title || (scope === 'department' ? `${department} Rule` : 'Global AI Rule'),
    scope,
    department,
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
  const nextScope = patch.scope !== undefined ? (patch.scope === 'department' ? 'department' : 'global') : cur.scope;
  const nextDept = nextScope === 'department'
    ? String(patch.department !== undefined ? patch.department : cur.department).trim()
    : '';
  if (nextScope === 'department' && !nextDept) {
    throw new Error('Department name is required for a department-wise rule');
  }
  const nextInstruction = patch.instruction !== undefined ? String(patch.instruction).trim() : cur.instruction;
  if (!nextInstruction) throw new Error('Rule instruction text cannot be empty');

  const updated = {
    ...cur,
    title: patch.title !== undefined ? (String(patch.title).trim() || cur.title) : cur.title,
    scope: nextScope,
    department: nextDept,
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
// 3. Zero-Dependency HTTPS Gemini API Client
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

function callGeminiApi({ apiKey, model = DEFAULT_GEMINI_MODEL, systemInstruction = '', userPrompt = '', timeoutMs = 45000, expectJson = true }) {
  return new Promise((resolve, reject) => {
    if (!apiKey) return reject(new Error('Gemini API key is not configured'));
    const activeModel = normalizeGeminiModel(model);
    const bodyObj = {
      contents: [{ role: 'user', parts: [{ text: String(userPrompt || '') }] }],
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
          usage: parsed?.usageMetadata || null
        });
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Gemini API request timed out. Try a smaller file or Gemini 2.5 Flash.'));
    });
    req.on('error', (err) => {
      reject(new Error(`Unable to reach Gemini API: ${err.message}`));
    });
    req.write(payload);
    req.end();
  });
}

async function testGeminiConnection({ apiKey = '', model = '', configPath = DEFAULT_CONFIG_PATH } = {}) {
  const cfg = loadGeminiConfig(configPath);
  const keyToUse = String(apiKey || '').trim() || getDecryptedApiKey(configPath);
  const modelToUse = normalizeGeminiModel(model || cfg.model);
  if (!keyToUse) {
    return { ok: false, error: 'Please enter a Gemini API key first.' };
  }
  if (isLikelyFilePath(keyToUse)) {
    return { ok: false, error: 'The saved value looks like a file path, not a Gemini API key. Click Remove Key, paste your API key from Google AI Studio (aistudio.google.com/apikey), and save again.' };
  }
  const t0 = Date.now();
  try {
    const res = await callGeminiApi({
      apiKey: keyToUse,
      model: modelToUse,
      userPrompt: 'Respond with JSON {"status":"ok","message":"Gemini connected"}',
      timeoutMs: 15000,
      expectJson: true
    });
    const latencyMs = Date.now() - t0;
    const msg = `Connected to ${modelToUse} in ${latencyMs}ms`;
    if (!apiKey) {
      saveGeminiConfig({
        last_tested_at: new Date().toISOString(),
        last_test_status: 'ok',
        last_test_message: msg
      }, configPath);
    }
    return { ok: true, model: modelToUse, latency_ms: latencyMs, message: msg, reply: res.json || res.text };
  } catch (err) {
    const msg = err.message || 'Connection failed';
    if (!apiKey) {
      saveGeminiConfig({
        last_tested_at: new Date().toISOString(),
        last_test_status: 'error',
        last_test_message: msg
      }, configPath);
    }
    return { ok: false, model: modelToUse, error: msg };
  }
}

// ============================================================================
// 4. Attendance Excel / CSV / DAT Parsing & Prompt Assembly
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
    status: e.status || 'active',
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
    net_pay: Number(r.net_pay || 0),
    in_hand_bank: Number(r.in_hand_bank || 0)
  })) : [];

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
    attached_report: attachedReport
  };
}

function buildGeminiPrompts({ message, context, activeRules, parsedFile }) {
  const globalRules = activeRules.filter((r) => r.scope !== 'department');
  const deptRules = activeRules.filter((r) => r.scope === 'department');

  const rulesBlock = [
    '=== CONSTANT AI BEHAVIOR RULES (MANDATORY — FOLLOW ON EVERY REQUEST) ===',
    globalRules.length
      ? 'Global Rules:\n' + globalRules.map((r, i) => `${i + 1}. [${r.category}] ${r.title}: ${r.instruction}`).join('\n')
      : 'Global Rules: None configured.',
    deptRules.length
      ? 'Department-Wise Rules:\n' + deptRules.map((r, i) => `${i + 1}. [Dept: ${r.department} | ${r.category}] ${r.title}: ${r.instruction}`).join('\n')
      : 'Department-Wise Rules: None configured.'
  ].join('\n\n');

  const systemInstruction = [
    'You are the Simple HR Smart Assistant powered by Gemini API inside an Indian HRMS & Payroll application.',
    'You MUST strictly obey all Constant AI Behavior Rules (both Global and Department-Wise) on every request, file analysis, attendance calculation, late-mark calculation, and report review.',
    'When a biometric or attendance Excel/CSV file is attached:',
    '1. Detect the file layout automatically (even messy device exports like ONtime, Secureye, matrix sheets, or punch logs).',
    '2. Match each person in the file to the company employee list by employee code or closest name.',
    '3. Apply the matching Department-Wise Constant Rules (and Global Rules) to compute present_days, absent_days, late_marks, late_deduction_days, paid_leaves, and final payable_days.',
    '4. Rearrange the messy data into a clean structured `rearranged_attendance` array.',
    'When the user asks to fix issues in the app (e.g. employee department/branch/designation/status or attendance days), populate `proposed_fixes` using only allowed fields (employee: department, designation, branch, shift_name, status; attendance: present_from_system, cl_used, late_deduction_days, advance_deduction, extra_h, extra_cl).',
    'Always respond with valid JSON matching this exact schema:',
    JSON.stringify({
      title: 'Short clear title',
      answer: 'Plain-English summary answering the user and explaining calculations',
      bullets: ['Key finding or rule applied'],
      department_summary: [
        { department: 'Sales', employees: 0, total_late_marks: 0, total_deduction_days: 0, avg_payable_days: 0, rule_applied: 'Summary of rule used' }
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
          type: 'update_employee | update_attendance',
          target_id: 'employee_id',
          label: 'Short description of fix',
          field: 'department | branch | designation | status | present_from_system | cl_used | late_deduction_days | advance_deduction | extra_h | extra_cl',
          new_value: 'New value',
          reason: 'Why this fix is recommended'
        }
      ],
      target_view: 'attendance | payroll | employees | reports | ai'
    })
  ].join('\n');

  const userPayload = {
    user_command: String(message || '').trim() || (parsedFile ? 'Analyze this uploaded attendance file, rearrange the data cleanly, and calculate attendance, late marks, and payable days department-wise using my constant rules.' : 'Summarize workspace health and key action items.'),
    constant_rules_count: activeRules.length,
    company_context: context,
    uploaded_file: parsedFile || null
  };

  return {
    systemInstruction: `${systemInstruction}\n\n${rulesBlock}`,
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

async function runGeminiAssistantChat({
  store,
  message = '',
  month = '',
  fileBase64 = '',
  filename = '',
  reportId = '',
  configPath = DEFAULT_CONFIG_PATH,
  rulesPath = DEFAULT_RULES_PATH,
  apiCaller = callGeminiApi
}) {
  const t0 = Date.now();
  const cfg = loadGeminiConfig(configPath);
  const apiKey = getDecryptedApiKey(configPath);
  const activeRules = cfg.auto_apply_rules !== false ? getActiveBehaviorRules(rulesPath) : [];
  const context = buildSafeCompanyContext(store, month, reportId);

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
      bullets.unshift(`Parsed "${parsedFile.filename}" (${parsedFile.total_rows} rows across ${parsedFile.sheet_names.length} sheet(s): ${parsedFile.sheet_names.join(', ')}). Connect your Gemini API key in the Gemini Setup tab to analyze, rearrange, and calculate department-wise attendance automatically.`);
    }
    if (activeRules.length) {
      bullets.push(`${activeRules.length} Constant AI Behavior Rule(s) are saved and ready — they will automatically execute on every Gemini API call once your key is connected.`);
    }
    return {
      ok: true,
      engine: 'on-device-fallback',
      model: 'local-sentinel',
      question: message || (parsedFile ? `Uploaded ${parsedFile.filename}` : 'Workspace overview'),
      title: parsedFile ? `File Parsed Locally: ${parsedFile.filename}` : (localAns.title || 'On-Device Assistant'),
      summary: parsedFile
        ? 'Your Excel file was parsed cleanly on this device. Add your Gemini API key in Gemini Setup to enable full AI rearrangement, department-wise late-mark math, and 1-click app fixes.'
        : (localAns.summary || 'Instant on-device answer (Gemini API not connected yet).'),
      bullets,
      department_summary: [],
      rearranged_attendance: [],
      proposed_fixes: [],
      file_info: parsedFile ? { filename: parsedFile.filename, total_rows: parsedFile.total_rows, sheet_names: parsedFile.sheet_names } : null,
      rules_applied: activeRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope, department: r.department })),
      active_month: context.active_month,
      target_view: localAns.target_view || 'ai',
      latency_ms: Date.now() - t0
    };
  }

  const { systemInstruction, userPrompt } = buildGeminiPrompts({ message, context, activeRules, parsedFile });
  const apiRes = await apiCaller({
    apiKey,
    model: normalizeGeminiModel(cfg.model),
    systemInstruction,
    userPrompt,
    timeoutMs: 45000,
    expectJson: true
  });

  const data = apiRes.json && typeof apiRes.json === 'object' ? apiRes.json : {
    title: 'Gemini Assistant Response',
    answer: apiRes.text || 'Completed analysis.',
    bullets: [],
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
        .filter((f) => f && (f.type === 'update_employee' || f.type === 'update_attendance'))
        .map((f, idx) => ({
          id: String(f.id || `fix_${idx + 1}`),
          type: f.type,
          target_id: String(f.target_id || ''),
          label: String(f.label || `Update ${f.field}`),
          field: String(f.field || ''),
          new_value: f.new_value,
          reason: String(f.reason || '')
        }))
        .filter((f) => (f.type === 'update_employee' ? ALLOWED_EMP_FIX_FIELDS.has(f.field) : ALLOWED_ATT_FIX_FIELDS.has(f.field)))
    : [];

  return {
    ok: true,
    engine: 'gemini-api',
    model: normalizeGeminiModel(cfg.model),
    question: message || (parsedFile ? `Analyze ${parsedFile.filename}` : 'Assistant Request'),
    title: String(data.title || 'Gemini Analysis'),
    summary: String(data.answer || data.summary || ''),
    bullets: Array.isArray(data.bullets) ? data.bullets.map((b) => String(b)) : [],
    department_summary: Array.isArray(data.department_summary) ? data.department_summary : [],
    rearranged_attendance: rearranged,
    proposed_fixes: proposedFixes,
    file_info: parsedFile ? { filename: parsedFile.filename, total_rows: parsedFile.total_rows, sheet_names: parsedFile.sheet_names, truncated: parsedFile.truncated } : null,
    rules_applied: activeRules.map((r) => ({ id: r.id, title: r.title, scope: r.scope, department: r.department })),
    active_month: context.active_month,
    target_view: String(data.target_view || (rearranged.length ? 'attendance' : 'ai')),
    latency_ms: Date.now() - t0
  };
}

// ============================================================================
// 5. Safe Validated Appliers (Attendance Plan + App Fixes)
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

function applyProposedFixesToStore(store, { month, fixes = [] } = {}) {
  if (!Array.isArray(fixes) || !fixes.length) {
    throw new Error('No fixes provided to apply');
  }
  const empMap = new Map((store.employees || []).map((e) => [e.id, e]));
  let applied = 0;
  let skipped = 0;
  const details = [];

  for (const fix of fixes) {
    if (!fix || !fix.target_id || !fix.field) { skipped += 1; continue; }
    if (fix.type === 'update_employee') {
      if (!ALLOWED_EMP_FIX_FIELDS.has(fix.field)) { skipped += 1; continue; }
      const emp = empMap.get(fix.target_id);
      if (!emp) { skipped += 1; continue; }
      emp[fix.field] = String(fix.new_value ?? '').trim();
      applied += 1;
      details.push(`${emp.name}: set ${fix.field} = ${emp[fix.field]}`);
    } else if (fix.type === 'update_attendance') {
      if (!ALLOWED_ATT_FIX_FIELDS.has(fix.field)) { skipped += 1; continue; }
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
    } else {
      skipped += 1;
    }
  }

  return { ok: true, applied_count: applied, skipped_count: skipped, details };
}

function getAssistantMeta(store, configPath = DEFAULT_CONFIG_PATH, rulesPath = DEFAULT_RULES_PATH) {
  const normalized = ensureCompaniesModel(store);
  const activeCmp = getActiveCompany(normalized);
  const departments = Array.from(new Set([
    ...((activeCmp?.departments || []).map((d) => (typeof d === 'string' ? d : d.name)).filter(Boolean)),
    ...((normalized.employees || []).map((e) => e.department).filter(Boolean))
  ])).sort();
  const catalog = getReportCatalog(normalized);
  return {
    ok: true,
    gemini: getSanitizedGeminiConfig(configPath),
    rules: listBehaviorRules(rulesPath),
    departments,
    reports: (catalog.reports || []).map((r) => ({ id: r.id, title: r.title }))
  };
}

module.exports = {
  SUPPORTED_MODELS,
  RULE_CATEGORIES,
  DEFAULT_CONFIG_PATH,
  DEFAULT_RULES_PATH,
  loadGeminiConfig,
  getSanitizedGeminiConfig,
  saveGeminiConfig,
  getDecryptedApiKey,
  testGeminiConnection,
  listBehaviorRules,
  createBehaviorRule,
  updateBehaviorRule,
  deleteBehaviorRule,
  getActiveBehaviorRules,
  parseAttendanceFileForAssistant,
  buildSafeCompanyContext,
  buildGeminiPrompts,
  callGeminiApi,
  runGeminiAssistantChat,
  applyAttendancePlanToStore,
  applyProposedFixesToStore,
  getAssistantMeta
};
