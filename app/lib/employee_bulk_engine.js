'use strict';

// Employee Bulk Operations Engine:
// - Native Sample Excel (.xlsx) Template Generator (all 27 columns + Field_Guide sheet)
// - Native All-Columns Bulk Export (.xlsx) for Existing Employees with immutable System Employee ID
// - Bulk Upload / Import / Existing-Employee Update Excel Parser with auto-header mapping,
//   ID-first matching (allowing safe Employee Code renames & swaps), validation & diff preview
// - On-Device AI Data Fix integration + Atomic Apply (Update Existing + Optional Insert New)
// - In-App Multi-Select Bulk Edit Engine

const { parseSpreadsheetBuffer, writeXlsxBuffer } = require('./xlsx_engine');
const { decryptEmployeePII, maskEmployeePII } = require('./security');
const { isValidIfsc } = require('./exporters');
const {
  normalizeDate, normalizeNumber, normalizeBoolean,
  normalizeBranch, normalizeDepartment, normalizeStatus, normalizeSalaryMode,
  normalizeIfsc, normalizeDigits, fixEmployeeRowsWithLocalAi
} = require('./local_ai_fixer');

const MASKED_PII_RE = /^X{2,}/i;

const BULK_COLUMNS = [
  { key: 'id', label: 'System Employee ID (Do Not Edit)', required: false, sample: '', aliases: /^(system.?employee.?id.*|system.?id|internal.?id|record.?id|emp.?record.?id|id)$/i },
  { key: 'code', label: 'Employee Code', required: true, sample: 'TML-099', aliases: /^(emp.?code|employee.?code|code|emp.?id|staff.?code|staff.?id)$/i },
  { key: 'name', label: 'Full Name', required: true, sample: 'Subrata Das', aliases: /^(full.?name|emp.?name|employee.?name|staff.?name|name)$/i },
  { key: 'branch', label: 'Branch', required: true, sample: 'Tamluk', aliases: /^(branch|location|office|site)$/i },
  { key: 'department', label: 'Department', required: true, sample: 'Sales', aliases: /^(department|dept|team|division)$/i },
  { key: 'status', label: 'Status', required: false, sample: 'active', aliases: /^(status|emp.?status|employment.?status|state)$/i },
  { key: 'doj', label: 'DOJ (YYYY-MM-DD)', required: false, sample: '2026-04-01', aliases: /^(doj|date.?of.?joining|joining.?date|join.?date|hire.?date)$/i },
  { key: 'dol', label: 'DOL (YYYY-MM-DD)', required: false, sample: '', aliases: /^(dol|date.?of.?leaving|leaving.?date|exit.?date|resign.?date)$/i },
  { key: 'salary_mode', label: 'Salary Mode', required: false, sample: 'ctc_reverse', aliases: /^(salary.?mode|mode|pay.?mode|calc.?mode)$/i },
  { key: 'base_gross', label: 'Base Gross / Fixed CTC (INR)', required: true, sample: 22000, aliases: /^(base.?gross|fixed.?ctc|ctc|gross|monthly.?salary|salary|base.?salary|base)$/i },
  { key: 'basic_fixed', label: 'Fixed Basic Override (INR)', required: false, sample: 0, aliases: /^(basic.?fixed|fixed.?basic|basic.?override|basic.?pay|basic)$/i },
  { key: 'esi_wages_fixed', label: 'Fixed ESI Wages (INR)', required: false, sample: 0, aliases: /^(esi.?wages.?fixed|fixed.?esi.?wages|esi.?wages|esic.?wages)$/i },
  { key: 'balance_cl', label: 'Balance CL', required: false, sample: 12, aliases: /^(balance.?cl|cl.?bal|cl.?balance|casual.?leave|cl)$/i },
  { key: 'payment_mode', label: 'Payment Mode', required: false, sample: 'bank', aliases: /^(payment.?mode|pay.?method|payout.?mode|bank.?or.?cash)$/i },
  { key: 'pf_enabled', label: 'PF Enabled (Yes/No)', required: false, sample: 'Yes', aliases: /^(pf.?enabled|pf|epf|pf.?applicable)$/i },
  { key: 'esi_enabled', label: 'ESI Enabled (Yes/No)', required: false, sample: 'No', aliases: /^(esi.?enabled|esi|esic|esi.?applicable)$/i },
  { key: 'ptax_enabled', label: 'P.Tax Enabled (Yes/No)', required: false, sample: 'Yes', aliases: /^(ptax.?enabled|ptax|p.?tax|prof.?tax)$/i },
  { key: 'bank_account', label: 'Bank Account No', required: false, sample: '123456789012', aliases: /^(bank.?account|bank.?acc|account.?no|acc.?no|a\/c.?no|account)$/i },
  { key: 'ifsc', label: 'IFSC Code', required: false, sample: 'SBIN0001234', aliases: /^(ifsc|ifsc.?code|bank.?ifsc)$/i },
  { key: 'pan', label: 'PAN', required: false, sample: 'ABCDE1234F', aliases: /^(pan|pan.?no|pan.?number)$/i },
  { key: 'aadhaar', label: 'Aadhaar (12 digits)', required: false, sample: '', aliases: /^(aadhaar|aadhar|aadhaar.?no|aadhar.?no|uid|uidai)$/i },
  { key: 'uan', label: 'UAN (12 digits)', required: false, sample: '100987654321', aliases: /^(uan|uan.?no|epf.?uan)$/i },
  { key: 'esic_ip', label: 'ESIC IP (10 digits)', required: false, sample: '', aliases: /^(esic.?ip|esic.?no|esi.?no|ip.?number)$/i },
  { key: 'biometric_pin', label: 'Biometric PIN', required: false, sample: '1099', aliases: /^(biometric.?pin|bio.?pin|enroll.?id|machine.?id|device.?pin)$/i },
  { key: 'inc_25_26', label: 'Increment FY 25-26 (INR)', required: false, sample: 0, aliases: /^(inc.?25.?26|increment.?25.?26|fy.?25.?26.?inc)$/i },
  { key: 'inc_26_27', label: 'Increment FY 26-27 (INR)', required: false, sample: 0, aliases: /^(inc.?26.?27|increment.?26.?27|fy.?26.?27.?inc)$/i },
  { key: 'notes', label: 'Notes / Remarks', required: false, sample: '', aliases: /^(notes|remarks|note|comment|comments)$/i }
];

