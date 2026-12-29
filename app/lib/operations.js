'use strict';

// Phase 4 Operational Automation Engine:
// - ZKTeco / eSSL Biometric Importer (attlog.dat + CSV mapper, dedup, 3-min double-tap debounce, missed-punch queue)
// - Pre-Run Payroll Anomaly & Compliance Checklist
// - Bank Payout UTR Reconciliation Matcher (Bidirectional Claimed-ID Set)
// - Statutory Compliance Deadline Alerts

const { decryptEmployeePII } = require('./security');
const { checkLabourCodeWageFloor, addWorkingDays } = require('./statutory_engine');
const { isValidIfsc } = require('./exporters');

// 1. ZKTeco / eSSL Biometric Parser (attlog.dat tab-separated OR generic CSV)
function parseBiometricUpload({ rawText, format = 'auto', debounceMinutes = 3, branchShiftMap = {} }) {
  const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rawPunches = [];
  const parseErrors = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip CSV header if present
    if (i === 0 && /emp|code|pin|timestamp|date|time/i.test(line) && !/\d{4}-\d{2}-\d{2}/.test(line)) continue;

    let parts;
    if (format === 'attlog' || (format === 'auto' && line.includes('\t'))) {
      parts = line.split('\t').map((s) => s.trim());
    } else {
      parts = line.split(',').map((s) => s.replace(/^"|"$/g, '').trim());
    }

    if (parts.length < 2) {
      parseErrors.push({ line: i + 1, raw: line, error: 'Too few columns' });
      continue;
    }

    const pin = parts[0];
    let tsStr = parts[1];
    // Handle separate Date + Time columns in CSV
    if (/^\d{4}-\d{2}-\d{2}$/.test(tsStr) && parts[2] && /^\d{1,2}:\d{2}/.test(parts[2])) {
      tsStr = `${tsStr} ${parts[2]}`;
    }
    const isoTs = tsStr.replace(' ', 'T');
    const dt = new Date(isoTs);
    if (Number.isNaN(dt.getTime())) {
      parseErrors.push({ line: i + 1, raw: line, error: `Invalid timestamp: ${tsStr}` });
      continue;
    }

    rawPunches.push({
      pin,
      ts: dt.toISOString(),
      epochMs: dt.getTime(),
      date: tsStr.slice(0, 10),
      time: tsStr.slice(11, 16) || dt.toISOString().slice(11, 16),
      device_id: parts[2] && !/^\d{1,2}:\d{2}/.test(parts[2]) ? parts[2] : 'ZK-01',
      in_out_mode: Number(parts[3] || 0)
    });
  }

  // Deduplicate exact (pin, device_id, ts)
  const seen = new Set();
  const deduped = [];
  let exactDupes = 0;
  for (const p of rawPunches) {
    const key = `${p.pin}|${p.device_id}|${p.ts}`;
    if (seen.has(key)) {
      exactDupes += 1;
      continue;
    }
    seen.add(key);
    deduped.push(p);
  }

  // Sort by pin + time and apply 3-minute double-tap debounce
  deduped.sort((a, b) => a.pin.localeCompare(b.pin) || a.epochMs - b.epochMs);
  const debounced = [];
  let bounced = 0;
  const debounceMs = Math.max(1, Number(debounceMinutes) || 3) * 60 * 1000;
  for (const p of debounced.length ? deduped : deduped) {
    const prev = debounced[debounced.length - 1];
    if (prev && prev.pin === p.pin && prev.date === p.date && (p.epochMs - prev.epochMs) <= debounceMs) {
      bounced += 1;
      continue;
    }
    debounced.push(p);
  }

  // Pair First-In / Last-Out per (pin, date) & detect missed punches
  const byPinDate = new Map();
  for (const p of debounced) {
    const k = `${p.pin}|${p.date}`;
    if (!byPinDate.has(k)) byPinDate.set(k, []);
    byPinDate.get(k).push(p);
  }

  const dailySummary = [];
  const anomalies = [];
  const empMonthly = {};

  for (const [key, list] of byPinDate.entries()) {
    const [pin, date] = key.split('|');
    const first = list[0];
    const last = list[list.length - 1];
    const singlePunch = list.length === 1;
    const workedHours = singlePunch ? 0 : Math.round(((last.epochMs - first.epochMs) / 3600000) * 100) / 100;

    if (singlePunch) {
      anomalies.push({ pin, date, punch_time: first.time, issue: 'Single punch (Missing Out or In)' });
    }
    dailySummary.push({
      pin,
      date,
      in_time: first.time,
      out_time: singlePunch ? null : last.time,
      punches: list.length,
      worked_hours: workedHours,
      status: singlePunch ? 'missed_punch' : (workedHours < 4.5 ? 'half_day' : 'present')
    });

    empMonthly[pin] = empMonthly[pin] || { pin, present_days: 0, half_days: 0, missed_punches: 0, late_count: 0 };
    if (singlePunch) {
      empMonthly[pin].missed_punches += 1;
      empMonthly[pin].present_days += 0.5;
    } else if (workedHours < 4.5) {
      empMonthly[pin].half_days += 1;
      empMonthly[pin].present_days += 0.5;
    } else {
      empMonthly[pin].present_days += 1;
    }
    // Check late against shift time (default 10:10 with grace)
    const shiftGrace = branchShiftMap[pin] || '10:10';
    if (first.time > shiftGrace) empMonthly[pin].late_count += 1;
  }

  return {
    ok: true,
    stats: {
      raw_lines: rawPunches.length,
      exact_duplicates_removed: exactDupes,
      double_taps_debounced: bounced,
      clean_punches: debounced.length,
      employee_days: dailySummary.length,
      missed_punch_anomalies: anomalies.length,
      parse_errors: parseErrors.length
    },
    employee_summary: Object.values(empMonthly),
    daily_summary: dailySummary.slice(0, 200),
    anomalies,
    parse_errors: parseErrors.slice(0, 25)
  };
}

