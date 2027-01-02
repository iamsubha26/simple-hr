'use strict';

// Simple HR v2.12 — Universal Custom Report Builder & Multi-Format Export Engine
// 100% Zero External Dependencies · Cross-Platform (Windows 11 / macOS / Linux)
// Supports 8 Enterprise Reports, Dynamic Column Selection & Ordering, Live Preview,
// and Native Export to Excel (.xlsx), Multi-Page PDF (.pdf), UTF-8 CSV (.csv), and JSON (.json).

const { writeXlsxBuffer } = require('./xlsx_engine');
const { decryptEmployeePII, maskEmployeePII } = require('./security');
const { isValidIfsc } = require('./exporters');
const { getSalaryMode, getStatutoryForGross, solveReverseCTC } = require('./payroll_math');

function calcOriginalCtc(rec, emp, policies) {
  const base = Number(rec?.base_gross ?? emp?.base_gross ?? 0);
  if (base <= 0) return 0;
  const mode = getSalaryMode(rec, emp, policies);
  if (mode === 'ctc_reverse') {
    return Math.round(solveReverseCTC(base, emp, policies).total_ctc);
  }
  return Math.round(getStatutoryForGross(base, emp, policies).total_ctc);
}

const INR_FMT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const fmtRsPdf = (n) => `Rs. ${INR_FMT.format(Math.round(Number(n) || 0))}`;
const fmtNum = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
};

function monthLabel(ym) {
  const [y, m] = String(ym || '').split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[(Number(m) || 1) - 1] || m} ${y || ''}`.trim();
}

const PERIOD_MODES = [
  { id: 'active_month', label: 'Active Month (Synced)', short: 'Active Month', desc: 'Follows the global sidebar Month & Year' },
  { id: 'fy', label: 'Full Financial Year (Apr–Mar)', short: 'Full FY', desc: 'All payroll runs within the selected Indian Financial Year' },
  { id: 'last_1y', label: 'Bulk 1 Year (12 Months)', short: '1 Year', desc: 'Rolling 12-month bulk report ending at Active Month' },
  { id: 'last_2y', label: 'Bulk 2 Years (24 Months)', short: '2 Years', desc: 'Rolling 24-month bulk report ending at Active Month' },
  { id: 'last_3y', label: 'Bulk 3 Years (36 Months)', short: '3 Years', desc: 'Rolling 36-month bulk report ending at Active Month' },
  { id: 'last_4y', label: 'Bulk 4 Years (48 Months)', short: '4 Years', desc: 'Rolling 48-month bulk report ending at Active Month' },
  { id: 'last_5y', label: 'Bulk 5 Years (60 Months)', short: '5 Years', desc: 'Rolling 60-month bulk report ending at Active Month' },
  { id: 'all_time', label: 'All-Time History', short: 'All Time', desc: 'Every initialized payroll month in this company workspace' },
  { id: 'custom_range', label: 'Custom Month Range', short: 'Custom Range', desc: 'Pick any From Month and To Month range' }
];

function shiftYm(ym, deltaMonths) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) return '';
  const [y, m] = String(ym).split('-').map(Number);
  const total = (y * 12 + (m - 1)) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

function inferFyFromYm(ym) {
  if (!/^\d{4}-\d{2}$/.test(String(ym || ''))) {
    const now = new Date();
    const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    return `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  }
  const [y, m] = String(ym).split('-').map(Number);
  const startY = m >= 4 ? y : y - 1;
  return `FY ${startY}-${String((startY + 1) % 100).padStart(2, '0')}`;
}

function fyToRange(fyStr) {
  const m = String(fyStr || '').match(/(\d{4})\s*-\s*(\d{2,4})/);
  if (!m) return null;
  const startY = Number(m[1]);
  const endY = startY + 1;
  return { start: `${startY}-04`, end: `${endY}-03` };
}

function resolveReportPeriod(store, def, filters = {}) {
  const allMonths = Object.keys(store.payroll_months || {}).sort();
  const rawMode = String(filters.period_mode || '').trim();
  const validModes = new Set(PERIOD_MODES.map((p) => p.id));
  const mode = validModes.has(rawMode)
    ? rawMode
    : (def.uses_month ? 'active_month' : (def.uses_fy ? 'fy' : 'all_time'));

  const explicitMonth = /^\d{4}-\d{2}$/.test(String(filters.month || '')) ? String(filters.month) : '';
  const anchorYm = explicitMonth || allMonths[allMonths.length - 1] || new Date().toISOString().slice(0, 7);

  if (mode === 'active_month') {
    const targetYm = explicitMonth || (allMonths[allMonths.length - 1] || anchorYm);
    const exists = Boolean(targetYm && store.payroll_months?.[targetYm]);
    return {
      mode,
      ym: targetYm,
      months_included: exists ? [targetYm] : [],
      range_start: targetYm,
      range_end: targetYm,
      fy: inferFyFromYm(targetYm),
      period_label: targetYm ? monthLabel(targetYm) : 'No Payroll Run',
      period_slug: targetYm || 'No_Run'
    };
  }

  if (mode === 'fy') {
    const fyStr = (filters.fy && filters.fy !== 'ALL') ? String(filters.fy) : inferFyFromYm(anchorYm);
    const rng = fyToRange(fyStr);
    const included = rng ? allMonths.filter((m) => m >= rng.start && m <= rng.end) : [...allMonths];
    return {
      mode,
      ym: anchorYm,
      months_included: included,
      range_start: rng ? rng.start : (allMonths[0] || ''),
      range_end: rng ? rng.end : (allMonths[allMonths.length - 1] || ''),
      fy: fyStr,
      period_label: `${fyStr} (${included.length} mo)`,
      period_slug: fyStr.replace(/[^A-Za-z0-9-]+/g, '_')
    };
  }

  if (/^last_[1-5]y$/.test(mode)) {
    const years = Number(mode.slice(5, 6)) || 1;
    const rangeEnd = anchorYm;
    const rangeStart = shiftYm(rangeEnd, -(years * 12 - 1));
    const included = allMonths.filter((m) => m >= rangeStart && m <= rangeEnd);
    return {
      mode,
      ym: anchorYm,
      months_included: included,
      range_start: rangeStart,
      range_end: rangeEnd,
      fy: 'ALL',
      period_label: `Bulk ${years} Year${years > 1 ? 's' : ''} (${monthLabel(rangeStart)} – ${monthLabel(rangeEnd)} · ${included.length} mo)`,
      period_slug: `Bulk_${years}Y_${rangeStart}_to_${rangeEnd}`
    };
  }

  if (mode === 'custom_range') {
    let s = /^\d{4}-\d{2}$/.test(String(filters.from_month || '')) ? String(filters.from_month) : (allMonths[0] || anchorYm);
    let e = /^\d{4}-\d{2}$/.test(String(filters.to_month || '')) ? String(filters.to_month) : anchorYm;
    if (s > e) { const tmp = s; s = e; e = tmp; }
    const included = allMonths.filter((m) => m >= s && m <= e);
    return {
      mode,
      ym: anchorYm,
      months_included: included,
      range_start: s,
      range_end: e,
      fy: 'ALL',
      period_label: `${monthLabel(s)} – ${monthLabel(e)} (${included.length} mo)`,
      period_slug: `${s}_to_${e}`
    };
  }

  // all_time
  const first = allMonths[0] || '';
  const last = allMonths[allMonths.length - 1] || '';
  return {
    mode: 'all_time',
    ym: anchorYm,
    months_included: [...allMonths],
    range_start: first,
    range_end: last,
    fy: 'ALL',
    period_label: allMonths.length ? `All-Time (${monthLabel(first)} – ${monthLabel(last)} · ${allMonths.length} mo)` : 'All-Time',
    period_slug: 'All_Time'
  };
}