const FIELD_GUIDE_ROWS = [
  ['Column', 'Required', 'Format / Allowed Values', 'Notes'],
  ['System Employee ID (Do Not Edit)', 'Auto', 'Internal ID (e.g. emp-001)', 'Keep untouched for existing employees! This lets you safely change Employee Code, Name, Salary, Bank, and every other column without creating duplicates. Leave blank only for brand-new staff.'],
  ['Employee Code', 'Yes', 'Unique code (e.g. TML-099)', 'Can be freely renamed for existing employees when System Employee ID is kept intact. Must be unique across all employees.'],
  ['Full Name', 'Yes', 'Text', 'On-Device AI auto-fixes casing & extra spaces.'],
  ['Branch', 'Yes', 'Tamluk | Contai | Kolkata (or configured branches)', 'Typos like "Tamluck" or "Kol" are auto-fixed by On-Device AI.'],
  ['Department', 'Yes', 'Sales | Service | Back Office (or configured depts)', 'Typos like "Backoffice" or "Serv" are auto-fixed.'],
  ['Status', 'No', 'active | hold | left', 'If hold or left, DOL (Date of Leaving) is mandatory.'],
  ['DOJ / DOL', 'No', 'YYYY-MM-DD (or DD/MM/YYYY)', 'On-Device AI converts DD/MM/YYYY and Excel serial dates to YYYY-MM-DD.'],
  ['Salary Mode', 'No', 'gross | ctc_reverse', 'Default: gross. "ctc" auto-maps to ctc_reverse.'],
  ['Base Gross / Fixed CTC (INR)', 'Yes', 'Number in INR', 'Currency symbols like ₹22,000/- are cleaned automatically.'],
  ['Fixed Basic Override / Fixed ESI Wages', 'No', 'Number in INR (0 = auto)', 'Optional statutory override; leave 0 for standard calculation.'],
  ['Balance CL', 'No', 'Number (e.g. 12)', 'Casual Leave balance.'],
  ['Payment Mode', 'No', 'bank | cash | cheque', 'Default: bank.'],
  ['PF / ESI / P.Tax Enabled', 'No', 'Yes / No (or true/false/1/0)', 'Defaults to existing value (or PF=No, ESI=No, P.Tax=Yes for new staff).'],
  ['Bank Account / PAN / Aadhaar / UAN / ESIC IP', 'No', 'Digits / Alphanumeric', 'Encrypted at rest with AES-256-GCM. Masked values starting with XXXX are preserved untouched if not edited.'],
  ['IFSC Code', 'No', '11-char alphanumeric (4 letters + 0 + 6 chars)', 'On-Device AI auto-fixes 5th char letter O -> digit 0.'],
  ['Biometric PIN', 'No', 'Device enrollment ID', 'Matches biometric attendance device logs.'],
  ['Increment FY 25-26 / FY 26-27', 'No', 'Number in INR', 'Annual increment tracking amounts.'],
  ['Notes / Remarks', 'No', 'Free text', 'Internal HR notes for the employee profile.']
];

