'use strict';

// Employee Bulk Operations Engine:
// - Native Sample Excel (.xlsx) Template Generator (with Field_Guide sheet)
// - Native Bulk Export (.xlsx) with optional audited PII unmasking
// - Bulk Upload / Import / Update Excel Parser with auto-header mapping, validation & diff preview
// - On-Device AI Data Fix integration + Atomic Apply (Insert New + Update Existing)
// - In-App Multi-Select Bulk Edit Engine

const { parseSpreadsheetBuffer, writeXlsxBuffer } = require('./xlsx_engine');
const { decryptEmployeePII, maskEmployeePII } = require('./security');
const { isValidIfsc } = require('./exporters');
const {
  normalizeDate, normalizeNumber, normalizeBoolean,
  normalizeBranch, normalizeDepartment, normalizeStatus, normalizeSalaryMode,
  normalizeIfsc, normalizeDigits, fixEmployeeRowsWithLocalAi
} = require('./local_ai_fixer');

const BULK_COLUMNS = [
  { key: 'code', label: 'Employee Code', required: true, sample: 'TML-099', aliases: /^(emp.?code|employee.?code|code|emp.?id|staff.?code|id)$/i },
  { key: 'name', label: 'Full Name', required: true, sample: 'Subrata Das', aliases: /^(full.?name|emp.?name|employee.?name|staff.?name|name)$/i },
  { key: 'branch', label: 'Branch', required: true, sample: 'Tamluk', aliases: /^(branch|location|office|site)$/i },
  { key: 'department', label: 'Department', required: true, sample: 'Sales', aliases: /^(department|dept|team|division)$/i },
  { key: 'status', label: 'Status', required: false, sample: 'active', aliases: /^(status|emp.?status|employment.?status|state)$/i },
  { key: 'doj', label: 'DOJ (YYYY-MM-DD)', required: false, sample: '2026-04-01', aliases: /^(doj|date.?of.?joining|joining.?date|join.?date|hire.?date)$/i },
  { key: 'dol', label: 'DOL (YYYY-MM-DD)', required: false, sample: '', aliases: /^(dol|date.?of.?leaving|leaving.?date|exit.?date|resign.?date)$/i },
  { key: 'salary_mode', label: 'Salary Mode', required: false, sample: 'ctc_reverse', aliases: /^(salary.?mode|mode|pay.?mode|calc.?mode)$/i },
  { key: 'base_gross', label: 'Base Gross / Fixed CTC (INR)', required: true, sample: 22000, aliases: /^(base.?gross|fixed.?ctc|ctc|gross|monthly.?salary|salary|base.?salary|base)$/i },
  { key: 'balance_cl', label: 'Balance CL', required: false, sample: 12, aliases: /^(balance.?cl|cl.?bal|cl.?balance|casual.?leave|cl)$/i },
  { key: 'pf_enabled', label: 'PF Enabled (Yes/No)', required: false, sample: 'Yes', aliases: /^(pf.?enabled|pf|epf|pf.?applicable)$/i },
  { key: 'esi_enabled', label: 'ESI Enabled (Yes/No)', required: false, sample: 'No', aliases: /^(esi.?enabled|esi|esic|esi.?applicable)$/i },
  { key: 'ptax_enabled', label: 'P.Tax Enabled (Yes/No)', required: false, sample: 'Yes', aliases: /^(ptax.?enabled|ptax|p.?tax|prof.?tax)$/i },
  { key: 'bank_account', label: 'Bank Account No', required: false, sample: '123456789012', aliases: /^(bank.?account|bank.?acc|account.?no|acc.?no|a\/c.?no|account)$/i },
  { key: 'ifsc', label: 'IFSC Code', required: false, sample: 'SBIN0001234', aliases: /^(ifsc|ifsc.?code|bank.?ifsc)$/i },
  { key: 'pan', label: 'PAN', required: false, sample: 'ABCDE1234F', aliases: /^(pan|pan.?no|pan.?number)$/i },
  { key: 'uan', label: 'UAN (12 digits)', required: false, sample: '100987654321', aliases: /^(uan|uan.?no|epf.?uan)$/i },
  { key: 'esic_ip', label: 'ESIC IP (10 digits)', required: false, sample: '', aliases: /^(esic.?ip|esic.?no|esi.?no|ip.?number)$/i },
  { key: 'biometric_pin', label: 'Biometric PIN', required: false, sample: '1099', aliases: /^(biometric.?pin|bio.?pin|enroll.?id|machine.?id|device.?pin)$/i }
];