// 2. Pre-Run Payroll Anomaly & Compliance Checklist
function runPrePayrollChecklist(store, ym) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));

  // Find previous month for MoM >20% net variance detection
  const months = Object.keys(store.payroll_months || {}).sort();
  const idx = months.indexOf(ym);
  const prevMonth = idx > 0 ? store.payroll_months[months[idx - 1]] : null;
  const prevRecMap = new Map(((prevMonth && prevMonth.records) || []).map((r) => [r.employee_id, r]));

  const checks = [];
  const blockers = [];
  const warnings = [];

  for (const r of (mobj.records || [])) {
    const e = empMap.get(r.employee_id) || {};
    const net = Number(r.in_hand_bank || 0);
    if (net <= 0) {
      blockers.push({ type: 'zero_or_neg_net', emp: e.name || r.employee_id, code: e.code, detail: `Net pay is ₹${net}` });
    }
    if (r.payment_status !== 'hold' && (!e.bank_account || !isValidIfsc(e.ifsc))) {
      warnings.push({ type: 'bank_ifsc', emp: e.name || r.employee_id, code: e.code, detail: 'Missing Bank A/C or invalid 11-char IFSC' });
    }
    if (e.pf_enabled && String(e.uan || '').replace(/\D/g, '').length !== 12) {
      warnings.push({ type: 'missing_uan', emp: e.name || r.employee_id, code: e.code, detail: 'PF active but 12-digit UAN missing' });
    }
    if (e.esi_enabled && String(e.esic_ip || '').replace(/\D/g, '').length !== 10) {
      warnings.push({ type: 'missing_esic', emp: e.name || r.employee_id, code: e.code, detail: 'ESI active but 10-digit ESIC IP missing' });
    }
    // 50% Labour Code Wage-Floor check
    const basicRatio = Number(store.policies?.pf_basic_ratio ?? 0.5);
    const basic = e.basic_fixed > 0 ? Number(e.basic_fixed) : Math.round(Number(r.gross_on_attendance || 0) * basicRatio);
    const wf = checkLabourCodeWageFloor(r.gross_on_attendance, basic);
    if (!wf.compliant) {
      warnings.push({ type: 'wage_floor_50pct', emp: e.name || r.employee_id, code: e.code, detail: `Basic+DA is ${wf.ratio_pct}% (< 50% Labour Code floor)` });
    }
    // MoM >20% net variance check
    const prev = prevRecMap.get(r.employee_id);
    if (prev && Number(prev.in_hand_bank) > 0) {
      const diffPct = Math.abs(net - Number(prev.in_hand_bank)) / Number(prev.in_hand_bank);
      if (diffPct > 0.20) {
        warnings.push({
          type: 'mom_variance',
          emp: e.name || r.employee_id,
          code: e.code,
          detail: `Net changed ${Math.round(diffPct * 100)}% vs ${months[idx - 1]} (₹${Math.round(prev.in_hand_bank)} -> ₹${Math.round(net)})`
        });
      }
    }
  }

  // Pending leaves in this month
  const pendingLeaves = (store.leaves || []).filter((l) => l.status === 'pending' && String(l.from_date || '').startsWith(ym));
  if (pendingLeaves.length > 0) {
    warnings.push({ type: 'pending_leaves', emp: `${pendingLeaves.length} leave(s)`, code: ym, detail: 'Unapproved leave requests exist in this month' });
  }

  // Left employees with 2-working-day FnF pending
  const pendingFnf = (store.employees || []).filter((e) => {
    if (e.status !== 'left' || !e.dol) return false;
    const settled = (store.fnf_settlements || []).some((f) => f.employee_id === e.id && f.status === 'paid');
    return !settled;
  });

  checks.push({ id: 'net_positive', label: 'No zero or negative Net Pay rows', passed: blockers.length === 0, count: blockers.length });
  checks.push({ id: 'bank_ready', label: 'Bank Account & 11-char IFSC verified', passed: warnings.filter((w) => w.type === 'bank_ifsc').length === 0, count: warnings.filter((w) => w.type === 'bank_ifsc').length });
  checks.push({ id: 'wage_floor', label: '50% Labour Code Wage-Floor compliant', passed: warnings.filter((w) => w.type === 'wage_floor_50pct').length === 0, count: warnings.filter((w) => w.type === 'wage_floor_50pct').length });
  checks.push({ id: 'mom_check', label: 'MoM Net Variance <= 20% reviewed', passed: warnings.filter((w) => w.type === 'mom_variance').length === 0, count: warnings.filter((w) => w.type === 'mom_variance').length });
  checks.push({ id: 'leaves_clear', label: 'All leave requests approved/rejected', passed: pendingLeaves.length === 0, count: pendingLeaves.length });
  checks.push({ id: 'fnf_clear', label: '2-Working-Day FnF settlements tracked', passed: pendingFnf.length === 0, count: pendingFnf.length });

  return {
    ok: true,
    month: ym,
    ready_to_lock: blockers.length === 0,
    blockers,
    warnings,
    checks,
    pending_fnf_count: pendingFnf.length
  };
}