function normalizePaymentMode(raw, fallback = 'bank') {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (/cash/.test(s)) return 'cash';
  if (/cheq|chq/.test(s)) return 'cheque';
  if (/bank|neft|imps|rtgs|upi/.test(s)) return 'bank';
  return fallback;
}

function normalizeComparable(key, val) {
  if (val === null || val === undefined) return '';
  if (key === 'pf_enabled' || key === 'esi_enabled' || key === 'ptax_enabled') {
    return normalizeBoolean(val) ? 'Yes' : 'No';
  }
  if (key === 'base_gross' || key === 'basic_fixed' || key === 'esi_wages_fixed' || key === 'inc_25_26' || key === 'inc_26_27') {
    if (String(val).trim() === '') return '';
    return String(normalizeNumber(val));
  }
  if (key === 'balance_cl') {
    if (String(val).trim() === '') return '';
    return String(Number(val) || 0);
  }
  if (key === 'code') return String(val).trim().toUpperCase();
  if (key === 'status') return normalizeStatus(val);
  if (key === 'salary_mode') return normalizeSalaryMode(val);
  if (key === 'payment_mode') return normalizePaymentMode(val);
  if (key === 'doj' || key === 'dol') return normalizeDate(val);
  if (key === 'ifsc') return normalizeIfsc(val);
  return String(val).trim();
}

// ---------- 1. Sample Excel Template (.xlsx) ----------
function generateEmployeeSampleXlsx() {
  const headers = BULK_COLUMNS.map((c) => c.label);
  const sampleRow1 = BULK_COLUMNS.map((c) => c.sample);
  const sampleRow2 = [
    '', 'CNT-100', 'Ananya Roy', 'Contai', 'Back Office', 'active', '2026-05-15', '',
    'gross', 18500, 0, 0, 12, 'bank', 'Yes', 'Yes', 'Yes', '987654321098', 'HDFC0000123',
    'BCDEF5678G', '', '100123456789', '3123456789', '1100', 0, 0, ''
  ];

  return writeXlsxBuffer([
    { name: 'Employees_Template', rows: [headers, sampleRow1, sampleRow2] },
    { name: 'Field_Guide', rows: FIELD_GUIDE_ROWS }
  ]);
}

// ---------- 2. Bulk Export ALL Columns for Existing Employees (.xlsx) ----------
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
      if (c.key === 'payment_mode' && !val) return 'bank';
      if ((c.key === 'basic_fixed' || c.key === 'esi_wages_fixed' || c.key === 'inc_25_26' || c.key === 'inc_26_27') && (val === undefined || val === null)) return 0;
      return val ?? '';
    }));
  }

  return {
    ok: true,
    count: rawEmps.length,
    columns_count: BULK_COLUMNS.length,
    buffer: writeXlsxBuffer([
      { name: 'Employees_All_Data', rows },
      { name: 'Field_Guide', rows: FIELD_GUIDE_ROWS }
    ])
  };
}

// ---------- 3. Parse & Validate Employee Bulk Upload/Import Excel ----------
function mapEmployeeHeaders(headerRow) {
  const mapping = {};
  for (let c = 0; c < headerRow.length; c++) {
    const label = String(headerRow[c] || '').trim();
    if (!label) continue;
    for (const col of BULK_COLUMNS) {
      if (mapping[col.key] === undefined && (label.toLowerCase() === col.label.toLowerCase() || col.aliases.test(label))) {
        mapping[col.key] = c;
      }
    }
  }
  return mapping;
}