// ---------- 1. Sample Excel Template (.xlsx) ----------
function generateEmployeeSampleXlsx() {
  const headers = BULK_COLUMNS.map((c) => c.label);
  const sampleRow1 = BULK_COLUMNS.map((c) => c.sample);
  const sampleRow2 = [
    'CNT-100', 'Ananya Roy', 'Contai', 'Back Office', 'active', '2026-05-15', '',
    'gross', 18500, 12, 'Yes', 'Yes', 'Yes', '987654321098', 'HDFC0000123',
    'BCDEF5678G', '100123456789', '3123456789', '1100'
  ];

  const guideRows = [
    ['Column', 'Required', 'Format / Allowed Values', 'Notes'],
    ['Employee Code', 'Yes', 'Unique code (e.g. TML-099)', 'Matching an existing code performs a Bulk Update; a new code inserts a new employee.'],
    ['Full Name', 'Yes', 'Text', 'On-Device AI auto-fixes casing & extra spaces.'],
    ['Branch', 'Yes', 'Tamluk | Contai | Kolkata', 'Typos like "Tamluck" or "Kol" are auto-fixed by On-Device AI.'],
    ['Department', 'Yes', 'Sales | Service | Back Office', 'Typos like "Backoffice" or "Serv" are auto-fixed.'],
    ['Status', 'No', 'active | hold | left', 'If hold or left, DOL (Date of Leaving) is mandatory.'],
    ['DOJ / DOL', 'No', 'YYYY-MM-DD (or DD/MM/YYYY)', 'On-Device AI converts DD/MM/YYYY and Excel serial dates to YYYY-MM-DD.'],
    ['Salary Mode', 'No', 'gross | ctc_reverse', 'Default: gross. "ctc" auto-maps to ctc_reverse.'],
    ['Base Gross / Fixed CTC', 'Yes', 'Number in INR', 'Currency symbols like ₹22,000/- are cleaned automatically.'],
    ['PF / ESI / P.Tax Enabled', 'No', 'Yes / No (or true/false/1/0)', 'Defaults to PF=No, ESI=No, P.Tax=Yes if blank.'],
    ['IFSC Code', 'No', '11-char alphanumeric (4 letters + 0 + 6 chars)', 'On-Device AI auto-fixes 5th char letter O -> digit 0.'],
    ['UAN / ESIC IP', 'No', '12 digits (UAN) / 10 digits (ESIC IP)', 'Encrypted at rest with AES-256-GCM on External SSD.']
  ];

  return writeXlsxBuffer([
    { name: 'Employees_Template', rows: [headers, sampleRow1, sampleRow2] },
    { name: 'Field_Guide', rows: guideRows }
  ]);
}

// ---------- 2. Bulk Export Employees to Native Excel (.xlsx) ----------
function exportEmployeesXlsx(store, { filter = {}, unmaskPii = false } = {}) {
  const rawEmps = (store.employees || []).filter((e) => {
    if (filter.status && filter.status !== 'ALL' && e.status !== filter.status) return false;
    if (filter.branch && filter.branch !== 'ALL' && e.branch !== filter.branch) return false;
    if (filter.dept && filter.dept !== 'ALL' && e.department !== filter.dept) return false;
    return true;
  });

  const headers = BULK_COLUMNS.map((c) => c.label);
  const rows = [headers];

  for (const raw of rawEmps) {
    const e = unmaskPii ? decryptEmployeePII(raw) : maskEmployeePII(raw);
    rows.push(BULK_COLUMNS.map((c) => {
      const val = e[c.key];
      if (typeof val === 'boolean') return val ? 'Yes' : 'No';
      return val ?? '';
    }));
  }

  return {
    ok: true,
    count: rawEmps.length,
    buffer: writeXlsxBuffer([{ name: 'Employees_Export', rows }])
  };
}