// ---------- 8 Enterprise Report Definitions & Full Column Catalogs ----------
const REPORT_CATALOG = [
  {
    id: 'payroll_register',
    title: 'Monthly Payroll Register',
    short_title: 'Payroll Register',
    category: 'Payroll',
    color: 'emerald',
    description: 'Complete monthly or multi-year salary sheet with attendance, earnings, PF/ESI/P.Tax, advances, in-hand bank pay & CTC.',
    uses_month: true,
    uses_fy: false,
    has_pii: false,
    columns: [
      { key: 'period', label: 'Payroll Month', type: 'text', default: false, group: 'Identity' },
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: true, group: 'Identity' },
      { key: 'salary_mode', label: 'Salary Mode', type: 'text', default: false, group: 'Identity' },
      { key: 'present_days', label: 'Present Days', type: 'number', default: true, group: 'Attendance' },
      { key: 'cl_used', label: 'CL Used', type: 'number', default: false, group: 'Attendance' },
      { key: 'attendance_delta', label: 'Att. Delta', type: 'number', default: false, group: 'Attendance' },
      { key: 'late_deduction_days', label: 'Late Ded (d)', type: 'number', default: false, group: 'Attendance' },
      { key: 'payable_days', label: 'Payable Days', type: 'number', default: true, group: 'Attendance' },
      { key: 'base_gross', label: 'Base / CTC Band', type: 'money', default: false, group: 'Earnings' },
      { key: 'original_ctc', label: 'Original CTC', type: 'money', default: true, group: 'Earnings' },
      { key: 'earned_gross', label: 'Earned Gross', type: 'money', default: true, group: 'Earnings' },
      { key: 'extra_day_pay', label: 'Extra Day Pay', type: 'money', default: false, group: 'Earnings' },
      { key: 'incentives_extras', label: 'Inc / Extras', type: 'money', default: false, group: 'Earnings' },
      { key: 'pf_emp', label: 'Emp PF', type: 'money', default: true, group: 'Deductions' },
      { key: 'esi_emp', label: 'Emp ESI', type: 'money', default: true, group: 'Deductions' },
      { key: 'ptax', label: 'P.Tax', type: 'money', default: true, group: 'Deductions' },
      { key: 'tds', label: 'TDS', type: 'money', default: false, group: 'Deductions' },
      { key: 'advance', label: 'Advance Ded.', type: 'money', default: false, group: 'Deductions' },
      { key: 'total_deductions', label: 'Total Deductions', type: 'money', default: false, group: 'Deductions' },
      { key: 'pf_org', label: 'Org PF', type: 'money', default: false, group: 'Employer' },
      { key: 'esi_org', label: 'Org ESI', type: 'money', default: false, group: 'Employer' },
      { key: 'in_hand_bank', label: 'In-Hand Bank', type: 'money', default: true, group: 'Payout' },
      { key: 'total_ctc', label: 'Total CTC', type: 'money', default: true, group: 'Payout' },
      { key: 'payment_status', label: 'Pay Status', type: 'badge', default: true, group: 'Payout' },
      { key: 'utr_number', label: 'Bank UTR', type: 'text', default: false, group: 'Payout' },
      { key: 'notes', label: 'Remarks', type: 'text', default: false, group: 'Payout' }
    ]
  },
  {
    id: 'bank_payout',
    title: 'Bank Salary Transfer Sheet',
    short_title: 'Bank Payouts',
    category: 'Finance',
    color: 'teal',
    description: 'Ready-to-verify bank disbursement report with Account No, IFSC validation, transfer mode & net payable.',
    uses_month: true,
    uses_fy: false,
    has_pii: true,
    columns: [
      { key: 'period', label: 'Payroll Month', type: 'text', default: false, group: 'Identity' },
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Beneficiary Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: false, group: 'Identity' },
      { key: 'bank_account', label: 'Bank Account No', type: 'text', default: true, group: 'Bank', pii: true },
      { key: 'ifsc', label: 'IFSC Code', type: 'text', default: true, group: 'Bank', pii: true },
      { key: 'ifsc_valid', label: 'IFSC Status', type: 'badge', default: true, group: 'Bank' },
      { key: 'transfer_mode', label: 'Mode (NEFT/RTGS)', type: 'text', default: true, group: 'Bank' },
      { key: 'in_hand_bank', label: 'Net Payable (₹)', type: 'money', default: true, group: 'Payout' },
      { key: 'payment_status', label: 'Pay Status', type: 'badge', default: true, group: 'Payout' },
      { key: 'utr_number', label: 'UTR Reference', type: 'text', default: false, group: 'Payout' },
      { key: 'narration', label: 'Narration', type: 'text', default: false, group: 'Payout' }
    ]
  },
  {
    id: 'employee_master',
    title: 'Employee Master Directory',
    short_title: 'Employee Roster',
    category: 'HR Master',
    color: 'blue',
    description: 'Complete staff roster with branch, department, DOJ/DOL, salary structure, statutory flags, CL balance & bank/KYC.',
    uses_month: false,
    uses_fy: false,
    has_pii: true,
    columns: [
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: true, group: 'Identity' },
      { key: 'status', label: 'Status', type: 'badge', default: true, group: 'Identity' },
      { key: 'doj', label: 'Date of Joining', type: 'text', default: true, group: 'Dates' },
      { key: 'dol', label: 'Date of Leaving', type: 'text', default: false, group: 'Dates' },
      { key: 'salary_mode', label: 'Salary Mode', type: 'text', default: true, group: 'Compensation' },
      { key: 'base_gross', label: 'Base / CTC Band', type: 'money', default: true, group: 'Compensation' },
      { key: 'pf_enabled', label: 'PF Active', type: 'text', default: true, group: 'Statutory' },
      { key: 'esi_enabled', label: 'ESI Active', type: 'text', default: true, group: 'Statutory' },
      { key: 'ptax_enabled', label: 'P.Tax Active', type: 'text', default: false, group: 'Statutory' },
      { key: 'balance_cl', label: 'CL Balance', type: 'number', default: true, group: 'Leave' },
      { key: 'biometric_pin', label: 'Biometric PIN', type: 'text', default: false, group: 'Operations' },
      { key: 'bank_account', label: 'Bank Account', type: 'text', default: false, group: 'KYC / Bank', pii: true },
      { key: 'ifsc', label: 'IFSC Code', type: 'text', default: false, group: 'KYC / Bank', pii: true },
      { key: 'pan', label: 'PAN', type: 'text', default: false, group: 'KYC / Bank', pii: true },
      { key: 'uan', label: 'UAN (EPFO)', type: 'text', default: false, group: 'KYC / Bank', pii: true },
      { key: 'esic_ip', label: 'ESIC IP No', type: 'text', default: false, group: 'KYC / Bank', pii: true }
    ]
  },
  {
    id: 'statutory_register',
    title: 'PF, ESIC & P.Tax Statutory Register',
    short_title: 'Statutory & Tax',
    category: 'Compliance',
    color: 'indigo',
    description: 'Employee-wise EPF (Emp + Org), ESIC (Emp + Org), WB P.Tax, TDS & total government deposit reconciliation.',
    uses_month: true,
    uses_fy: false,
    has_pii: true,
    columns: [
      { key: 'period', label: 'Payroll Month', type: 'text', default: false, group: 'Identity' },
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'uan', label: 'UAN (12-digit)', type: 'text', default: false, group: 'IDs', pii: true },
      { key: 'esic_ip', label: 'ESIC IP (10-digit)', type: 'text', default: false, group: 'IDs', pii: true },
      { key: 'earned_gross', label: 'Earned Gross', type: 'money', default: true, group: 'Wages' },
      { key: 'pf_emp', label: 'Emp PF', type: 'money', default: true, group: 'EPF' },
      { key: 'pf_org', label: 'Org PF', type: 'money', default: true, group: 'EPF' },
      { key: 'pf_total', label: 'Total PF', type: 'money', default: true, group: 'EPF' },
      { key: 'esi_emp', label: 'Emp ESI', type: 'money', default: true, group: 'ESIC' },
      { key: 'esi_org', label: 'Org ESI', type: 'money', default: true, group: 'ESIC' },
      { key: 'esi_total', label: 'Total ESI', type: 'money', default: true, group: 'ESIC' },
      { key: 'ptax', label: 'WB P.Tax', type: 'money', default: true, group: 'Taxes' },
      { key: 'tds', label: 'TDS', type: 'money', default: false, group: 'Taxes' },
      { key: 'total_govt_deposit', label: 'Total Govt Deposit', type: 'money', default: true, group: 'Summary' }
    ]
  },
  {
    id: 'attendance_monthly',
    title: 'Monthly Attendance Summary',
    short_title: 'Attendance Sheet',
    category: 'Attendance',
    color: 'cyan',
    description: 'Present days, target days, casual leaves used, late marks, late deductions, attendance delta & payable days.',
    uses_month: true,
    uses_fy: false,
    has_pii: false,
    columns: [
      { key: 'period', label: 'Payroll Month', type: 'text', default: false, group: 'Identity' },
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: true, group: 'Identity' },
      { key: 'target_days', label: 'Target Days', type: 'number', default: true, group: 'Attendance' },
      { key: 'present_days', label: 'Present Days', type: 'number', default: true, group: 'Attendance' },
      { key: 'cl_used', label: 'CL Used', type: 'number', default: true, group: 'Attendance' },
      { key: 'late_count', label: 'Late Count', type: 'number', default: true, group: 'Punctuality' },
      { key: 'late_deduction_days', label: 'Late Ded (d)', type: 'number', default: true, group: 'Punctuality' },
      { key: 'attendance_delta', label: 'Att. Delta', type: 'number', default: true, group: 'Summary' },
      { key: 'payable_days', label: 'Payable Days', type: 'number', default: true, group: 'Summary' },
      { key: 'balance_cl', label: 'Remaining CL', type: 'number', default: false, group: 'Summary' },
      { key: 'notes', label: 'Remarks', type: 'text', default: false, group: 'Summary' }
    ]
  },
  {
    id: 'leave_register',
    title: 'Leave Register & CL Balances',
    short_title: 'Leave Register',
    category: 'Attendance',
    color: 'violet',
    description: 'All recorded CL, SL, EL, LOP & Comp-Off applications with date ranges, duration, approval status & CL balance.',
    uses_month: false,
    uses_fy: false,
    has_pii: false,
    columns: [
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: false, group: 'Identity' },
      { key: 'leave_type', label: 'Leave Type', type: 'badge', default: true, group: 'Leave' },
      { key: 'from_date', label: 'From Date', type: 'text', default: true, group: 'Leave' },
      { key: 'to_date', label: 'To Date', type: 'text', default: true, group: 'Leave' },
      { key: 'days', label: 'Days', type: 'number', default: true, group: 'Leave' },
      { key: 'status', label: 'Approval Status', type: 'badge', default: true, group: 'Leave' },
      { key: 'balance_cl', label: 'Current CL Bal', type: 'number', default: true, group: 'Leave' },
      { key: 'reason', label: 'Reason / Remarks', type: 'text', default: true, group: 'Leave' }
    ]
  },
  {
    id: 'increments_yoy',
    title: 'FY Increments & Appraisal Report',
    short_title: 'FY Increments',
    category: 'Appraisals',
    color: 'amber',
    description: 'Financial-year (Apr–Mar) salary revisions with previous CTC, hike amount & %, new CTC, gross & in-hand impact.',
    uses_month: false,
    uses_fy: true,
    has_pii: false,
    columns: [
      { key: 'fy', label: 'Financial Year', type: 'text', default: true, group: 'Period' },
      { key: 'code', label: 'Emp Code', type: 'text', default: true, group: 'Identity' },
      { key: 'name', label: 'Employee Name', type: 'text', default: true, group: 'Identity' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Identity' },
      { key: 'department', label: 'Department', type: 'text', default: false, group: 'Identity' },
      { key: 'effective_month', label: 'Effective Month', type: 'text', default: true, group: 'Period' },
      { key: 'prev_ctc', label: 'Previous CTC', type: 'money', default: true, group: 'Revision' },
      { key: 'increment_amount', label: 'Increment (₹)', type: 'money', default: true, group: 'Revision' },
      { key: 'increment_pct', label: 'Increment (%)', type: 'number', default: true, group: 'Revision' },
      { key: 'new_ctc', label: 'New Monthly CTC', type: 'money', default: true, group: 'Revision' },
      { key: 'new_gross', label: 'New Gross', type: 'money', default: false, group: 'Revision' },
      { key: 'new_in_hand', label: 'New Est. In-Hand', type: 'money', default: true, group: 'Revision' },
      { key: 'remarks', label: 'Appraisal Remarks', type: 'text', default: false, group: 'Notes' }
    ]
  },
  {
    id: 'branch_cost_summary',
    title: 'Branch & Dept Cost Analytics',
    short_title: 'Branch Analytics',
    category: 'Executive',
    color: 'rose',
    description: 'Executive cost center breakdown by Branch & Department: headcount, payout progress, deductions, statutory & CTC.',
    uses_month: true,
    uses_fy: false,
    has_pii: false,
    columns: [
      { key: 'period', label: 'Payroll Month', type: 'text', default: false, group: 'Cost Center' },
      { key: 'branch', label: 'Branch', type: 'text', default: true, group: 'Cost Center' },
      { key: 'department', label: 'Department', type: 'text', default: true, group: 'Cost Center' },
      { key: 'staff_count', label: 'Staff Count', type: 'number', default: true, group: 'Headcount' },
      { key: 'paid_count', label: 'Paid Staff', type: 'number', default: true, group: 'Headcount' },
      { key: 'pending_count', label: 'Pending / Hold', type: 'number', default: false, group: 'Headcount' },
      { key: 'earned_gross', label: 'Earned Gross', type: 'money', default: true, group: 'Financials' },
      { key: 'emp_deductions', label: 'Emp Deductions', type: 'money', default: true, group: 'Financials' },
      { key: 'org_statutory', label: 'Org Statutory', type: 'money', default: true, group: 'Financials' },
      { key: 'in_hand_bank', label: 'Total In-Hand Bank', type: 'money', default: true, group: 'Financials' },
      { key: 'total_ctc', label: 'Total Company CTC', type: 'money', default: true, group: 'Financials' },
      { key: 'avg_ctc', label: 'Avg CTC / Staff', type: 'money', default: true, group: 'Financials' }
    ]
  }
];

