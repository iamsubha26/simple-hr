'use strict';

// Canonical Single-Source-of-Truth Payroll Math Engine (UMD: Node.js + Browser)
// Zero dependencies. Shared verbatim by backend (statutory_engine.js / server.js)
// and frontend (/payroll_math.js -> window.SimpleHRMath) to eliminate math drift.

(function initPayrollMath(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SimpleHRMath = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function createPayrollMath() {
  const OFFICIAL_WB_PTAX_SLABS = [
    { min: 0, max: 10000, amount: 0 },
    { min: 10001, max: 15000, amount: 110 },
    { min: 15001, max: 25000, amount: 130 },
    { min: 25001, max: 40000, amount: 150 },
    { min: 40001, max: 99999999, amount: 200 }
  ];

  function roundMoney(v, mode = 'nearest_rupee') {
    const n = Number(v) || 0;
    if (mode === 'ceil') return Math.ceil(n);
    if (mode === 'floor') return Math.floor(n);
    if (mode === 'exact_paise') return Math.round(n * 100) / 100;
    return Math.round(n);
  }

  function calcPTax(grossEarned, slabs = OFFICIAL_WB_PTAX_SLABS) {
    const g = Math.round(Number(grossEarned) || 0);
    const list = Array.isArray(slabs) && slabs.length ? slabs : OFFICIAL_WB_PTAX_SLABS;
    for (const s of list) {
      if (g >= Number(s.min) && g <= Number(s.max)) {
        return Number(s.amount) || 0;
      }
    }
    return 0;
  }

  function getBranchRule(branchName, policies = {}) {
    return (policies.branches || []).find((b) => b.name === branchName) || {
      extra_work_cap: 2,
      cap_enabled: true,
      sales_time: '09:40',
      service_time: '09:45'
    };
  }

  function getSalaryMode(rec, emp, policies = {}) {
    return rec?.salary_mode || emp?.salary_mode || policies.default_salary_mode || 'gross';
  }

  function getStatutoryForGross(gross, emp, policies = {}) {
    const p = policies || {};
    const basicRatio = Number(p.pf_basic_ratio ?? 0.5);
    const pfBase = emp?.basic_fixed > 0 ? Number(emp.basic_fixed) : (gross * basicRatio);
    const esiWages = emp?.esi_wages_fixed > 0 ? Math.min(Number(emp.esi_wages_fixed), gross) : gross;

    const pf_emp = emp?.pf_enabled ? Math.round(pfBase * Number(p.pf_employee_rate ?? 0.12)) : 0;
    const pf_com = emp?.pf_enabled ? Math.round(pfBase * Number(p.pf_employer_rate ?? 0.12)) : 0;
    const esi_emp = emp?.esi_enabled ? Math.ceil(esiWages * Number(p.esi_employee_rate ?? 0.0075)) : 0;
    const esi_com = emp?.esi_enabled ? Math.ceil(gross * Number(p.esi_employer_rate ?? 0.0325)) : 0;
    const ptax = emp?.ptax_enabled ? calcPTax(gross, p.ptax_slabs) : 0;

    return {
      pf_emp,
      pf_com,
      esi_emp,
      esi_com,
      ptax,
      total_ctc: gross + pf_com + esi_com,
      net_pay: gross - pf_emp - esi_emp - ptax
    };
  }

  // Reverse-calculates Gross, PF (Emp+Org), ESI (Emp+Org), P.Tax & Net so Total CTC NEVER exceeds targetCtc band.
  function solveReverseCTC(targetCtc, emp, policies = {}) {
    const p = policies || {};
    const mode = p.rounding_mode || 'nearest_rupee';
    const cap = Math.max(0, roundMoney(targetCtc, mode));
    if (cap === 0) {
      return { gross: 0, pf_emp: 0, pf_com: 0, esi_emp: 0, esi_com: 0, ptax: 0, net_pay: 0, total_ctc: 0 };
    }
    const basicRatio = Number(p.pf_basic_ratio ?? 0.5);
    const pfComRate = emp?.pf_enabled && !(emp?.basic_fixed > 0) ? Number(p.pf_employer_rate ?? 0.12) * basicRatio : 0;
    const fixedPfCom = emp?.pf_enabled && emp?.basic_fixed > 0 ? Math.round(Number(emp.basic_fixed) * Number(p.pf_employer_rate ?? 0.12)) : 0;
    const esiComRate = emp?.esi_enabled ? Number(p.esi_employer_rate ?? 0.0325) : 0;

    let gross = Math.max(0, Math.floor((cap - fixedPfCom) / (1 + pfComRate + esiComRate)));
    let st = getStatutoryForGross(gross, emp, p);

    let guard = 0;
    while (guard < 60) {
      const next = getStatutoryForGross(gross + 1, emp, p);
      if (next.total_ctc <= cap) {
        gross += 1;
        st = next;
      } else {
        break;
      }
      guard += 1;
    }
    guard = 0;
    while (st.total_ctc > cap && gross > 0 && guard < 60) {
      gross -= 1;
      st = getStatutoryForGross(gross, emp, p);
      guard += 1;
    }

    return { gross, ...st };
  }

  function recalcRecord(rec, mobj, emp, policies = {}, useCustomRules = true) {
    const p = policies || {};
    const rMode = p.rounding_mode || 'nearest_rupee';
    const calDays = Number(mobj.calendar_days) || 30;
    const targetDays = Number(mobj.target_days) || (calDays === 31 ? 27 : 26);
    const brRule = getBranchRule(rec.branch, p);
    const mode = getSalaryMode(rec, emp, p);
    rec.salary_mode = mode;

    if (useCustomRules) {
      let rawDelta = (Number(rec.present_from_system) || 0) + (Number(rec.cl_used) || 0) - targetDays;
      if (brRule.cap_enabled && rawDelta > Number(brRule.extra_work_cap)) {
        rawDelta = Number(brRule.extra_work_cap);
      }
      rec.attendance_delta = Math.round(rawDelta * 100) / 100;
    }

    rec.payable_days = Math.max(0, Math.round(((calDays + Number(rec.attendance_delta || 0)) - Number(rec.late_deduction_days || 0)) * 100) / 100);

    if (mode === 'ctc_reverse') {
      const fixedBand = Number(rec.base_gross) || 0;
      const extraDays = Math.max(0, Math.round((rec.payable_days - calDays) * 100) / 100);
      const basisDays = p.extra_day_basis === 'target_days' ? targetDays : calDays;

      const bandTargetCtc = extraDays > 0
        ? fixedBand
        : roundMoney((fixedBand / calDays) * rec.payable_days, rMode);

      const rev = solveReverseCTC(bandTargetCtc, emp, p);
      const extraDayPay = extraDays > 0 ? roundMoney((fixedBand / basisDays) * extraDays, rMode) : 0;

      rec.extra_days_count = extraDays;
      rec.extra_day_pay = extraDayPay;
      rec.gross_on_attendance = rev.gross;
      rec.pf_deduction = rev.pf_emp;
      rec.com_pf = rev.pf_com;
      rec.esi_deduction = rev.esi_emp;
      rec.com_esi = rev.esi_com;
      rec.ptax_deduction = rev.ptax;
      rec.net_pay = roundMoney(rev.net_pay, rMode);

      const otherExtras = Number(rec.inc_25_26 || 0) + Number(rec.inc_26_27 || 0) + Number(rec.extra_h || 0) + Number(rec.extra_cl || 0);
      rec.in_hand_bank = roundMoney(rec.net_pay + extraDayPay + otherExtras - Number(rec.advance_deduction || 0), rMode);
      rec.total_company_cost = roundMoney(rev.total_ctc + extraDayPay + otherExtras, rMode);
      return rec;
    }

    // Standard Gross (Excel Mode)
    rec.extra_days_count = 0;
    rec.extra_day_pay = 0;
    const dailyRate = (Number(rec.base_gross) || 0) / calDays;
    rec.gross_on_attendance = roundMoney(dailyRate * rec.payable_days, rMode);

    const st = getStatutoryForGross(rec.gross_on_attendance, emp, p);
    rec.esi_deduction = st.esi_emp;
    rec.com_esi = st.esi_com;
    rec.pf_deduction = st.pf_emp;
    rec.com_pf = st.pf_com;
    rec.ptax_deduction = st.ptax;
    rec.net_pay = roundMoney(st.net_pay, rMode);

    const otherExtras = Number(rec.inc_25_26 || 0) + Number(rec.inc_26_27 || 0) + Number(rec.extra_h || 0) + Number(rec.extra_cl || 0);
    rec.in_hand_bank = roundMoney(rec.net_pay + otherExtras - Number(rec.advance_deduction || 0), rMode);
    rec.total_company_cost = roundMoney(rec.gross_on_attendance + Number(rec.com_pf || 0) + Number(rec.com_esi || 0) + otherExtras, rMode);
    return rec;
  }

  return {
    OFFICIAL_WB_PTAX_SLABS,
    roundMoney,
    calcPTax,
    getBranchRule,
    getSalaryMode,
    getStatutoryForGross,
    solveReverseCTC,
    recalcRecord
  };
});
