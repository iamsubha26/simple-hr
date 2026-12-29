'use strict';

// 2025-2026 Indian Statutory Payroll Engine (Exact Paise/Rupee Arithmetic)
// Covers: Four New Labour Codes (50% Wage Rule, 2-Day FnF), EPFO Dual Ceiling (₹15k -> ₹25k on 17 Sep 2026),
// ESIC 6-Month Lock (₹21k / ₹25k PwD, Ceil rounding), WB P.Tax Form III, Income-tax Act 2025 (Sec 392 / Form 130 / 138),
// Gratuity & Statutory Bonus, and Reverse CTC Band + Extra Day Pay.

const OFFICIAL_WB_PTAX_SLABS = [
  { min: 0, max: 10000, amount: 0 },
  { min: 10001, max: 15000, amount: 110 },
  { min: 15001, max: 25000, amount: 130 },
  { min: 25001, max: 40000, amount: 150 },
  { min: 40001, max: 99999999, amount: 200 }
];

function toPaise(val) {
  return Math.round((Number(val) || 0) * 100);
}

function fromPaise(p) {
  return Math.round(p) / 100;
}

function roundMoney(val, mode = 'nearest_rupee') {
  const n = Number(val) || 0;
  if (mode === 'ceil') return Math.ceil(n);
  if (mode === 'floor') return Math.floor(n);
  if (mode === 'exact_paise') return Math.round(n * 100) / 100;
  return Math.round(n);
}

// Effective-dated EPFO statutory rules (S.O. 5109(E): ₹15,000 <= 16 Sep 2026; ₹25,000 >= 17 Sep 2026)
function getEpfoRuleForMonth(ym = '2026-11') {
  const isPostHike = String(ym || '2026-11') >= '2026-09';
  if (isPostHike) {
    return {
      effective_label: 'S.O. 5109(E) >= 17 Sep 2026',
      wage_ceiling: 25000,
      emp_rate: 0.12,
      org_total_rate: 0.12,
      eps_rate: 0.0833,
      eps_cap: 2083,
      edli_rate: 0.005,
      edli_cap: 125,
      admin_rate: 0.005,
      admin_min: 500
    };
  }
  return {
    effective_label: 'Legacy <= 16 Sep 2026',
    wage_ceiling: 15000,
    emp_rate: 0.12,
    org_total_rate: 0.12,
    eps_rate: 0.0833,
    eps_cap: 1250,
    edli_rate: 0.005,
    edli_cap: 75,
    admin_rate: 0.005,
    admin_min: 500
  };
}

// Exact EPF / EPS / EPF-Diff / EDLI split
function computeEpfoBreakdown(epfWages, ym = '2026-11', enabled = true, customCeiling = null) {
  if (!enabled || epfWages <= 0) {
    return { epf_wages: 0, eps_wages: 0, edli_wages: 0, epf_emp: 0, eps_org: 0, epf_diff_org: 0, epf_org_total: 0, edli_org: 0, ceiling_used: 0 };
  }
  const rule = getEpfoRuleForMonth(ym);
  const ceiling = customCeiling > 0 ? Number(customCeiling) : rule.wage_ceiling;
  const cappedWages = Math.min(Math.round(epfWages), ceiling);
  const epf_emp = Math.round(cappedWages * rule.emp_rate);
  const epf_org_total = Math.round(cappedWages * rule.org_total_rate);
  const eps_org = Math.min(rule.eps_cap, Math.round(cappedWages * rule.eps_rate));
  const epf_diff_org = Math.max(0, epf_org_total - eps_org);
  const edli_org = Math.min(rule.edli_cap, Math.round(cappedWages * rule.edli_rate));
  return {
    epf_wages: cappedWages,
    eps_wages: cappedWages,
    edli_wages: cappedWages,
    epf_emp,
    eps_org,
    epf_diff_org,
    epf_org_total,
    edli_org,
    ceiling_used: ceiling
  };
}

// ESIC 6-Month Contribution Period Lock (Apr-Sep / Oct-Mar) + Contractual Gross check
function getEsicContributionPeriod(ym = '2026-11') {
  const [y, m] = String(ym).split('-').map(Number);
  if (m >= 4 && m <= 9) return `${y}-H1 (Apr-Sep)`;
  const startY = m >= 10 ? y : y - 1;
  return `${startY}-H2 (Oct-Mar)`;
}

function checkEsicEligibility(emp, contractualGross, ym = '2026-11') {
  const ceiling = emp?.is_pwd ? 25000 : 21000;
  const period = getEsicContributionPeriod(ym);
  if (!emp?.esi_enabled) return { eligible: false, ceiling, period, locked_in_period: false };
  if (Number(contractualGross) <= ceiling) {
    return { eligible: true, ceiling, period, locked_in_period: false };
  }
  // If employee was covered in the current 6-month period, ESIC lock keeps them covered until period end
  if (emp.esi_period_locked === period) {
    return { eligible: true, ceiling, period, locked_in_period: true };
  }
  return { eligible: true, ceiling, period, locked_in_period: Number(contractualGross) > ceiling };
}