function getReportDef(reportId) {
  return REPORT_CATALOG.find((r) => r.id === reportId) || REPORT_CATALOG[0];
}

function getReportCatalog(store) {
  const months = Object.keys(store.payroll_months || {}).sort();
  const branches = [...new Set([
    ...(store.policies?.branches || []).map((b) => (typeof b === 'string' ? b : b.name)),
    ...(store.employees || []).map((e) => e.branch)
  ].filter(Boolean))].sort();
  const policyDepts = (store.policies?.departments || []).map((d) => (typeof d === 'string' ? d : d.name)).filter(Boolean);
  const departments = [...new Set([
    ...(policyDepts.length ? policyDepts : ['Sales', 'Service', 'Back Office']),
    ...(store.employees || []).map((e) => e.department)
  ].filter(Boolean))].sort();
  const fys = [...new Set([
    'FY 2025-26', 'FY 2026-27', 'FY 2027-28',
    ...(store.policies?.fiscal_years || []),
    ...(store.increments || []).map((i) => i.fy)
  ].filter(Boolean))].sort();

  return {
    company_name: store.meta?.company_name || 'Simple HR',
    months,
    latest_month: months[months.length - 1] || '',
    branches,
    departments,
    fys,
    latest_fy: fys[fys.length - 1] || 'FY 2026-27',
    period_modes: PERIOD_MODES,
    reports: REPORT_CATALOG
  };
}

