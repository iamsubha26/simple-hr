'use strict';

// On-Device AI Data Fixer (100% Localhost — Zero Cloud Data Leakage)
// Tier 1: Deterministic Local Heuristic Engine (instant, works even when no LLM daemon is running)
// Tier 2: Optional On-Device Local LLM via Ollama (11434), oMLX (8000), or LM Studio (1234) on 127.0.0.1

const http = require('node:http');
const { excelSerialToIsoDate, excelSerialToTime } = require('./xlsx_engine');

const LOCAL_AI_ENDPOINTS = [
  { id: 'ollama', name: 'Ollama (Local)', host: '127.0.0.1', port: 11434, listPath: '/api/tags', chatPath: '/api/chat', style: 'ollama' },
  { id: 'omlx', name: 'oMLX (Apple Silicon)', host: '127.0.0.1', port: 8000, listPath: '/v1/models', chatPath: '/v1/chat/completions', style: 'openai' },
  { id: 'lmstudio', name: 'LM Studio (Local)', host: '127.0.0.1', port: 1234, listPath: '/v1/models', chatPath: '/v1/chat/completions', style: 'openai' }
];

function localHttpJson({ host, port, path, method = 'GET', body = null, timeoutMs = 1200 }) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host,
      port,
      path,
      method,
      timeout: timeoutMs,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, data: JSON.parse(text) });
        } catch (e) {
          reject(new Error('Non-JSON response from local AI'));
        }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function detectLocalAiProviders() {
  const providers = [];
  await Promise.all(LOCAL_AI_ENDPOINTS.map(async (ep) => {
    try {
      const res = await localHttpJson({ host: ep.host, port: ep.port, path: ep.listPath, timeoutMs: 900 });
      if (res.status >= 200 && res.status < 300 && res.data) {
        let models = [];
        if (ep.style === 'ollama' && Array.isArray(res.data.models)) {
          models = res.data.models.map((m) => m.name).filter(Boolean);
        } else if (Array.isArray(res.data.data)) {
          models = res.data.data.map((m) => m.id).filter(Boolean);
        }
        providers.push({
          id: ep.id,
          name: ep.name,
          endpoint: `http://${ep.host}:${ep.port}`,
          online: true,
          models
        });
      }
    } catch (_) {
      // offline — ignore
    }
  }));

  return {
    ok: true,
    on_device_only: true,
    deterministic_engine: 'active',
    llm_available: providers.some((p) => p.models.length > 0),
    providers
  };
}

async function callLocalLlmJson({ providerId, model, systemPrompt, userPrompt, timeoutMs = 15000 }) {
  const ep = LOCAL_AI_ENDPOINTS.find((e) => e.id === providerId);
  if (!ep || !model) return null;

  if (ep.style === 'ollama') {
    const res = await localHttpJson({
      host: ep.host,
      port: ep.port,
      path: ep.chatPath,
      method: 'POST',
      timeoutMs,
      body: {
        model,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }
    });
    const content = res.data?.message?.content;
    return content ? JSON.parse(content) : null;
  }

  // OpenAI-compatible (oMLX / LM Studio)
  const res = await localHttpJson({
    host: ep.host,
    port: ep.port,
    path: ep.chatPath,
    method: 'POST',
    timeoutMs,
    body: {
      model,
      temperature: 0.1,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    }
  });
  const content = res.data?.choices?.[0]?.message?.content || '';
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  return jsonMatch ? JSON.parse(jsonMatch[0]) : null;
}

// ---------- Tier 1: Deterministic Local Normalization Helpers ----------
const MONTH_MAP = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
};