function computeEsicBreakdown(earnedGross, contractualGross, emp, ym = '2026-11', policies = {}) {
  const elig = checkEsicEligibility(emp, contractualGross, ym);
  if (!elig.eligible || earnedGross <= 0) {
    return { eligible: false, esi_wages: 0, esi_emp: 0, esi_org: 0, ...elig };
  }
  const empRate = Number(policies.esi_employee_rate ?? 0.0075);
  const orgRate = Number(policies.esi_employer_rate ?? 0.0325);
  const esiWages = emp?.esi_wages_fixed > 0 ? Math.min(Number(emp.esi_wages_fixed), earnedGross) : earnedGross;
  // ESIC statutory rule: always round UP to next rupee
  const esi_emp = Math.ceil(esiWages * empRate);
  const esi_org = Math.ceil(earnedGross * orgRate);
  return { eligible: true, esi_wages: Math.round(esiWages), esi_emp, esi_org, ...elig };
}

// West Bengal P.Tax (Form III)
function calcWBPtax(grossEarned, slabs = OFFICIAL_WB_PTAX_SLABS) {
  const g = Math.round(Number(grossEarned) || 0);
  const list = Array.isArray(slabs) && slabs.length ? slabs : OFFICIAL_WB_PTAX_SLABS;
  for (const s of list) {
    if (g >= Number(s.min) && g <= Number(s.max)) return Number(s.amount) || 0;
  }
  return 0;
}

// Four New Labour Codes (21 Nov 2025): 50% Wage-Floor Audit
function checkLabourCodeWageFloor(gross, basicPay, daPay = 0) {
  const g = Math.max(0, Number(gross) || 0);
  if (g === 0) return { compliant: true, basic_da: 0, ratio_pct: 100, required_min: 0, shortfall: 0, statutory_wages: 0 };
  const basicDa = Math.max(0, Number(basicPay || 0) + Number(daPay || 0));
  const requiredMin = Math.ceil(g * 0.5);
  const ratioPct = Math.round((basicDa / g) * 1000) / 10;
  const shortfall = Math.max(0, requiredMin - basicDa);
  return {
    compliant: basicDa >= requiredMin,
    basic_da: basicDa,
    ratio_pct: ratioPct,
    required_min: requiredMin,
    shortfall,
    statutory_wages: Math.max(basicDa, requiredMin)
  };
}

// Income-tax Act, 2025 (effective 1 Apr 2026) — Sec 392(1) TDS Engine
function computeAnnualIncomeTax({ annualGross, regime = 'new', deductions = {} }) {
  const gross = Math.max(0, Math.round(Number(annualGross) || 0));
  const isOld = String(regime || 'new').toLowerCase() === 'old';

  if (!isOld) {
    // New Regime (Default): ₹75,000 Std Ded, 7 slabs, Sec 87A rebate up to ₹60,000 (taxable <= 12L) + Marginal Relief
    const stdDed = Math.min(75000, gross);
    const taxable = Math.max(0, gross - stdDed);
    const slabs = [
      { limit: 400000, rate: 0 },
      { limit: 800000, rate: 0.05 },
      { limit: 1200000, rate: 0.10 },
      { limit: 1600000, rate: 0.15 },
      { limit: 2000000, rate: 0.20 },
      { limit: 2400000, rate: 0.25 },
      { limit: Infinity, rate: 0.30 }
    ];
    let slabTax = 0;
    let prev = 0;
    for (const s of slabs) {
      if (taxable > prev) {
        slabTax += (Math.min(taxable, s.limit) - prev) * s.rate;
        prev = s.limit;
      }
    }
    slabTax = Math.round(slabTax);
    let rebate87A = 0;
    let marginalRelief = 0;
    let taxAfterRebate = slabTax;

    if (taxable <= 1200000) {
      rebate87A = Math.min(60000, slabTax);
      taxAfterRebate = Math.max(0, slabTax - rebate87A);
    } else {
      // Marginal relief: tax before cess cannot exceed (taxable - 12,00,000)
      const excessIncome = taxable - 1200000;
      if (slabTax > excessIncome) {
        marginalRelief = slabTax - excessIncome;
        taxAfterRebate = excessIncome;
      }
    }
    const cess = Math.round(taxAfterRebate * 0.04);
    const totalAnnualTax = taxAfterRebate + cess;
    return {
      regime: 'new',
      act_reference: 'Income-tax Act, 2025 Sec 392(1)',
      annual_gross: gross,
      standard_deduction: stdDed,
      chapter_vi_a: 0,
      taxable_income: taxable,
      slab_tax: slabTax,
      rebate_87a: rebate87A,
      marginal_relief: marginalRelief,
      cess_4pct: cess,
      annual_tax: totalAnnualTax,
      monthly_tds: Math.round(totalAnnualTax / 12)
    };
  }

  // Old Regime: ₹50,000 Std Ded + 80C (max 1.5L) + 80D (max 50k) + HRA + Other
  const stdDed = Math.min(50000, gross);
  const d80c = Math.min(150000, Math.max(0, Number(deductions.sec80c || 0)));
  const d80d = Math.min(50000, Math.max(0, Number(deductions.sec80d || 0)));
  const hraEx = Math.max(0, Number(deductions.hra_exempt || 0));
  const otherDed = Math.max(0, Number(deductions.other || 0));
  const chapterViA = d80c + d80d + hraEx + otherDed;
  const taxable = Math.max(0, gross - stdDed - chapterViA);

  let slabTax = 0;
  if (taxable > 1000000) slabTax += (taxable - 1000000) * 0.30;
  if (taxable > 500000) slabTax += (Math.min(taxable, 1000000) - 500000) * 0.20;
  if (taxable > 250000) slabTax += (Math.min(taxable, 500000) - 250000) * 0.05;
  slabTax = Math.round(slabTax);

  const rebate87A = taxable <= 500000 ? Math.min(12500, slabTax) : 0;
  const taxAfterRebate = Math.max(0, slabTax - rebate87A);
  const cess = Math.round(taxAfterRebate * 0.04);
  const totalAnnualTax = taxAfterRebate + cess;
  return {
    regime: 'old',
    act_reference: 'Income-tax Act, 2025 (Old Regime Option)',
    annual_gross: gross,
    standard_deduction: stdDed,
    chapter_vi_a: chapterViA,
    taxable_income: taxable,
    slab_tax: slabTax,
    rebate_87a: rebate87A,
    marginal_relief: 0,
    cess_4pct: cess,
    annual_tax: totalAnnualTax,
    monthly_tds: Math.round(totalAnnualTax / 12)
  };
}