// ---------- Data Extraction Engine ----------
function buildReportDataset(store, options = {}) {
  const def = getReportDef(options.report_id);
  const filters = options.filters || {};
  const periodInfo = resolveReportPeriod(store, def, filters);
  const ym = periodInfo.ym;
  const monthsIncluded = periodInfo.months_included;
  const unmaskPii = Boolean(options.unmask_pii);

  const empList = (store.employees || []).map((e) => (unmaskPii ? decryptEmployeePII(e) : maskEmployeePII(e)));
  const empMap = new Map(empList.map((e) => [e.id, e]));

  let rows = [];

  if (def.id === 'payroll_register') {
    for (const curYm of monthsIncluded) {
      const mobj = store.payroll_months?.[curYm];
      if (!mobj) continue;
      const pLabel = monthLabel(curYm);
      for (const r of (mobj.records || [])) {
      const e = empMap.get(r.employee_id) || {};
      const pfEmp = Math.round(Number(r.pf_deduction || 0));
      const esiEmp = Math.round(Number(r.esi_deduction || 0));
      const ptax = Math.round(Number(r.ptax_deduction || 0));
      const tds = Math.round(Number(r.tds_deduction || 0));
      const adv = Math.round(Number(r.advance_deduction || 0));
      const extras = Math.round(Number(r.inc_25_26 || 0) + Number(r.inc_26_27 || 0) + Number(r.extra_h || 0) + Number(r.extra_cl || 0));
      rows.push({
        period: pLabel,
        code: e.code || '',
        name: e.name || r.employee_id,
        branch: r.branch || e.branch || '',
        department: r.department || e.department || '',
        salary_mode: (r.salary_mode || e.salary_mode) === 'ctc_reverse' ? 'Reverse CTC' : 'Standard Gross',
        present_days: fmtNum(r.present_from_system || 0),
        cl_used: fmtNum(r.cl_used || 0),
        attendance_delta: fmtNum(r.attendance_delta || 0),
        late_deduction_days: fmtNum(r.late_deduction_days || 0),
        payable_days: fmtNum(r.payable_days || 0),
        base_gross: Math.round(Number(r.base_gross || 0)),
        original_ctc: calcOriginalCtc(r, e, store.policies),
        earned_gross: Math.round(Number(r.gross_on_attendance || 0)),
        extra_day_pay: Math.round(Number(r.extra_day_pay || 0)),
        incentives_extras: extras,
        pf_emp: pfEmp,
        esi_emp: esiEmp,
        ptax,
        tds,
        advance: adv,
        total_deductions: pfEmp + esiEmp + ptax + tds + adv,
        pf_org: Math.round(Number(r.com_pf || 0)),
        esi_org: Math.round(Number(r.com_esi || 0)),
        in_hand_bank: Math.round(Number(r.in_hand_bank || 0)),
        total_ctc: Math.round(Number(r.total_company_cost || 0)),
        payment_status: String(r.payment_status || 'pending').toUpperCase(),
        utr_number: r.utr_number || '',
        notes: r.notes || '',
        _status: String(r.payment_status || 'pending').toLowerCase()
      });
      }
    }
  } else if (def.id === 'bank_payout') {
    for (const curYm of monthsIncluded) {
      const mobj = store.payroll_months?.[curYm];
      if (!mobj) continue;
      const pLabel = monthLabel(curYm);
      for (const r of (mobj.records || [])) {
      const e = empMap.get(r.employee_id) || {};
      const rawEmp = decryptEmployeePII((store.employees || []).find((x) => x.id === r.employee_id) || {});
      const ifscRaw = String(rawEmp.ifsc || '').trim().toUpperCase();
      const validIfsc = isValidIfsc(ifscRaw);
      const amt = Math.round(Number(r.in_hand_bank || 0));
      const mode = amt >= 200000 ? 'RTGS' : 'NEFT';
      rows.push({
        period: pLabel,
        code: e.code || '',
        name: e.name || r.employee_id,
        branch: r.branch || e.branch || '',
        department: r.department || e.department || '',
        bank_account: e.bank_account || 'Missing',
        ifsc: e.ifsc || 'Missing',
        ifsc_valid: validIfsc ? 'VALID' : 'CHECK',
        transfer_mode: mode,
        in_hand_bank: amt,
        payment_status: String(r.payment_status || 'pending').toUpperCase(),
        utr_number: r.utr_number || '',
        narration: `SALARY ${curYm}`,
        _status: String(r.payment_status || 'pending').toLowerCase()
      });
      }
    }
  } else if (def.id === 'employee_master') {
    for (const e of empList) {
      rows.push({
        code: e.code || '',
        name: e.name || e.id,
        branch: e.branch || '',
        department: e.department || '',
        status: String(e.status || 'active').toUpperCase(),
        doj: e.doj || '',
        dol: e.dol || '',
        salary_mode: e.salary_mode === 'ctc_reverse' ? 'Reverse CTC' : 'Standard Gross',
        base_gross: Math.round(Number(e.base_gross || 0)),
        pf_enabled: e.pf_enabled ? 'Yes' : 'No',
        esi_enabled: e.esi_enabled ? 'Yes' : 'No',
        ptax_enabled: e.ptax_enabled ? 'Yes' : 'No',
        balance_cl: fmtNum(e.balance_cl ?? (store.policies?.default_annual_cl || 12)),
        biometric_pin: e.biometric_pin || '',
        bank_account: e.bank_account || '',
        ifsc: e.ifsc || '',
        pan: e.pan || '',
        uan: e.uan || '',
        esic_ip: e.esic_ip || '',
        _status: String(e.status || 'active').toLowerCase()
      });
    }
  } else if (def.id === 'statutory_register') {
    for (const curYm of monthsIncluded) {
      const mobj = store.payroll_months?.[curYm];
      if (!mobj) continue;
      const pLabel = monthLabel(curYm);
      for (const r of (mobj.records || [])) {
      const e = empMap.get(r.employee_id) || {};
      const pfEmp = Math.round(Number(r.pf_deduction || 0));
      const pfOrg = Math.round(Number(r.com_pf || 0));
      const esiEmp = Math.round(Number(r.esi_deduction || 0));
      const esiOrg = Math.round(Number(r.com_esi || 0));
      const ptax = Math.round(Number(r.ptax_deduction || 0));
      const tds = Math.round(Number(r.tds_deduction || 0));
      rows.push({
        period: pLabel,
        code: e.code || '',
        name: e.name || r.employee_id,
        branch: r.branch || e.branch || '',
        department: r.department || e.department || '',
        uan: e.uan || '',
        esic_ip: e.esic_ip || '',
        earned_gross: Math.round(Number(r.gross_on_attendance || 0)),
        pf_emp: pfEmp,
        pf_org: pfOrg,
        pf_total: pfEmp + pfOrg,
        esi_emp: esiEmp,
        esi_org: esiOrg,
        esi_total: esiEmp + esiOrg,
        ptax,
        tds,
        total_govt_deposit: pfEmp + pfOrg + esiEmp + esiOrg + ptax + tds,
        _status: String(r.payment_status || 'pending').toLowerCase()
      });
      }
    }
  } else if (def.id === 'attendance_monthly') {
    for (const curYm of monthsIncluded) {
      const mobj = store.payroll_months?.[curYm];
      if (!mobj) continue;
      const pLabel = monthLabel(curYm);
      const targetDays = Number(mobj.target_days || 26);
      for (const r of (mobj.records || [])) {
      const e = empMap.get(r.employee_id) || {};
      rows.push({
        period: pLabel,
        code: e.code || '',
        name: e.name || r.employee_id,
        branch: r.branch || e.branch || '',
        department: r.department || e.department || '',
        target_days: targetDays,
        present_days: fmtNum(r.present_from_system || 0),
        cl_used: fmtNum(r.cl_used || 0),
        late_count: Math.round(Number(r.late_count || 0)),
        late_deduction_days: fmtNum(r.late_deduction_days || 0),
        attendance_delta: fmtNum(r.attendance_delta || 0),
        payable_days: fmtNum(r.payable_days || 0),
        balance_cl: fmtNum(e.balance_cl ?? (store.policies?.default_annual_cl || 12)),
        notes: r.notes || '',
        _status: Number(r.attendance_delta || 0) < 0 ? 'short' : (Number(r.attendance_delta || 0) > 0 ? 'extra' : 'normal')
      });
      }
    }
  } else if (def.id === 'leave_register') {
    for (const lv of (store.leaves || [])) {
      if (periodInfo.mode !== 'all_time' && periodInfo.range_start && periodInfo.range_end) {
        const fromYm = String(lv.from_date || '').slice(0, 7);
        const toYm = String(lv.to_date || lv.from_date || '').slice(0, 7);
        if (fromYm && toYm && (toYm < periodInfo.range_start || fromYm > periodInfo.range_end)) continue;
      }
      const e = empMap.get(lv.employee_id) || {};
      rows.push({
        code: e.code || '',
        name: e.name || lv.employee_id,
        branch: e.branch || '',
        department: e.department || '',
        leave_type: String(lv.type || 'CL').toUpperCase(),
        from_date: lv.from_date || '',
        to_date: lv.to_date || lv.from_date || '',
        days: fmtNum(lv.days || 0),
        status: String(lv.status || 'pending').toUpperCase(),
        balance_cl: fmtNum(e.balance_cl ?? (store.policies?.default_annual_cl || 12)),
        reason: lv.reason || '',
        _status: String(lv.status || 'pending').toLowerCase()
      });
    }
  } else if (def.id === 'increments_yoy') {
    const fyFilter = String(filters.fy || 'ALL');
    for (const inc of (store.increments || [])) {
      if (periodInfo.mode === 'fy') {
        const targetFy = fyFilter !== 'ALL' ? fyFilter : periodInfo.fy;
        if (targetFy && targetFy !== 'ALL' && inc.fy !== targetFy) continue;
      } else if (periodInfo.mode !== 'all_time' && periodInfo.range_start && periodInfo.range_end) {
        const effYm = /^\d{4}-\d{2}/.test(String(inc.effective_month || '')) ? String(inc.effective_month).slice(0, 7) : '';
        if (effYm) {
          if (effYm < periodInfo.range_start || effYm > periodInfo.range_end) continue;
        } else {
          const incRng = fyToRange(inc.fy);
          if (incRng && (incRng.end < periodInfo.range_start || incRng.start > periodInfo.range_end)) continue;
        }
      } else if (fyFilter !== 'ALL' && inc.fy !== fyFilter) {
        continue;
      }
      const e = empMap.get(inc.employee_id) || {};
      rows.push({
        fy: inc.fy || '',
        code: e.code || '',
        name: e.name || inc.employee_id,
        branch: e.branch || '',
        department: e.department || '',
        effective_month: inc.effective_month || '',
        prev_ctc: Math.round(Number(inc.prev_ctc || 0)),
        increment_amount: Math.round(Number(inc.increment_amount || 0)),
        increment_pct: fmtNum(inc.increment_pct || 0),
        new_ctc: Math.round(Number(inc.new_ctc || 0)),
        new_gross: Math.round(Number(inc.new_gross || 0)),
        new_in_hand: Math.round(Number(inc.new_in_hand || 0)),
        remarks: inc.remarks || '',
        _status: inc.applied_to_ctc ? 'applied' : 'legacy'
      });
    }
  } else if (def.id === 'branch_cost_summary') {
    const buckets = new Map();
    const multiPeriod = monthsIncluded.length > 1;
    for (const curYm of monthsIncluded) {
      const mobj = store.payroll_months?.[curYm];
      if (!mobj) continue;
      const pLabel = monthLabel(curYm);
      for (const r of (mobj.records || [])) {
      const br = r.branch || 'Head Office';
      const dp = r.department || 'General';
      const key = multiPeriod ? `${curYm}|||${br}|||${dp}` : `${br}|||${dp}`;
      if (!buckets.has(key)) {
        buckets.set(key, {
          period: pLabel,
          branch: br,
          department: dp,
          staff_count: 0,
          paid_count: 0,
          pending_count: 0,
          earned_gross: 0,
          emp_deductions: 0,
          org_statutory: 0,
          in_hand_bank: 0,
          total_ctc: 0
        });
      }
      const b = buckets.get(key);
      b.staff_count += 1;
      if (r.payment_status === 'paid') b.paid_count += 1;
      else b.pending_count += 1;
      b.earned_gross += Math.round(Number(r.gross_on_attendance || 0));
      b.emp_deductions += Math.round(
        Number(r.pf_deduction || 0) + Number(r.esi_deduction || 0) +
        Number(r.ptax_deduction || 0) + Number(r.tds_deduction || 0) + Number(r.advance_deduction || 0)
      );
      b.org_statutory += Math.round(Number(r.com_pf || 0) + Number(r.com_esi || 0));
      b.in_hand_bank += Math.round(Number(r.in_hand_bank || 0));
      b.total_ctc += Math.round(Number(r.total_company_cost || 0));
      }
    }
    for (const b of buckets.values()) {
      b.avg_ctc = b.staff_count > 0 ? Math.round(b.total_ctc / b.staff_count) : 0;
      b._status = 'active';
      rows.push(b);
    }
  }

  // Apply common filters
  const brFilter = String(filters.branch || 'ALL');
  const dpFilter = String(filters.department || 'ALL');
  const stFilter = String(filters.status || 'ALL').toLowerCase();
  const q = String(filters.search || '').trim().toLowerCase();

  rows = rows.filter((row) => {
    if (brFilter !== 'ALL' && String(row.branch || '') !== brFilter) return false;
    if (dpFilter !== 'ALL' && String(row.department || '') !== dpFilter) return false;
    if (stFilter !== 'all' && String(row._status || '') !== stFilter) return false;
    if (q) {
      const hay = Object.values(row).join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Resolve requested columns (preserve user-chosen order!)
  const colByKey = new Map(def.columns.map((c) => [c.key, c]));
  let selectedCols = Array.isArray(options.columns) && options.columns.length > 0
    ? options.columns.map((k) => colByKey.get(k)).filter(Boolean)
    : def.columns.filter((c) => c.default);
  if (selectedCols.length === 0) selectedCols = def.columns.slice(0, 6);
  if (def.uses_month && (monthsIncluded.length > 1 || periodInfo.mode !== 'active_month') && colByKey.has('period') && !selectedCols.some((c) => c.key === 'period')) {
    selectedCols = [colByKey.get('period'), ...selectedCols];
  }

  // Sort
  const sortBy = colByKey.has(options.sort_by) ? options.sort_by : selectedCols[0].key;
  const sortDir = options.sort_dir === 'desc' ? -1 : 1;
  const sortColDef = colByKey.get(sortBy);
  rows.sort((a, b) => {
    const va = a[sortBy];
    const vb = b[sortBy];
    if (sortColDef && (sortColDef.type === 'money' || sortColDef.type === 'number')) {
      return ((Number(va) || 0) - (Number(vb) || 0)) * sortDir;
    }
    return String(va ?? '').localeCompare(String(vb ?? ''), 'en', { sensitivity: 'base', numeric: true }) * sortDir;
  });

  // Compute totals for money/number columns
  const totals = {};
  for (const col of selectedCols) {
    if (col.type === 'money' || col.type === 'number') {
      if (col.key === 'increment_pct' || col.key === 'avg_ctc' || col.key === 'target_days') {
        const avg = rows.length > 0
          ? rows.reduce((s, r) => s + (Number(r[col.key]) || 0), 0) / rows.length
          : 0;
        totals[col.key] = col.type === 'money' ? Math.round(avg) : Math.round(avg * 10) / 10;
      } else {
        const sum = rows.reduce((s, r) => s + (Number(r[col.key]) || 0), 0);
        totals[col.key] = col.type === 'money' ? Math.round(sum) : Math.round(sum * 100) / 100;
      }
    }
  }

  // Executive KPIs for the preview header
  const kpis = [
    { label: 'Matching Rows', value: rows.length, type: 'number', tone: 'emerald' }
  ];
  const moneyCols = selectedCols.filter((c) => c.type === 'money');
  const preferredKpiKeys = ['in_hand_bank', 'total_ctc', 'total_govt_deposit', 'earned_gross', 'increment_amount', 'new_ctc', 'base_gross', 'total_deductions'];
  const pickedKpis = [];
  for (const pk of preferredKpiKeys) {
    const found = selectedCols.find((c) => c.key === pk);
    if (found && pickedKpis.length < 3) pickedKpis.push(found);
  }
  for (const mc of moneyCols) {
    if (pickedKpis.length >= 3) break;
    if (!pickedKpis.some((x) => x.key === mc.key)) pickedKpis.push(mc);
  }
  const tones = ['teal', 'violet', 'amber'];
  pickedKpis.forEach((col, idx) => {
    kpis.push({
      label: col.key === 'avg_ctc' ? `Avg ${col.label}` : `Total ${col.label}`,
      value: totals[col.key] || 0,
      type: 'money',
      tone: tones[idx % tones.length]
    });
  });

  const periodLabel = def.id === 'employee_master'
    ? 'Master Directory'
    : periodInfo.period_label;

  const cleanRows = rows.map((r) => {
    const obj = {};
    for (const col of selectedCols) obj[col.key] = r[col.key];
    return obj;
  });

  return {
    ok: true,
    report: def,
    company_name: store.meta?.company_name || 'Simple HR',
    period_label: periodLabel,
    period_mode: periodInfo.mode,
    period_slug: def.id === 'employee_master' ? 'Master' : periodInfo.period_slug,
    months_included: monthsIncluded,
    ym,
    filters: {
      period_mode: periodInfo.mode,
      month: ym,
      from_month: periodInfo.range_start,
      to_month: periodInfo.range_end,
      fy: periodInfo.fy || filters.fy || 'ALL',
      branch: brFilter,
      department: dpFilter,
      status: filters.status || 'ALL',
      search: filters.search || ''
    },
    columns: selectedCols,
    rows: cleanRows,
    row_count: cleanRows.length,
    totals,
    kpis,
    generated_at: new Date().toISOString()
  };
}

// ---------- Format 1: Native Excel (.xlsx) ----------
function exportReportXlsx(dataset, { includeTotals = true } = {}) {
  const headers = dataset.columns.map((c) => c.label);
  const dataRows = dataset.rows.map((r) => dataset.columns.map((c) => r[c.key] ?? ''));

  if (includeTotals && dataset.rows.length > 0) {
    const totRow = dataset.columns.map((c, idx) => {
      if (idx === 0) return `TOTAL (${dataset.rows.length} rows)`;
      if (dataset.totals[c.key] !== undefined) return dataset.totals[c.key];
      return '';
    });
    dataRows.push(totRow);
  }

  const summaryRows = [
    ['Simple HR — Custom Report Summary', ''],
    ['Company', dataset.company_name],
    ['Report', dataset.report.title],
    ['Period', dataset.period_label],
    ['Branch Filter', dataset.filters.branch],
    ['Department Filter', dataset.filters.department],
    ['Status Filter', dataset.filters.status],
    ['Rows Exported', dataset.row_count],
    ['Columns Selected', `${dataset.columns.length} (${dataset.columns.map((c) => c.label).join(', ')})`],
    ['Generated At', new Date(dataset.generated_at).toLocaleString('en-IN')],
    ['', ''],
    ['Metric Totals', 'Value']
  ];
  for (const col of dataset.columns) {
    if (dataset.totals[col.key] !== undefined) {
      summaryRows.push([col.label, dataset.totals[col.key]]);
    }
  }

  const sheetName = dataset.report.short_title.replace(/[\[\]\*\?\/\\:]/g, '_').slice(0, 31);
  return writeXlsxBuffer([
    { name: sheetName, rows: [headers, ...dataRows] },
    { name: 'Report_Summary', rows: summaryRows }
  ]);
}

// ---------- Format 2: Universal UTF-8 BOM CSV (.csv) ----------
function exportReportCsv(dataset, { includeTotals = true } = {}) {
  const escCsv = (v) => {
    let s = String(v ?? '');
    // OWASP CWE-1236 CSV Formula Injection guard (preserves plain negative numbers)
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s)) {
      s = "'" + s;
    }
    return `"${s.replace(/"/g, '""')}"`;
  };
  const lines = [dataset.columns.map((c) => escCsv(c.label)).join(',')];
  for (const r of dataset.rows) {
    lines.push(dataset.columns.map((c) => escCsv(r[c.key] ?? '')).join(','));
  }
  if (includeTotals && dataset.rows.length > 0) {
    const totRow = dataset.columns.map((c, idx) => {
      if (idx === 0) return `TOTAL (${dataset.rows.length} rows)`;
      if (dataset.totals[c.key] !== undefined) return dataset.totals[c.key];
      return '';
    });
    lines.push(totRow.map(escCsv).join(','));
  }
  return Buffer.from('\uFEFF' + lines.join('\n') + '\n', 'utf8');
}

// ---------- Format 3: Zero-Dependency Multi-Page Tabular PDF (.pdf) ----------
function pdfEscape(str) {
  return String(str ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function approxTextW(str, size, bold = false) {
  const f = bold ? 0.56 : 0.51;
  let w = 0;
  for (const ch of String(str ?? '')) {
    if ('ilI.,:;!| '.includes(ch)) w += 0.28;
    else if ('mwMW'.includes(ch)) w += 0.8;
    else if ('0123456789'.includes(ch)) w += 0.55;
    else w += f;
  }
  return w * size;
}

function fitPdfText(str, maxWidth, fontSize, bold = false) {
  const clean = String(str ?? '').replace(/₹/g, 'Rs. ').replace(/[–—]/g, '-').replace(/·/g, '|').replace(/[^\x20-\x7E]/g, ' ');
  if (approxTextW(clean, fontSize, bold) <= maxWidth) return clean;
  let out = clean;
  while (out.length > 1 && approxTextW(out + '.', fontSize, bold) > maxWidth) {
    out = out.slice(0, -1);
  }
  return out + '.';
}

function rgbHex(hex) {
  const h = hex.replace('#', '');
  return `${(parseInt(h.slice(0, 2), 16) / 255).toFixed(3)} ${(parseInt(h.slice(2, 4), 16) / 255).toFixed(3)} ${(parseInt(h.slice(4, 6), 16) / 255).toFixed(3)}`;
}

const PDF_ACCENT_HEX = {
  emerald: '#0F5132',
  teal: '#0F766E',
  blue: '#1D4ED8',
  indigo: '#4338CA',
  cyan: '#0E7490',
  violet: '#6D28D9',
  amber: '#B45309',
  rose: '#BE123C'
};

function exportReportPdf(dataset, { includeTotals = true } = {}) {
  const cols = dataset.columns;
  const landscape = cols.length > 6;
  const W = landscape ? 841.89 : 595.28;
  const H = landscape ? 595.28 : 841.89;
  const M = 28;
  const CW = W - M * 2;
  const accentHex = PDF_ACCENT_HEX[dataset.report.color] || '#0F5132';

  // Allocate proportional column widths
  const rawWeights = cols.map((c) => {
    if (c.key === 'name' || c.key === 'notes' || c.key === 'reason' || c.key === 'remarks') return 2.1;
    if (c.key === 'bank_account' || c.key === 'utr_number' || c.key === 'narration') return 1.7;
    if (c.type === 'money') return 1.3;
    if (c.type === 'number') return 0.95;
    return 1.25;
  });
  const totalWeight = rawWeights.reduce((a, b) => a + b, 0) || 1;
  const colWidths = rawWeights.map((w) => (w / totalWeight) * CW);

  const fontSize = cols.length > 14 ? 6.8 : (cols.length > 10 ? 7.5 : 8.2);
  const headFontSize = Math.min(8.5, fontSize + 0.4);
  const rowH = cols.length > 14 ? 16 : 18;
  const headerH = 22;
  const bannerH = 48;
  const filterBarH = 18;
  const footerSpace = 24;

  const allRenderRows = dataset.rows.map((r) => ({ isTotal: false, data: r }));
  if (includeTotals && dataset.rows.length > 0) {
    const totObj = {};
    cols.forEach((c, idx) => {
      if (idx === 0) totObj[c.key] = `TOTAL (${dataset.rows.length})`;
      else if (dataset.totals[c.key] !== undefined) totObj[c.key] = dataset.totals[c.key];
      else totObj[c.key] = '';
    });
    allRenderRows.push({ isTotal: true, data: totObj });
  }

  const firstPageStartY = M + bannerH + 6 + filterBarH + 8;
  const nextPageStartY = M + 32;
  const maxBodyY = H - M - footerSpace;
  const rowsFirstPage = Math.max(1, Math.floor((maxBodyY - firstPageStartY - headerH) / rowH));
  const rowsNextPage = Math.max(1, Math.floor((maxBodyY - nextPageStartY - headerH) / rowH));

  // Paginate rows
  const pagesData = [];
  if (allRenderRows.length === 0) {
    pagesData.push([]);
  } else {
    pagesData.push(allRenderRows.slice(0, rowsFirstPage));
    let idx = rowsFirstPage;
    while (idx < allRenderRows.length) {
      pagesData.push(allRenderRows.slice(idx, idx + rowsNextPage));
      idx += rowsNextPage;
    }
  }

  const pageStreams = pagesData.map((pageRows, pageIdx) => {
    const ops = [];
    const py = (topY) => (H - topY).toFixed(2);
    const fillRect = (x, topY, w, h, hex) => {
      ops.push(`${rgbHex(hex)} rg ${x.toFixed(2)} ${(H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    };
    const strokeRect = (x, topY, w, h, hex, lw = 0.6) => {
      ops.push(`${lw} w ${rgbHex(hex)} RG ${x.toFixed(2)} ${(H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    };
    const line = (x1, y1, x2, y2, hex, lw = 0.5) => {
      ops.push(`${lw} w ${rgbHex(hex)} RG ${x1.toFixed(2)} ${py(y1)} m ${x2.toFixed(2)} ${py(y2)} l S`);
    };
    const text = (str, x, topY, size, { bold = false, color = '#111827', align = 'left' } = {}) => {
      const clean = String(str ?? '').replace(/₹/g, 'Rs. ').replace(/[–—]/g, '-').replace(/·/g, '|').replace(/[^\x20-\x7E]/g, ' ');
      let dx = x;
      if (align === 'right') dx = x - approxTextW(clean, size, bold);
      else if (align === 'center') dx = x - approxTextW(clean, size, bold) / 2;
      ops.push(`BT ${bold ? '/F2' : '/F1'} ${size} Tf ${rgbHex(color)} rg ${dx.toFixed(2)} ${py(topY)} Td (${pdfEscape(clean)}) Tj ET`);
    };

    let y = M;
    if (pageIdx === 0) {
      fillRect(M, y, CW, bannerH, accentHex);
      text(fitPdfText(dataset.report.title.toUpperCase(), CW - 190, 13, true), M + 12, y + 20, 13, { bold: true, color: '#FFFFFF' });
      text(fitPdfText(`${dataset.company_name}  |  Simple HR Custom Report`, CW - 190, 8.8, false), M + 12, y + 36, 8.8, { color: '#E2E8F0' });
      text(`PERIOD: ${dataset.period_label}`, M + CW - 12, y + 19, 9.5, { bold: true, color: '#FFFFFF', align: 'right' });
      text(`${dataset.row_count} rows  |  ${cols.length} columns`, M + CW - 12, y + 35, 8.5, { color: '#E2E8F0', align: 'right' });
      y += bannerH + 6;

      fillRect(M, y, CW, filterBarH, '#F8FAFC');
      strokeRect(M, y, CW, filterBarH, '#CBD5E1', 0.5);
      const filterStr = `Branch: ${dataset.filters.branch}  |  Dept: ${dataset.filters.department}  |  Status: ${dataset.filters.status}${dataset.filters.search ? `  |  Search: "${dataset.filters.search}"` : ''}`;
      text(fitPdfText(filterStr, CW - 16, 7.8, false), M + 8, y + 12, 7.8, { color: '#475569' });
      y += filterBarH + 8;
    } else {
      text(`${dataset.company_name} — ${dataset.report.title} (${dataset.period_label})`, M, y + 12, 9, { bold: true, color: accentHex });
      line(M, y + 18, M + CW, y + 18, '#CBD5E1', 0.6);
      y = nextPageStartY;
    }

    // Table header
    fillRect(M, y, CW, headerH, '#1E293B');
    let cx = M;
    cols.forEach((c, ci) => {
      const cw = colWidths[ci];
      const isNum = c.type === 'money' || c.type === 'number';
      const lbl = fitPdfText(c.label, cw - 6, headFontSize, true);
      text(lbl, isNum ? (cx + cw - 4) : (cx + 4), y + 14, headFontSize, { bold: true, color: '#FFFFFF', align: isNum ? 'right' : 'left' });
      cx += cw;
    });
    y += headerH;

    if (pageRows.length === 0) {
      fillRect(M, y, CW, 28, '#FFFFFF');
      strokeRect(M, y, CW, 28, '#E2E8F0', 0.5);
      text('No records match the selected filters.', M + CW / 2, y + 17, 9, { color: '#64748B', align: 'center' });
    } else {
      pageRows.forEach((entry, rIdx) => {
        const bg = entry.isTotal ? '#ECFDF5' : (rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF');
        fillRect(M, y, CW, rowH, bg);
        line(M, y + rowH, M + CW, y + rowH, entry.isTotal ? accentHex : '#E2E8F0', entry.isTotal ? 0.9 : 0.4);
        let rx = M;
        cols.forEach((c, ci) => {
          const cw = colWidths[ci];
          const isNum = c.type === 'money' || c.type === 'number';
          let rawVal = entry.data[c.key];
          let strVal = '';
          if (rawVal === null || rawVal === undefined || rawVal === '') strVal = '';
          else if (c.type === 'money' && typeof rawVal === 'number') strVal = fmtRsPdf(rawVal);
          else strVal = String(rawVal);
          const fitted = fitPdfText(strVal, cw - 6, fontSize, entry.isTotal);
          text(fitted, isNum ? (rx + cw - 4) : (rx + 4), y + rowH - 5, fontSize, {
            bold: entry.isTotal || ci === 0,
            color: entry.isTotal ? accentHex : '#0F172A',
            align: isNum ? 'right' : 'left'
          });
          rx += cw;
        });
        y += rowH;
      });
    }

    // Outer table border
    strokeRect(M, (pageIdx === 0 ? firstPageStartY : nextPageStartY), CW, Math.max(headerH + 28, y - (pageIdx === 0 ? firstPageStartY : nextPageStartY)), '#CBD5E1', 0.6);

    // Page footer
    const today = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    text(`Generated by Simple HR on ${today}  |  ${dataset.company_name}`, M, H - M + 6, 7.5, { color: '#64748B' });
    text(`Page ${pageIdx + 1} of ${pagesData.length}`, M + CW, H - M + 6, 7.5, { bold: true, color: '#475569', align: 'right' });

    return ops.join('\n');
  });

  // Assemble multi-page PDF 1.4
  // Objects: 1=Catalog, 2=Pages, 3=Helvetica, 4=Helvetica-Bold, then pairs of (Page, Content)
  const objects = [];
  const pageObjIds = [];
  for (let i = 0; i < pageStreams.length; i++) {
    pageObjIds.push(5 + i * 2);
  }
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');

  pageStreams.forEach((stream, idx) => {
    const pageId = 5 + idx * 2;
    const contentId = pageId + 1;
    const streamLen = Buffer.byteLength(stream, 'utf8');
    objects.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
    objects.push(`${contentId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}\nendstream\nendobj\n`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

// ---------- Format 4: Structured JSON (.json) ----------
function exportReportJson(dataset) {
  return Buffer.from(JSON.stringify({
    software: 'Simple HR v3.7 Final Build',
    company: dataset.company_name,
    report_id: dataset.report.id,
    report_title: dataset.report.title,
    period_mode: dataset.period_mode,
    period: dataset.period_label,
    months_included: dataset.months_included || [],
    filters: dataset.filters,
    generated_at: dataset.generated_at,
    row_count: dataset.row_count,
    columns: dataset.columns.map((c) => ({ key: c.key, label: c.label, type: c.type })),
    totals: dataset.totals,
    rows: dataset.rows
  }, null, 2), 'utf8');
}

module.exports = {
  PERIOD_MODES,
  REPORT_CATALOG,
  getReportCatalog,
  buildReportDataset,
  exportReportXlsx,
  exportReportCsv,
  exportReportPdf,
  exportReportJson
};