// 3. Bank Payout Confirmation CSV Reconciliation Matcher (Bidirectional Claimed-ID Set)
function reconcileBankConfirmationCsv(store, ym, csvText) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
  const lines = String(csvText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return { ok: false, error: 'CSV must contain a header and at least one payout row' };

  const headers = lines[0].split(',').map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());
  const idxAcc = headers.findIndex((h) => /account|acc/.test(h));
  const idxAmt = headers.findIndex((h) => /amount|amt|inr/.test(h));
  const idxUtr = headers.findIndex((h) => /utr|ref|txn|transaction/.test(h));
  const idxCode = headers.findIndex((h) => /code|emp/.test(h));

  const claimedEmpIds = new Set();
  const matched = [];
  const unmatchedBankRows = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').replace(/^'/, '').trim());
    const acc = idxAcc >= 0 ? cols[idxAcc] : '';
    const amt = idxAmt >= 0 ? Math.round(Number(cols[idxAmt].replace(/[^0-9.-]/g, '')) || 0) : 0;
    const utr = idxUtr >= 0 ? cols[idxUtr] : `UTR-${ym}-${i}`;
    const code = idxCode >= 0 ? cols[idxCode] : '';

    let hitRec = null;
    for (const r of (mobj.records || [])) {
      if (claimedEmpIds.has(r.employee_id)) continue;
      const e = empMap.get(r.employee_id) || {};
      const recAmt = Math.round(Number(r.in_hand_bank || 0));
      const accMatch = acc && e.bank_account && String(e.bank_account).endsWith(acc.slice(-6));
      const codeMatch = code && e.code && e.code.toLowerCase() === code.toLowerCase();
      if ((accMatch || codeMatch) && Math.abs(recAmt - amt) <= 1) {
        hitRec = r;
        break;
      }
    }

    if (hitRec) {
      claimedEmpIds.add(hitRec.employee_id);
      hitRec.utr_number = utr;
      hitRec.payment_status = 'paid';
      const e = empMap.get(hitRec.employee_id) || {};
      matched.push({ employee_id: hitRec.employee_id, code: e.code, name: e.name, amount: amt, utr });
    } else {
      unmatchedBankRows.push({ row: i + 1, account: acc, code, amount: amt, utr });
    }
  }

  const unmatchedPayroll = (mobj.records || [])
    .filter((r) => !claimedEmpIds.has(r.employee_id) && Number(r.in_hand_bank || 0) > 0 && r.payment_status !== 'hold')
    .map((r) => {
      const e = empMap.get(r.employee_id) || {};
      return { employee_id: r.employee_id, code: e.code, name: e.name, expected_amount: Math.round(Number(r.in_hand_bank || 0)) };
    });

  return {
    ok: true,
    matched_count: matched.length,
    unmatched_bank_count: unmatchedBankRows.length,
    unmatched_payroll_count: unmatchedPayroll.length,
    matched,
    unmatched_bank_rows: unmatchedBankRows,
    unmatched_payroll: unmatchedPayroll
  };
}