function resolveExistingEmployee(row, existingById, existingByCode) {
  const rawId = String(row.id || '').trim();
  const code = String(row.code || '').trim().toUpperCase();
  if (rawId) {
    return { existing: existingById.get(rawId) || null, matchedBy: 'id', missingId: !existingById.has(rawId) ? rawId : '' };
  }
  if (code) {
    return { existing: existingByCode.get(code) || null, matchedBy: 'code', missingId: '' };
  }
  return { existing: null, matchedBy: 'none', missingId: '' };
}

function validateEmployeeRow(row, existingById, existingByCode, seenCodes, seenIds, { updateExistingOnly = false } = {}) {
  const issues = [];
  const warnings = [];
  const rawId = String(row.id || '').trim();
  const code = String(row.code || '').trim().toUpperCase();
  const name = String(row.name || '').trim();

  if (rawId) {
    if (seenIds.has(rawId)) issues.push(`Duplicate System Employee ID '${rawId}' in upload`);
    seenIds.add(rawId);
  }
  if (!code) issues.push('Missing Employee Code');
  if (!name) issues.push('Missing Full Name');
  if (code && seenCodes.has(code)) issues.push(`Duplicate Employee Code '${code}' in upload`);
  if (code) seenCodes.add(code);

  const sal = row.base_gross === undefined || row.base_gross === '' ? 0 : normalizeNumber(row.base_gross);
  if (Number.isNaN(sal) || sal < 0) issues.push(`Invalid salary: ${row.base_gross}`);

  const st = String(row.status || 'active').trim().toLowerCase();
  if (!['active', 'hold', 'left'].includes(st)) issues.push(`Invalid status '${row.status}'`);
  if (st !== 'active' && !row.dol) issues.push('DOL is required for Left / Hold staff');
  const normDoj = row.doj ? normalizeDate(row.doj) : '';
  const normDol = row.dol ? normalizeDate(row.dol) : '';
  if (row.doj && !/^\d{4}-\d{2}-\d{2}$/.test(normDoj)) issues.push(`Invalid DOJ format '${row.doj}' (use YYYY-MM-DD)`);
  if (row.dol && !/^\d{4}-\d{2}-\d{2}$/.test(normDol)) issues.push(`Invalid DOL format '${row.dol}' (use YYYY-MM-DD)`);
  if (normDoj && normDol && /^\d{4}-\d{2}-\d{2}$/.test(normDoj) && /^\d{4}-\d{2}-\d{2}$/.test(normDol) && normDol < normDoj) {
    issues.push('DOL cannot be earlier than DOJ');
  }

  if (row.ifsc && !isValidIfsc(row.ifsc)) warnings.push(`IFSC '${row.ifsc}' is not valid 11-char format`);
  if (row.pan && !MASKED_PII_RE.test(String(row.pan)) && !/^[A-Z]{5}\d{4}[A-Z]$/.test(String(row.pan).trim().toUpperCase())) {
    warnings.push(`PAN '${row.pan}' format looks invalid`);
  }
  if (row.aadhaar && !MASKED_PII_RE.test(String(row.aadhaar)) && normalizeDigits(row.aadhaar).length !== 12) {
    warnings.push('Aadhaar should be 12 digits');
  }
  if (normalizeBoolean(row.pf_enabled) && row.uan && !MASKED_PII_RE.test(String(row.uan)) && normalizeDigits(row.uan).length !== 12) {
    warnings.push('UAN should be 12 digits');
  }
  if (normalizeBoolean(row.esi_enabled) && row.esic_ip && !MASKED_PII_RE.test(String(row.esic_ip)) && normalizeDigits(row.esic_ip).length !== 10) {
    warnings.push('ESIC IP should be 10 digits');
  }

  const { existing, matchedBy, missingId } = resolveExistingEmployee(row, existingById, existingByCode);
  if (missingId) {
    issues.push(`System Employee ID '${missingId}' was not found in existing employees`);
  }
  const action = existing ? 'update' : 'insert';
  if (!existing && updateExistingOnly && !missingId) {
    issues.push(`No existing employee matched '${code || name}' (Update Existing Only is ON)`);
  }

  let codeRenamed = null;
  const changedFields = [];
  if (existing) {
    const dec = decryptEmployeePII(existing);
    const oldCode = String(dec.code || '').trim().toUpperCase();
    if (code && oldCode && oldCode !== code) {
      codeRenamed = { from: oldCode, to: code };
      changedFields.push({ field: 'code', before: oldCode, after: code });
    }
    for (const col of BULK_COLUMNS) {
      if (col.key === 'id' || col.key === 'code') continue;
      if (row[col.key] === undefined) continue;
      const incoming = row[col.key];
      if (incoming === '' && ['bank_account', 'pan', 'aadhaar', 'uan', 'esic_ip', 'doj'].includes(col.key)) continue;
      if (MASKED_PII_RE.test(String(incoming).trim())) continue; // masked placeholder untouched
      const beforeNorm = normalizeComparable(col.key, dec[col.key]);
      const afterNorm = normalizeComparable(col.key, incoming);
      if (beforeNorm !== afterNorm) {
        changedFields.push({ field: col.key, before: beforeNorm, after: afterNorm });
      }
    }
  }

  return {
    action,
    matched_by: existing ? matchedBy : 'none',
    existing_id: existing?.id || null,
    code_renamed: codeRenamed,
    changed_fields: changedFields,
    valid: issues.length === 0,
    issues,
    warnings
  };
}