// ---------- 3. Parse & Validate Employee Bulk Upload/Import Excel ----------
function mapEmployeeHeaders(headerRow) {
  const mapping = {};
  for (let c = 0; c < headerRow.length; c++) {
    const label = String(headerRow[c] || '').trim();
    if (!label) continue;
    for (const col of BULK_COLUMNS) {
      if (mapping[col.key] === undefined && (col.aliases.test(label) || label.toLowerCase() === col.label.toLowerCase())) {
        mapping[col.key] = c;
      }
    }
  }
  return mapping;
}

function validateEmployeeRow(row, existingByCode, seenCodes) {
  const issues = [];
  const warnings = [];
  const code = String(row.code || '').trim().toUpperCase();
  const name = String(row.name || '').trim();

  if (!code) issues.push('Missing Employee Code');
  if (!name) issues.push('Missing Full Name');
  if (code && seenCodes.has(code)) issues.push(`Duplicate Employee Code '${code}' in upload`);
  if (code) seenCodes.add(code);

  const sal = Number(row.base_gross);
  if (Number.isNaN(sal) || sal < 0) issues.push(`Invalid salary: ${row.base_gross}`);

  const st = String(row.status || 'active').toLowerCase();
  if (!['active', 'hold', 'left'].includes(st)) issues.push(`Invalid status '${row.status}'`);
  if (st !== 'active' && !row.dol) issues.push('DOL is required for Left / Hold staff');
  if (row.doj && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.doj))) issues.push(`Invalid DOJ format '${row.doj}' (use YYYY-MM-DD)`);
  if (row.dol && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.dol))) issues.push(`Invalid DOL format '${row.dol}' (use YYYY-MM-DD)`);
  if (row.doj && row.dol && /^\d{4}-\d{2}-\d{2}$/.test(row.doj) && /^\d{4}-\d{2}-\d{2}$/.test(row.dol) && row.dol < row.doj) {
    issues.push('DOL cannot be earlier than DOJ');
  }

  if (row.ifsc && !isValidIfsc(row.ifsc)) warnings.push(`IFSC '${row.ifsc}' is not valid 11-char format`);
  if (row.pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(String(row.pan))) warnings.push(`PAN '${row.pan}' format looks invalid`);
  if (row.pf_enabled && row.uan && String(row.uan).replace(/\D/g, '').length !== 12) warnings.push('UAN should be 12 digits');
  if (row.esi_enabled && row.esic_ip && String(row.esic_ip).replace(/\D/g, '').length !== 10) warnings.push('ESIC IP should be 10 digits');

  const existing = code ? existingByCode.get(code) : null;
  const action = existing ? 'update' : 'insert';
  const changedFields = [];
  if (existing) {
    const dec = decryptEmployeePII(existing);
    for (const col of BULK_COLUMNS) {
      if (col.key === 'code') continue;
      if (row[col.key] === undefined || row[col.key] === '') continue;
      if (/^X{2,}/.test(String(row[col.key]))) continue; // masked value untouched
      if (String(dec[col.key] ?? '') !== String(row[col.key])) {
        changedFields.push({ field: col.key, before: dec[col.key] ?? '', after: row[col.key] });
      }
    }
  }

  return {
    action,
    existing_id: existing?.id || null,
    changed_fields: changedFields,
    valid: issues.length === 0,
    issues,
    warnings
  };
}

function evaluateBulkRows(rows, store) {
  const existingByCode = new Map((store.employees || []).map((e) => [String(e.code || '').toUpperCase(), e]));
  const seenCodes = new Set();
  const evaluated = rows.map((r) => {
    const check = validateEmployeeRow(r, existingByCode, seenCodes);
    return { ...r, _check: check };
  });

  return {
    total_rows: evaluated.length,
    insert_count: evaluated.filter((r) => r._check.action === 'insert').length,
    update_count: evaluated.filter((r) => r._check.action === 'update').length,
    valid_count: evaluated.filter((r) => r._check.valid).length,
    error_count: evaluated.filter((r) => !r._check.valid).length,
    warning_count: evaluated.reduce((s, r) => s + r._check.warnings.length, 0),
    rows: evaluated
  };
}