// 4. Statutory Deadline & 2-Working-Day FnF Countdown Alerts
function getStatutoryAlerts(store, todayIso = new Date().toISOString().slice(0, 10)) {
  const [y, m, d] = todayIso.split('-').map(Number);
  const alerts = [];
  const nextMonth = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const daysUntil = (targetIso) => Math.ceil((new Date(`${targetIso}T00:00:00`) - new Date(`${todayIso}T00:00:00`)) / 86400000);

  const deadlines = [
    { id: 'tds', title: 'TDS Deposit (Sec 392)', date: `${d <= 7 ? `${y}-${String(m).padStart(2, '0')}` : nextMonth}-07`, statute: 'Income-tax Act, 2025' },
    { id: 'epf', title: 'EPFO ECR v2 Challan', date: `${d <= 15 ? `${y}-${String(m).padStart(2, '0')}` : nextMonth}-15`, statute: 'EPF & MP Act (₹25k cap)' },
    { id: 'esi', title: 'ESIC MC Return & Payment', date: `${d <= 15 ? `${y}-${String(m).padStart(2, '0')}` : nextMonth}-15`, statute: 'ESIC Act (6m lock)' },
    { id: 'ptax', title: 'West Bengal P.Tax Form III', date: `${d <= 21 ? `${y}-${String(m).padStart(2, '0')}` : nextMonth}-21`, statute: 'WB P.Tax Rules (1%/mo penalty)' }
  ];

  for (const dl of deadlines) {
    const rem = daysUntil(dl.date);
    alerts.push({
      ...dl,
      days_remaining: rem,
      severity: rem <= 3 ? 'risk' : (rem <= 7 ? 'warn' : 'info')
    });
  }

  // Check 2-working-day FnF alerts for Left staff
  for (const e of (store.employees || [])) {
    if (e.status === 'left' && e.dol) {
      const settled = (store.fnf_settlements || []).some((f) => f.employee_id === e.id && f.status === 'paid');
      if (!settled) {
        const due = addWorkingDays(e.dol, 2);
        const rem = daysUntil(due);
        alerts.push({
          id: `fnf-${e.id}`,
          title: `FnF Due: ${e.name} (${e.code})`,
          date: due,
          statute: 'Sec 17(2) Code on Wages (2 working days)',
          days_remaining: rem,
          severity: rem <= 0 ? 'risk' : 'warn'
        });
      }
    }
  }

  return alerts.sort((a, b) => a.days_remaining - b.days_remaining);
}

module.exports = {
  parseBiometricUpload,
  runPrePayrollChecklist,
  reconcileBankConfirmationCsv,
  getStatutoryAlerts
};