function evaluateBulkRows(rows, store, { updateExistingOnly = false } = {}) {
  const employees = store.employees || [];
  const existingById = new Map(employees.map((e) => [String(e.id || '').trim(), e]));
  const existingByCode = new Map(employees.map((e) => [String(e.code || '').trim().toUpperCase(), e]));
  const seenCodes = new Set();
  const seenIds = new Set();

  const evaluated = (rows || []).map((r) => {
    const check = validateEmployeeRow(r, existingById, existingByCode, seenCodes, seenIds, { updateExistingOnly });
    return { ...r, _check: check };
  });

  // Store-wide post-update uniqueness check for Employee Codes (allows safe A<->B swaps!)
  const finalCodeOwners = new Map();
  for (const e of employees) {
    finalCodeOwners.set(e.id, String(e.code || '').trim().toUpperCase());
  }
  for (const r of evaluated) {
    const newCode = String(r.code || '').trim().toUpperCase();
    if (!newCode) continue;
    if (r._check.existing_id) {
      finalCodeOwners.set(r._check.existing_id, newCode);
    } else if (!updateExistingOnly && r._check.action === 'insert') {
      finalCodeOwners.set(`__new_${r._row}`, newCode);
    }
  }
  const codeToOwners = new Map();
  for (const [ownerId, finalCode] of finalCodeOwners.entries()) {
    if (!finalCode) continue;
    if (!codeToOwners.has(finalCode)) codeToOwners.set(finalCode, []);
    codeToOwners.get(finalCode).push(ownerId);
  }
  for (const r of evaluated) {
    const newCode = String(r.code || '').trim().toUpperCase();
    if (!newCode) continue;
    const owners = codeToOwners.get(newCode) || [];
    if (owners.length > 1) {
      const otherOwnerId = owners.find((oid) => oid !== (r._check.existing_id || `__new_${r._row}`));
      const otherEmp = existingById.get(otherOwnerId);
      const conflictMsg = otherEmp
        ? `Employee Code '${newCode}' conflicts with existing employee ${otherEmp.name} (${otherEmp.id})`
        : `Employee Code '${newCode}' would duplicate another employee`;
      if (!r._check.issues.includes(conflictMsg)) {
        r._check.issues.push(conflictMsg);
        r._check.valid = false;
      }
    }
  }

  return {
    total_rows: evaluated.length,
    insert_count: evaluated.filter((r) => r._check.action === 'insert').length,
    update_count: evaluated.filter((r) => r._check.action === 'update').length,
    code_rename_count: evaluated.filter((r) => Boolean(r._check.code_renamed)).length,
    changed_rows_count: evaluated.filter((r) => r._check.action === 'insert' || (r._check.changed_fields || []).length > 0).length,
    valid_count: evaluated.filter((r) => r._check.valid).length,
    error_count: evaluated.filter((r) => !r._check.valid).length,
    warning_count: evaluated.reduce((s, r) => s + r._check.warnings.length, 0),
    update_existing_only: Boolean(updateExistingOnly),
    rows: evaluated
  };
}