async function parseEmployeeBulkExcel({ buffer, filename = 'employees.xlsx', store, autoFixAi = false, aiOptions = {} }) {
  const parsed = parseSpreadsheetBuffer(buffer, filename);
  if (!parsed.ok) return parsed;

  // Prefer sheet named Employees* or first non-guide sheet
  const sheet = parsed.sheets.find((s) => !/guide|instruction/i.test(s.name)) || parsed.sheets[0];
  if (!sheet || sheet.rows.length < 2) {
    return { ok: false, error: 'Excel file must have a header row and at least 1 employee row.' };
  }

  const headerRow = sheet.rows[0];
  const mapping = mapEmployeeHeaders(headerRow);
  if (mapping.code === undefined && mapping.name === undefined) {
    return { ok: false, error: 'Could not detect "Employee Code" or "Full Name" column. Download the Sample Excel template to see expected headers.' };
  }

  const rawRows = [];
  for (let i = 1; i < sheet.rows.length; i++) {
    const cols = sheet.rows[i];
    if (!cols || !cols.some((c) => String(c || '').trim() !== '')) continue;
    const obj = { _row: i + 1 };
    for (const col of BULK_COLUMNS) {
      if (mapping[col.key] !== undefined) {
        obj[col.key] = cols[mapping[col.key]] ?? '';
      }
    }
    rawRows.push(obj);
  }

  let aiReport = null;
  let workingRows = rawRows;
  if (autoFixAi) {
    const allowedBranches = (store.policies?.branches || []).map((b) => b.name);
    aiReport = await fixEmployeeRowsWithLocalAi(rawRows, {
      allowedBranches: allowedBranches.length ? allowedBranches : ['Tamluk', 'Contai', 'Kolkata'],
      useLlm: Boolean(aiOptions.useLlm),
      providerId: aiOptions.providerId || '',
      model: aiOptions.model || ''
    });
    workingRows = aiReport.rows;
  }

  const evaluation = evaluateBulkRows(workingRows, store);
  return {
    ok: true,
    file_format: parsed.format,
    sheet_name: sheet.name,
    mapped_columns: Object.keys(mapping),
    ai_report: aiReport ? {
      on_device_only: true,
      llm_used: aiReport.llm_used,
      engine_note: aiReport.engine_note,
      fixes_count: aiReport.fixes_count,
      fixes: aiReport.fixes
    } : null,
    ...evaluation
  };
}

// ---------- 4. Apply Validated Bulk Import / Update Rows to Store ----------
function applyEmployeeBulkImport(store, rows = []) {
  const existingByCode = new Map((store.employees || []).map((e) => [String(e.code || '').toUpperCase(), e]));
  const allowedBranches = (store.policies?.branches || []).map((b) => b.name);
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const r of rows) {
    const code = String(r.code || '').trim().toUpperCase();
    const name = String(r.name || '').trim();
    if (!code || !name) { skipped += 1; continue; }

    const existing = existingByCode.get(code);
    const cleanFields = {
      code,
      name,
      branch: r.branch ? normalizeBranch(r.branch, allowedBranches.length ? allowedBranches : ['Tamluk', 'Contai', 'Kolkata']) : (existing?.branch || 'Tamluk'),
      department: r.department ? normalizeDepartment(r.department) : (existing?.department || 'Sales'),
      status: r.status ? normalizeStatus(r.status) : (existing?.status || 'active'),
      doj: r.doj ? normalizeDate(r.doj) : (existing?.doj || new Date().toISOString().slice(0, 10)),
      dol: r.dol !== undefined ? normalizeDate(r.dol) : (existing?.dol || ''),
      salary_mode: r.salary_mode ? normalizeSalaryMode(r.salary_mode) : (existing?.salary_mode || store.policies?.default_salary_mode || 'gross'),
      base_gross: r.base_gross !== undefined && r.base_gross !== '' ? normalizeNumber(r.base_gross) : (existing?.base_gross || 0),
      balance_cl: r.balance_cl !== undefined && r.balance_cl !== '' ? Number(r.balance_cl) || 0 : (existing?.balance_cl ?? 12),
      pf_enabled: r.pf_enabled !== undefined && r.pf_enabled !== '' ? normalizeBoolean(r.pf_enabled) : (existing?.pf_enabled ?? false),
      esi_enabled: r.esi_enabled !== undefined && r.esi_enabled !== '' ? normalizeBoolean(r.esi_enabled) : (existing?.esi_enabled ?? false),
      ptax_enabled: r.ptax_enabled !== undefined && r.ptax_enabled !== '' ? normalizeBoolean(r.ptax_enabled) : (existing?.ptax_enabled ?? true)
    };

    if (r.ifsc !== undefined && r.ifsc !== '') cleanFields.ifsc = normalizeIfsc(r.ifsc);
    if (r.bank_account !== undefined && r.bank_account !== '' && !/^X{2,}/.test(String(r.bank_account))) cleanFields.bank_account = normalizeDigits(r.bank_account);
    if (r.pan !== undefined && r.pan !== '' && !/^X{2,}/.test(String(r.pan))) cleanFields.pan = String(r.pan).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (r.uan !== undefined && r.uan !== '' && !/^X{2,}/.test(String(r.uan))) cleanFields.uan = normalizeDigits(r.uan);
    if (r.esic_ip !== undefined && r.esic_ip !== '' && !/^X{2,}/.test(String(r.esic_ip))) cleanFields.esic_ip = normalizeDigits(r.esic_ip);
    if (r.biometric_pin !== undefined && r.biometric_pin !== '') cleanFields.biometric_pin = String(r.biometric_pin).trim();

    if (cleanFields.status !== 'active' && !cleanFields.dol) {
      skipped += 1;
      continue;
    }

    if (existing) {
      Object.assign(existing, cleanFields);
      updated += 1;
    } else {
      const nextNum = (store.employees || []).length + 1;
      const newEmp = {
        id: `emp-${String(nextNum).padStart(3, '0')}-${Date.now().toString(36).slice(-3)}`,
        bank_account: '',
        ifsc: '',
        pan: '',
        uan: '',
        esic_ip: '',
        inc_25_26: 0,
        inc_26_27: 0,
        ...cleanFields
      };
      store.employees.push(newEmp);
      existingByCode.set(code, newEmp);
      inserted += 1;
    }
  }

  return { ok: true, inserted, updated, skipped };
}