// Gratuity, Statutory Bonus & 2-Working-Day Full & Final (FnF) Settlement
function addWorkingDays(isoDate, workingDays = 2) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  let added = 0;
  while (added < workingDays) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) added += 1; // skip Sundays (Indian 6-day commercial standard)
  }
  return d.toISOString().slice(0, 10);
}

function computeGratuity({ doj, dol, lastDrawnMonthlyWages, isFixedTerm = false }) {
  if (!doj || !dol) return { eligible: false, years_service: 0, rounded_years: 0, amount: 0, reason: 'Missing DOJ or DOL' };
  const d1 = new Date(`${doj}T00:00:00Z`);
  const d2 = new Date(`${dol}T00:00:00Z`);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 < d1) {
    return { eligible: false, years_service: 0, rounded_years: 0, amount: 0, reason: 'Invalid date range' };
  }
  const totalDays = Math.round((d2 - d1) / 86400000);
  const fullYears = Math.floor(totalDays / 365.25);
  const remDays = totalDays - Math.floor(fullYears * 365.25);
  const eligible = isFixedTerm ? totalDays >= 365 : (fullYears >= 5 || (fullYears === 4 && remDays >= 240));
  const roundedYears = remDays >= 183 ? fullYears + 1 : fullYears;
  if (!eligible) {
    return {
      eligible: false,
      years_service: Math.round((totalDays / 365.25) * 100) / 100,
      rounded_years: roundedYears,
      amount: 0,
      reason: isFixedTerm ? 'Less than 1 year fixed-term service' : 'Less than 4 years 240 days continuous service'
    };
  }
  const raw = Math.round((15 * Number(lastDrawnMonthlyWages || 0) * roundedYears) / 26);
  const capped = Math.min(2000000, raw);
  return {
    eligible: true,
    years_service: Math.round((totalDays / 365.25) * 100) / 100,
    rounded_years: roundedYears,
    amount: capped,
    tax_free_cap: 2000000,
    reason: isFixedTerm ? 'Eligible under Labour Code 1-Year Fixed-Term rule' : 'Eligible under Payment of Gratuity Act'
  };
}

function computeStatutoryBonus({ monthlyWage, monthsWorked = 12, bonusPct = 8.33, wbMinWage = 10500 }) {
  if (Number(monthlyWage) > 21000) return { eligible: false, calc_base: 0, amount: 0, reason: 'Wage exceeds ₹21,000 Payment of Bonus ceiling' };
  const calcBase = Math.max(7000, Number(wbMinWage) || 10500);
  const pct = Math.min(20, Math.max(8.33, Number(bonusPct) || 8.33));
  const amount = Math.round((calcBase * (pct / 100)) * (Math.min(12, Math.max(0, Number(monthsWorked) || 0))));
  return { eligible: true, calc_base: calcBase, bonus_pct: pct, months_worked: monthsWorked, amount };
}