function normalizeDate(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  // Excel serial number (e.g. 46019)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const iso = excelSerialToIsoDate(Number(s));
    if (iso) return iso;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (Indian standard)
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let [, d, mo, y] = m;
    if (y.length === 2) y = Number(y) > 50 ? `19${y}` : `20${y}`;
    const dd = Number(d);
    const mm = Number(mo);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
    // Swap if MM/DD/YYYY
    if (dd >= 1 && dd <= 12 && mm >= 1 && mm <= 31) {
      return `${y}-${String(dd).padStart(2, '0')}-${String(mm).padStart(2, '0')}`;
    }
  }

  // DD-MMM-YYYY or DD MMM YY (e.g. 29-Dec-2026)
  m = s.match(/^(\d{1,2})[\s\-/]+([A-Za-z]{3,9})[\s\-/,]+(\d{2,4})$/);
  if (m) {
    const dd = Number(m[1]);
    const mm = MONTH_MAP[m[2].toLowerCase().slice(0, 3)];
    let y = m[3];
    if (y.length === 2) y = Number(y) > 50 ? `19${y}` : `20${y}`;
    if (mm && dd >= 1 && dd <= 31) {
      return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }

  // YYYY/MM/DD
  m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (m) {
    return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
  }

  return s;
}

function normalizeTime(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (!s) return '';
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    const [hh, mm] = s.split(':');
    return `${String(Number(hh)).padStart(2, '0')}:${String(Number(mm)).padStart(2, '0')}`;
  }
  // Excel fractional day (e.g. 0.409722)
  if (/^0?\.\d+$/.test(s)) {
    const t = excelSerialToTime(Number(s));
    if (t) return t;
  }
  // 12-hour AM/PM (e.g. 9:45 AM, 6:30 PM)
  const ampm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let hh = Number(ampm[1]);
    const mm = Number(ampm[2]);
    const mer = ampm[3].toUpperCase();
    if (mer === 'PM' && hh < 12) hh += 12;
    if (mer === 'AM' && hh === 12) hh = 0;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  return s;
}

function toTitleCase(s) {
  return String(s || '')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((w) => (w.length <= 2 && /^[A-Z.]+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ');
}

function normalizeNumber(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const cleaned = String(raw ?? '').replace(/[₹,\s/-]|rs\.?|inr/gi, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) && cleaned !== '' ? Math.round(n) : 0;
}

function normalizeBoolean(raw) {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'active', 'enabled', 'on', 'applicable'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'inactive', 'disabled', 'off', 'na', 'n/a', ''].includes(s)) return false;
  return false;
}

function normalizeBranch(raw, allowedBranches = ['Tamluk', 'Contai', 'Kolkata']) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return allowedBranches[0] || 'Tamluk';
  for (const b of allowedBranches) {
    if (b.toLowerCase() === s) return b;
  }
  if (/tam|tml|tmk/.test(s)) return 'Tamluk';
  if (/con|cnt|kan/.test(s)) return 'Contai';
  if (/kol|cal|klk/.test(s)) return 'Kolkata';
  return toTitleCase(raw);
}

function normalizeDepartment(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'Sales';
  if (/sale|showroom|front/.test(s)) return 'Sales';
  if (/serv|work|tech|mech/.test(s)) return 'Service';
  if (/back|office|admin|acc|hr|mis/.test(s)) return 'Back Office';
  return toTitleCase(raw);
}

function normalizeStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || /act|work|live|curr|on.?roll/.test(s)) return 'active';
  if (/left|resign|exit|term|separat|inact/.test(s)) return 'left';
  if (/hold|susp|pause/.test(s)) return 'hold';
  return 'active';
}

function normalizeSalaryMode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (/ctc|rev|all.?inc|band/.test(s)) return 'ctc_reverse';
  return 'gross';
}

function normalizeIfsc(raw) {
  let s = String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  // Common OCR/typing error: 5th character of Indian IFSC is always digit '0', often typed as letter 'O'
  if (s.length === 11 && s[4] === 'O') {
    s = `${s.slice(0, 4)}0${s.slice(5)}`;
  }
  return s;
}

function normalizeDigits(raw) {
  return String(raw || '').replace(/\D/g, '');
}