// ---------- 5. In-App Multi-Select Bulk Edit ----------
function applyInAppBulkEdit(store, { employeeIds = [], patch = {} }) {
  const idSet = new Set(employeeIds || []);
  if (idSet.size === 0) return { ok: false, error: 'Select at least one employee to bulk edit.' };

  let modified = 0;
  for (const e of (store.employees || [])) {
    if (!idSet.has(e.id)) continue;
    if (patch.branch && patch.branch !== 'KEEP') e.branch = patch.branch;
    if (patch.department && patch.department !== 'KEEP') e.department = patch.department;
    if (patch.salary_mode && patch.salary_mode !== 'KEEP') e.salary_mode = patch.salary_mode;
    if (patch.status && patch.status !== 'KEEP') {
      if (patch.status !== 'active' && !patch.dol && !e.dol) {
        return { ok: false, error: `Cannot bulk-mark ${e.name} (${e.code}) as ${patch.status} without a Leaving Date (DOL).` };
      }
      e.status = patch.status;
      if (patch.dol) e.dol = normalizeDate(patch.dol);
    }
    if (patch.pf_enabled === 'true' || patch.pf_enabled === 'false') e.pf_enabled = patch.pf_enabled === 'true';
    if (patch.esi_enabled === 'true' || patch.esi_enabled === 'false') e.esi_enabled = patch.esi_enabled === 'true';
    if (patch.ptax_enabled === 'true' || patch.ptax_enabled === 'false') e.ptax_enabled = patch.ptax_enabled === 'true';
    if (patch.balance_cl !== undefined && patch.balance_cl !== '') e.balance_cl = Math.max(0, Number(patch.balance_cl) || 0);
    if (patch.salary_adjust_type === 'pct' && Number(patch.salary_adjust_val)) {
      e.base_gross = Math.max(0, Math.round(Number(e.base_gross || 0) * (1 + Number(patch.salary_adjust_val) / 100)));
    } else if (patch.salary_adjust_type === 'flat' && Number(patch.salary_adjust_val)) {
      e.base_gross = Math.max(0, Math.round(Number(e.base_gross || 0) + Number(patch.salary_adjust_val)));
    }
    modified += 1;
  }

  return { ok: true, modified_count: modified };
}

module.exports = {
  BULK_COLUMNS,
  generateEmployeeSampleXlsx,
  exportEmployeesXlsx,
  parseEmployeeBulkExcel,
  evaluateBulkRows,
  applyEmployeeBulkImport,
  applyInAppBulkEdit
};