async function parseEmployeeBulkExcel({ buffer, filename = 'employees.xlsx', store, autoFixAi = false, aiOptions = {}, updateExistingOnly = false }) {
  const parsed = parseSpreadsheetBuffer(buffer, filename);
  if (!parsed.ok) return parsed;

  // Prefer data sheet (skip Field_Guide / instructions)
  const sheet = parsed.sheets.find((s) => !/guide|instruction/i.test(s.name)) || parsed.sheets[0];
  if (!sheet || sheet.rows.length < 2) {
    return { ok: false, error: 'Excel file must have a header row and at least 1 employee row.' };
  }

  const headerRow = sheet.rows[0];
  const mapping = mapEmployeeHeaders(headerRow);
  if (mapping.id === undefined && mapping.code === undefined && mapping.name === undefined) {
    return { ok: false, error: 'Could not detect "System Employee ID", "Employee Code", or "Full Name" column. Export All Columns first to get the exact template.' };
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

  const evaluation = evaluateBulkRows(workingRows, store, { updateExistingOnly });
  return {
    ok: true,
    file_format: parsed.format,
    sheet_name: sheet.name,
    mapped_columns: Object.keys(mapping),
    has_system_id_column: mapping.id !== undefined,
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
function applyEmployeeBulkImport(store, rows = [], { updateExistingOnly = false } = {}) {
  const evaluation = evaluateBulkRows(rows, store, { updateExistingOnly });
  if (evaluation.error_count > 0) {
    const firstErr = evaluation.rows.find((r) => !r._check.valid);
    return {
      ok: false,
      error: `Cannot apply bulk update: ${evaluation.error_count} row(s) have validation errors. Example (Row ${firstErr?._row || '?'}): ${(firstErr?._check?.issues || []).join('; ')}`,
      error_count: evaluation.error_count
    };
  }

  const existingById = new Map((store.employees || []).map((e) => [String(e.id || '').trim(), e]));
  const existingByCode = new Map((store.employees || []).map((e) => [String(e.code || '').trim().toUpperCase(), e]));
  const allowedBranches = (store.policies?.branches || []).map((b) => b.name);
  const branchList = allowedBranches.length ? allowedBranches : ['Tamluk', 'Contai', 'Kolkata'];

  let inserted = 0;
  let updated = 0;
  let renamedCodes = 0;
  let skipped = 0;
  const updatedEmployees = new Map();

  for (const r of evaluation.rows) {
    const code = String(r.code || '').trim().toUpperCase();
    const name = String(r.name || '').trim();
    if (!code || !name) { skipped += 1; continue; }

    const existing = r._check.existing_id
      ? existingById.get(r._check.existing_id)
      : existingByCode.get(code);

    if (!existing && updateExistingOnly) {
      skipped += 1;
      continue;
    }

    const prevCode = existing ? String(existing.code || '').trim().toUpperCase() : '';
    const cleanFields = {
      code,
      name,
      branch: r.branch ? normalizeBranch(r.branch, branchList) : (existing?.branch || branchList[0] || 'Tamluk'),
      department: r.department ? normalizeDepartment(r.department) : (existing?.department || 'Sales'),
      status: r.status ? normalizeStatus(r.status) : (existing?.status || 'active'),
      doj: r.doj ? normalizeDate(r.doj) : (existing?.doj || new Date().toISOString().slice(0, 10)),
      dol: r.dol !== undefined ? normalizeDate(r.dol) : (existing?.dol || ''),
      salary_mode: r.salary_mode ? normalizeSalaryMode(r.salary_mode) : (existing?.salary_mode || store.policies?.default_salary_mode || 'gross'),
      base_gross: r.base_gross !== undefined && r.base_gross !== '' ? normalizeNumber(r.base_gross) : (existing?.base_gross || 0),
      basic_fixed: r.basic_fixed !== undefined && r.basic_fixed !== '' ? normalizeNumber(r.basic_fixed) : (existing?.basic_fixed ?? 0),
      esi_wages_fixed: r.esi_wages_fixed !== undefined && r.esi_wages_fixed !== '' ? normalizeNumber(r.esi_wages_fixed) : (existing?.esi_wages_fixed ?? 0),
      balance_cl: r.balance_cl !== undefined && r.balance_cl !== '' ? Math.max(0, Number(r.balance_cl) || 0) : (existing?.balance_cl ?? 12),
      payment_mode: r.payment_mode !== undefined && r.payment_mode !== '' ? normalizePaymentMode(r.payment_mode, existing?.payment_mode || 'bank') : (existing?.payment_mode || 'bank'),
      pf_enabled: r.pf_enabled !== undefined && r.pf_enabled !== '' ? normalizeBoolean(r.pf_enabled) : (existing?.pf_enabled ?? false),
      esi_enabled: r.esi_enabled !== undefined && r.esi_enabled !== '' ? normalizeBoolean(r.esi_enabled) : (existing?.esi_enabled ?? false),
      ptax_enabled: r.ptax_enabled !== undefined && r.ptax_enabled !== '' ? normalizeBoolean(r.ptax_enabled) : (existing?.ptax_enabled ?? true),
      inc_25_26: r.inc_25_26 !== undefined && r.inc_25_26 !== '' ? normalizeNumber(r.inc_25_26) : (existing?.inc_25_26 ?? 0),
      inc_26_27: r.inc_26_27 !== undefined && r.inc_26_27 !== '' ? normalizeNumber(r.inc_26_27) : (existing?.inc_26_27 ?? 0)
    };

    if (r.ifsc !== undefined) cleanFields.ifsc = r.ifsc === '' ? '' : normalizeIfsc(r.ifsc);
    if (r.bank_account !== undefined && r.bank_account !== '' && !MASKED_PII_RE.test(String(r.bank_account).trim())) {
      cleanFields.bank_account = normalizeDigits(r.bank_account);
    }
    if (r.pan !== undefined && r.pan !== '' && !MASKED_PII_RE.test(String(r.pan).trim())) {
      cleanFields.pan = String(r.pan).toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
    if (r.aadhaar !== undefined && r.aadhaar !== '' && !MASKED_PII_RE.test(String(r.aadhaar).trim())) {
      cleanFields.aadhaar = normalizeDigits(r.aadhaar);
    }
    if (r.uan !== undefined && r.uan !== '' && !MASKED_PII_RE.test(String(r.uan).trim())) {
      cleanFields.uan = normalizeDigits(r.uan);
    }
    if (r.esic_ip !== undefined && r.esic_ip !== '' && !MASKED_PII_RE.test(String(r.esic_ip).trim())) {
      cleanFields.esic_ip = normalizeDigits(r.esic_ip);
    }
    if (r.biometric_pin !== undefined) cleanFields.biometric_pin = String(r.biometric_pin).trim();
    if (r.notes !== undefined) cleanFields.notes = String(r.notes).trim();

    if (cleanFields.status !== 'active' && !cleanFields.dol) {
      skipped += 1;
      continue;
    }

    if (existing) {
      Object.assign(existing, cleanFields);
      updated += 1;
      if (prevCode && prevCode !== code) {
        renamedCodes += 1;
        // Cascade code rename to FnF settlements (only relational collection storing employee_code)
        for (const fnf of (store.fnf_settlements || [])) {
          if (fnf.employee_id === existing.id) fnf.employee_code = code;
        }
      }
      updatedEmployees.set(existing.id, existing);
    } else {
      const nextNum = (store.employees || []).length + 1;
      const newEmp = {
        id: `emp-${String(nextNum).padStart(3, '0')}-${Date.now().toString(36).slice(-3)}`,
        bank_account: '',
        ifsc: '',
        pan: '',
        aadhaar: '',
        uan: '',
        esic_ip: '',
        biometric_pin: '',
        notes: '',
        ...cleanFields
      };
      store.employees.push(newEmp);
      existingById.set(newEmp.id, newEmp);
      existingByCode.set(code, newEmp);
      inserted += 1;
    }
  }

  // Safely sync non-locked payroll months (draft/reviewed/approved) with updated employee metadata
  // and remove employees marked as Left from open payroll runs
  const syncedMonths = [];
  if (updatedEmployees.size > 0 && store.payroll_months) {
    for (const [ym, mobj] of Object.entries(store.payroll_months)) {
      if (!mobj || mobj.status === 'locked' || mobj.status === 'paid') continue;
      let monthTouched = false;
      const kept = [];
      for (const rec of (mobj.records || [])) {
        const emp = updatedEmployees.get(rec.employee_id);
        if (!emp) { kept.push(rec); continue; }
        if (String(emp.status || '').toLowerCase() === 'left') {
          monthTouched = true;
          continue;
        }
        rec.branch = emp.branch;
        rec.department = emp.department;
        rec.base_gross = emp.base_gross;
        rec.salary_mode = emp.salary_mode;
        monthTouched = true;
        kept.push(rec);
      }
      if (monthTouched) {
        mobj.records = kept;
        syncedMonths.push(ym);
      }
    }
  }

  return {
    ok: true,
    inserted,
    updated,
    renamed_codes: renamedCodes,
    skipped,
    synced_months: syncedMonths
  };
}

// ---------- 5. In-App Multi-Select Bulk Edit ----------
function parseOptionalBool(v) {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return null;
}

function applyInAppBulkEdit(store, { employeeIds = [], patch = {} }) {
  const idSet = new Set(employeeIds || []);
  if (idSet.size === 0) return { ok: false, error: 'Select at least one employee to bulk edit.' };

  let modified = 0;
  for (const e of (store.employees || [])) {
    if (!idSet.has(e.id)) continue;
    if (patch.branch && patch.branch !== 'KEEP') e.branch = patch.branch;
    if (patch.department && patch.department !== 'KEEP') e.department = patch.department;
    if (patch.salary_mode && patch.salary_mode !== 'KEEP') {
      e.salary_mode = normalizeSalaryMode(patch.salary_mode);
    }
    if (patch.payment_mode && patch.payment_mode !== 'KEEP') {
      e.payment_mode = normalizePaymentMode(patch.payment_mode, e.payment_mode || 'bank');
    }
    if (patch.status && patch.status !== 'KEEP') {
      if (patch.status !== 'active' && !patch.dol && !e.dol) {
        return { ok: false, error: `Cannot bulk-mark ${e.name} (${e.code}) as ${patch.status} without a Leaving Date (DOL).` };
      }
      e.status = patch.status;
      if (patch.dol) e.dol = normalizeDate(patch.dol);
    }
    const pfVal = parseOptionalBool(patch.pf_enabled);
    if (pfVal !== null) e.pf_enabled = pfVal;
    const esiVal = parseOptionalBool(patch.esi_enabled);
    if (esiVal !== null) e.esi_enabled = esiVal;
    const ptaxVal = parseOptionalBool(patch.ptax_enabled);
    if (ptaxVal !== null) e.ptax_enabled = ptaxVal;
    if (patch.balance_cl !== undefined && patch.balance_cl !== '') e.balance_cl = Math.max(0, Number(patch.balance_cl) || 0);
    if (patch.salary_adjust_type === 'pct' && Number(patch.salary_adjust_val)) {
      e.base_gross = Math.max(0, Math.round(Number(e.base_gross || 0) * (1 + Number(patch.salary_adjust_val) / 100)));
    } else if (patch.salary_adjust_type === 'flat' && Number(patch.salary_adjust_val)) {
      e.base_gross = Math.max(0, Math.round(Number(e.base_gross || 0) + Number(patch.salary_adjust_val)));
    }
    modified += 1;
  }

  // Remove any newly-Left employees from open (non-locked) payroll months
  const leftIds = new Set(
    (store.employees || [])
      .filter((e) => idSet.has(e.id) && String(e.status || '').toLowerCase() === 'left')
      .map((e) => e.id)
  );
  if (leftIds.size > 0 && store.payroll_months) {
    for (const mobj of Object.values(store.payroll_months)) {
      if (!mobj || mobj.status === 'locked' || mobj.status === 'paid') continue;
      if (Array.isArray(mobj.records)) {
        mobj.records = mobj.records.filter((r) => !leftIds.has(r.employee_id));
      }
    }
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