function computeFnfSettlement({ employee, dol, workedDaysInExitMonth = 0, calDaysInExitMonth = 30, pendingRecoveries = 0, bonusPct = 8.33 }) {
  const exitDate = dol || employee.dol || new Date().toISOString().slice(0, 10);
  const dueByDate = addWorkingDays(exitDate, 2); // Sec 17(2) Code on Wages
  const monthlyBase = Number(employee.base_gross || 0);
  const basicWage = employee.basic_fixed > 0 ? Number(employee.basic_fixed) : Math.round(monthlyBase * 0.5);
  const prorataSalary = Math.round((monthlyBase / Math.max(1, calDaysInExitMonth)) * Math.max(0, Number(workedDaysInExitMonth || 0)));
  const clDays = Math.max(0, Number(employee.balance_cl || 0));
  const leaveEncashment = Math.round((monthlyBase / 30) * clDays);
  const gratuity = computeGratuity({
    doj: employee.doj,
    dol: exitDate,
    lastDrawnMonthlyWages: basicWage,
    isFixedTerm: Boolean(employee.is_fixed_term)
  });
  const bonus = computeStatutoryBonus({ monthlyWage: monthlyBase, monthsWorked: 12, bonusPct });
  const recoveries = Math.max(0, Math.round(Number(pendingRecoveries || 0)));
  const netPayable = Math.max(0, prorataSalary + leaveEncashment + gratuity.amount + bonus.amount - recoveries);

  return {
    employee_id: employee.id,
    employee_code: employee.code,
    employee_name: employee.name,
    branch: employee.branch,
    doj: employee.doj,
    last_working_day: exitDate,
    due_by_date: dueByDate,
    prorata_salary: prorataSalary,
    leave_encashment: leaveEncashment,
    leave_days_encashed: clDays,
    gratuity_amount: gratuity.amount,
    gratuity_details: gratuity,
    bonus_amount: bonus.amount,
    bonus_details: bonus,
    recoveries,
    net_payable: netPayable,
    statute_note: 'Sec 17(2) Code on Wages: Unpaid wages payable within 2 working days of LWD'
  };
}

// Reverse CTC Solver (Exact Rupee Band, Respecting 2026 Dual EPF Ceiling & ESIC Ceil)
function solveReverseCTCServer(targetCtc, emp, policies = {}, ym = '2026-11') {
  const cap = Math.max(0, Math.round(Number(targetCtc) || 0));
  if (cap === 0) {
    return { gross: 0, basic: 0, pf_emp: 0, pf_com: 0, eps_org: 0, epf_diff_org: 0, esi_emp: 0, esi_com: 0, ptax: 0, net_pay: 0, total_ctc: 0, wage_floor: checkLabourCodeWageFloor(0, 0) };
  }
  const basicRatio = Math.max(0.5, Number(policies.pf_basic_ratio ?? 0.5));
  const evalGross = (g) => {
    const basic = emp?.basic_fixed > 0 ? Number(emp.basic_fixed) : Math.round(g * basicRatio);
    const epf = computeEpfoBreakdown(basic, ym, Boolean(emp?.pf_enabled));
    const esi = computeEsicBreakdown(g, g, emp, ym, policies);
    const ptax = emp?.ptax_enabled ? calcWBPtax(g, policies.ptax_slabs || OFFICIAL_WB_PTAX_SLABS) : 0;
    const total_ctc = g + epf.epf_org_total + esi.esi_org;
    const net_pay = g - epf.epf_emp - esi.esi_emp - ptax;
    return {
      gross: g,
      basic,
      pf_emp: epf.epf_emp,
      pf_com: epf.epf_org_total,
      eps_org: epf.eps_org,
      epf_diff_org: epf.epf_diff_org,
      esi_emp: esi.esi_emp,
      esi_com: esi.esi_org,
      ptax,
      net_pay,
      total_ctc,
      wage_floor: checkLabourCodeWageFloor(g, basic)
    };
  };

  let lo = 0, hi = cap;
  let best = evalGross(0);
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const cur = evalGross(mid);
    if (cur.total_ctc <= cap) {
      best = cur;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

module.exports = {
  OFFICIAL_WB_PTAX_SLABS,
  toPaise,
  fromPaise,
  roundMoney,
  getEpfoRuleForMonth,
  computeEpfoBreakdown,
  getEsicContributionPeriod,
  checkEsicEligibility,
  computeEsicBreakdown,
  calcWBPtax,
  checkLabourCodeWageFloor,
  computeAnnualIncomeTax,
  addWorkingDays,
  computeGratuity,
  computeStatutoryBonus,
  computeFnfSettlement,
  solveReverseCTCServer
};