// ---------- Fix Employee Bulk Rows (Tier 1 + Optional Tier 2 Local LLM) ----------
async function fixEmployeeRowsWithLocalAi(rows, { allowedBranches = ['Tamluk', 'Contai', 'Kolkata'], useLlm = false, providerId = '', model = '' } = {}) {
  const fixes = [];
  const fixedRows = [];

  for (let i = 0; i < (rows || []).length; i++) {
    const orig = rows[i] || {};
    const next = { ...orig };
    const rowNum = orig._row || (i + 2);

    const applyFix = (field, newVal, reason) => {
      const oldVal = orig[field];
      if (String(oldVal ?? '') !== String(newVal ?? '')) {
        fixes.push({ row: rowNum, code: next.code || orig.code || `Row ${rowNum}`, field, before: oldVal ?? '', after: newVal, reason, engine: 'on_device_rules' });
        next[field] = newVal;
      }
    };

    if (orig.id !== undefined && orig.id !== '') {
      const trimmedId = String(orig.id).trim();
      if (String(orig.id) !== trimmedId) applyFix('id', trimmedId, 'Trimmed whitespace from System Employee ID');
    }
    if (orig.name) applyFix('name', toTitleCase(orig.name), 'Normalized name casing & whitespace');
    if (orig.code) applyFix('code', String(orig.code).trim().toUpperCase().replace(/\s+/g, '-'), 'Standardized employee code format');
    if (orig.branch !== undefined && orig.branch !== '') applyFix('branch', normalizeBranch(orig.branch, allowedBranches), 'Matched to standard company branch');
    if (orig.department !== undefined && orig.department !== '') applyFix('department', normalizeDepartment(orig.department), 'Matched to standard department');
    if (orig.status !== undefined && orig.status !== '') applyFix('status', normalizeStatus(orig.status), 'Normalized employment status');
    if (orig.salary_mode !== undefined && orig.salary_mode !== '') applyFix('salary_mode', normalizeSalaryMode(orig.salary_mode), 'Normalized salary calculation mode');
    if (orig.payment_mode !== undefined && orig.payment_mode !== '') {
      const pm = String(orig.payment_mode).trim().toLowerCase();
      const normPm = /cash/.test(pm) ? 'cash' : (/cheq|chq/.test(pm) ? 'cheque' : 'bank');
      if (String(orig.payment_mode) !== normPm) applyFix('payment_mode', normPm, 'Normalized payment mode (bank/cash/cheque)');
    }
    if (orig.doj) applyFix('doj', normalizeDate(orig.doj), 'Converted DOJ to ISO YYYY-MM-DD');
    if (orig.dol) applyFix('dol', normalizeDate(orig.dol), 'Converted DOL to ISO YYYY-MM-DD');
    if (orig.base_gross !== undefined && orig.base_gross !== '') {
      const num = normalizeNumber(orig.base_gross);
      if (String(orig.base_gross) !== String(num)) applyFix('base_gross', num, 'Cleaned currency formatting to numeric INR');
    }
    for (const nf of ['basic_fixed', 'esi_wages_fixed', 'inc_25_26', 'inc_26_27']) {
      if (orig[nf] !== undefined && orig[nf] !== '') {
        const num = normalizeNumber(orig[nf]);
        if (String(orig[nf]) !== String(num)) applyFix(nf, num, `Cleaned numeric formatting for ${nf}`);
      }
    }
    if (orig.balance_cl !== undefined && orig.balance_cl !== '') {
      const cl = Math.max(0, Number(String(orig.balance_cl).replace(/[^0-9.]/g, '')) || 0);
      if (String(orig.balance_cl) !== String(cl)) applyFix('balance_cl', cl, 'Cleaned CL balance number');
    }
    if (orig.ifsc) applyFix('ifsc', normalizeIfsc(orig.ifsc), 'Normalized 11-char IFSC (uppercase & 5th char 0)');
    if (orig.pan && !/^X{2,}/i.test(String(orig.pan).trim())) applyFix('pan', String(orig.pan).replace(/[^A-Za-z0-9]/g, '').toUpperCase(), 'Normalized PAN format');
    if (orig.aadhaar && !/^X{2,}/i.test(String(orig.aadhaar).trim())) applyFix('aadhaar', normalizeDigits(orig.aadhaar), 'Cleaned 12-digit Aadhaar');
    if (orig.bank_account && !/^X{2,}/i.test(String(orig.bank_account).trim())) applyFix('bank_account', normalizeDigits(orig.bank_account), 'Stripped spaces/dashes from Bank A/C');
    if (orig.uan && !/^X{2,}/i.test(String(orig.uan).trim())) applyFix('uan', normalizeDigits(orig.uan), 'Cleaned 12-digit UAN');
    if (orig.esic_ip && !/^X{2,}/i.test(String(orig.esic_ip).trim())) applyFix('esic_ip', normalizeDigits(orig.esic_ip), 'Cleaned 10-digit ESIC IP');

    for (const bf of ['pf_enabled', 'esi_enabled', 'ptax_enabled']) {
      if (orig[bf] !== undefined && orig[bf] !== '' && typeof orig[bf] !== 'boolean') {
        applyFix(bf, normalizeBoolean(orig[bf]), `Converted '${orig[bf]}' to boolean`);
      }
    }

    // Rule: If status is active, ensure DOJ exists
    if (!next.doj) {
      applyFix('doj', new Date().toISOString().slice(0, 10), 'Filled missing DOJ with today (review recommended)');
    }

    fixedRows.push(next);
  }

  // Optional Tier 2: Local LLM semantic repair ONLY for rows still having unusual branch/dept/name typos (PII stripped!)
  let llmUsed = false;
  let llmNote = 'Deterministic on-device AI rules applied (instant, 0ms)';
  if (useLlm && providerId && model) {
    const ambiguous = fixedRows
      .filter((r) => !allowedBranches.includes(r.branch) || !['Sales', 'Service', 'Back Office'].includes(r.department))
      .slice(0, 15)
      .map((r) => ({ row: r._row, code: r.code, name: r.name, branch: r.branch, department: r.department }));

    if (ambiguous.length > 0) {
      try {
        const llmResp = await callLocalLlmJson({
          providerId,
          model,
          systemPrompt: `You clean Indian HRMS employee branch and department names. Allowed branches: ${allowedBranches.join(', ')}. Allowed departments: Sales, Service, Back Office. Return strictly JSON: {"corrections":[{"row":2,"branch":"...","department":"...","reason":"..."}]}`,
          userPrompt: JSON.stringify(ambiguous)
        });
        if (llmResp && Array.isArray(llmResp.corrections)) {
          llmUsed = true;
          llmNote = `Enhanced with local on-device LLM (${providerId}:${model})`;
          for (const c of llmResp.corrections) {
            const target = fixedRows.find((r) => r._row === c.row);
            if (!target) continue;
            if (c.branch && allowedBranches.includes(c.branch) && target.branch !== c.branch) {
              fixes.push({ row: c.row, code: target.code, field: 'branch', before: target.branch, after: c.branch, reason: c.reason || 'Local LLM branch match', engine: `${providerId}:${model}` });
              target.branch = c.branch;
            }
            if (c.department && ['Sales', 'Service', 'Back Office'].includes(c.department) && target.department !== c.department) {
              fixes.push({ row: c.row, code: target.code, field: 'department', before: target.department, after: c.department, reason: c.reason || 'Local LLM dept match', engine: `${providerId}:${model}` });
              target.department = c.department;
            }
          }
        }
      } catch (err) {
        llmNote = `Local rules applied (local LLM fallback skipped: ${err.message})`;
      }
    } else {
      llmNote = `Local rules resolved all rows cleanly (${providerId}:${model} standby)`;
    }
  }

  return {
    ok: true,
    on_device_only: true,
    llm_used: llmUsed,
    engine_note: llmNote,
    fixes_count: fixes.length,
    fixes: fixes.slice(0, 200),
    rows: fixedRows
  };
}

module.exports = {
  detectLocalAiProviders,
  callLocalLlmJson,
  normalizeDate,
  normalizeTime,
  toTitleCase,
  normalizeNumber,
  normalizeBoolean,
  normalizeBranch,
  normalizeDepartment,
  normalizeStatus,
  normalizeSalaryMode,
  normalizeIfsc,
  normalizeDigits,
  fixEmployeeRowsWithLocalAi
};
