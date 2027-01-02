'use strict';

// Official 2026 Indian Statutory & Accounting Exporters + Zero-Dependency ZIP Bundler
// - EPFO ECR v2 (#~# delimited .txt, 11 columns, zero header)
// - ESIC MC Upload (.xls SpreadsheetML 2003 compatible with ESIC Portal, 6 text columns, Reason Codes 0-13)
// - West Bengal P.Tax Form III Register CSV (Consolidated + Branch-wise PTRC)
// - Bank Bulk Payout CSV (HDFC ENet / ICICI CIB / SBI CMP with IFSC validation & IFT/NEFT/RTGS/IMPS)
// - Double-Entry Accounting GL Journal CSV (Tally-ready)
// - Pure Node.js ZIP Archive Creator (CRC32 + Store mode, zero npm deps)

const { decryptEmployeePII } = require('./security');
const { computeEpfoBreakdown, computeEsicBreakdown, OFFICIAL_WB_PTAX_SLABS } = require('./statutory_engine');

function csvEsc(v) {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

function toCsv(rows) {
  return rows.map((r) => r.map(csvEsc).join(',')).join('\n') + '\n';
}

function sanitizeBankText(str) {
  return String(str ?? '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isValidIfsc(ifsc) {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(String(ifsc || '').trim().toUpperCase());
}

function formatDdMmYyyy(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

// 1. EPFO ECR v2 .txt (11 columns, #~# delimited, NO header)
function generateEpfoEcr(store, ym) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
  const lines = [];
  const warnings = [];
  let totEpfEmp = 0, totEpsOrg = 0, totDiffOrg = 0, totEdli = 0;

  for (const r of (mobj.records || [])) {
    const e = empMap.get(r.employee_id) || {};
    if (!e.pf_enabled && !(Number(r.pf_deduction) > 0 || Number(r.com_pf) > 0)) continue;
    const uan = String(e.uan || '').replace(/\D/g, '');
    if (uan.length !== 12) warnings.push(`${e.code || r.employee_id} (${e.name || ''}): Missing or invalid 12-digit UAN`);
    const gross = Math.round(Number(r.gross_on_attendance || 0));
    const basicRatio = Math.max(0.5, Number(store.policies?.pf_basic_ratio ?? 0.5));
    const basic = e.basic_fixed > 0 ? Number(e.basic_fixed) : Math.round(gross * basicRatio);
    const epf = computeEpfoBreakdown(basic, ym, true);
    const ncpDays = Math.max(0, Math.round(Number(mobj.calendar_days || 30) - Number(r.payable_days || 0)));

    totEpfEmp += epf.epf_emp;
    totEpsOrg += epf.eps_org;
    totDiffOrg += epf.epf_diff_org;
    totEdli += epf.edli_org;

    // 11 mandatory ECR v2 fields
    lines.push([
      uan || '000000000000',
      sanitizeBankText(e.name || r.employee_id).toUpperCase(),
      gross,
      epf.epf_wages,
      epf.eps_wages,
      epf.edli_wages,
      epf.epf_emp,
      epf.eps_org,
      epf.epf_diff_org,
      ncpDays,
      0
    ].join('#~#'));
  }

  const adminCharges = lines.length > 0 ? Math.max(500, Math.round((totEpfEmp / 0.12) * 0.005)) : 0;
  return {
    ok: true,
    filename: `EPFO_ECR_${ym}.txt`,
    content: lines.join('\n') + (lines.length ? '\n' : ''),
    summary: {
      member_count: lines.length,
      total_epf_emp: totEpfEmp,
      total_eps_org: totEpsOrg,
      total_epf_diff_org: totDiffOrg,
      total_edli_org: totEdli,
      admin_charges: adminCharges,
      grand_challan_payable: totEpfEmp + totEpsOrg + totDiffOrg + totEdli + adminCharges,
      warnings
    }
  };
}

// 2. ESIC MC Upload (.xls Excel 2003 XML format — 6 Text columns, Reason Codes 0-13)
function generateEsicMcXls(store, ym) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
  const rows = [];
  const warnings = [];
  let totEmp = 0, totOrg = 0;

  for (const r of (mobj.records || [])) {
    const e = empMap.get(r.employee_id) || {};
    if (!e.esi_enabled && !(Number(r.esi_deduction) > 0 || Number(r.com_esi) > 0)) continue;
    const ipNo = String(e.esic_ip || '').replace(/\D/g, '');
    if (ipNo.length !== 10) warnings.push(`${e.code || r.employee_id} (${e.name || ''}): Missing or invalid 10-digit ESIC IP Number`);

    const days = Math.max(0, Math.round(Number(r.payable_days || 0)));
    const wages = Math.round(Number(r.gross_on_attendance || 0));
    const esi = computeEsicBreakdown(wages, Number(e.base_gross || wages), e, ym, store.policies);
    totEmp += esi.esi_emp;
    totOrg += esi.esi_org;

    // Reason Code rules: 0=Normal, 1=No Leave, 2=Left Service, 11=Zero Wages
    let reasonCode = '0';
    let lwd = '';
    if (days === 0) {
      if (e.status === 'left' && e.dol) {
        reasonCode = '2';
        lwd = formatDdMmYyyy(e.dol);
      } else {
        reasonCode = '1';
      }
    }
    rows.push([
      ipNo || '0000000000',
      sanitizeBankText(e.name || r.employee_id).toUpperCase(),
      String(days),
      String(wages),
      reasonCode,
      lwd
    ]);
  }

  const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const headerCells = [
    'IP Number (10 Digits)', 'IP Name', 'No of Days for which wages paid/payable during the month',
    'Total Monthly Wages', 'Reason Code for Zero workings days', 'Last Working Day'
  ];
  const xmlRows = [headerCells, ...rows].map((r) =>
    `<Row>${r.map((c) => `<Cell><Data ss:Type="String">${xmlEsc(c)}</Data></Cell>`).join('')}</Row>`
  ).join('\n');

  const xlsXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="ESIC_MC_${ym}">
<Table>
${xmlRows}
</Table>
</Worksheet>
</Workbook>`;

  return {
    ok: true,
    filename: `ESIC_MC_${ym}.xls`,
    content: xlsXml,
    summary: {
      ip_count: rows.length,
      total_esi_emp: totEmp,
      total_esi_org: totOrg,
      grand_challan_payable: totEmp + totOrg,
      warnings
    }
  };
}

// 3. West Bengal P.Tax Form III Register CSV (Consolidated + Branch PTRC)
function generateWBPtaxFormIII(store, ym) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
  const slabs = store.policies?.ptax_slabs?.length ? store.policies.ptax_slabs : OFFICIAL_WB_PTAX_SLABS;

  const branchSummary = {};
  const slabCounts = slabs.map((s) => ({ ...s, count: 0, total_tax: 0 }));
  const detailRows = [['Month', 'Branch', 'Emp Code', 'Employee Name', 'Earned Gross (INR)', 'WB P.Tax Slab (INR)', 'P.Tax Deducted (INR)']];

  let totalTax = 0;
  for (const r of (mobj.records || [])) {
    const e = empMap.get(r.employee_id) || {};
    const pt = Math.round(Number(r.ptax_deduction || 0));
    const gross = Math.round(Number(r.gross_on_attendance || 0));
    const br = r.branch || e.branch || 'Head Office';
    branchSummary[br] = branchSummary[br] || { staff: 0, taxable_staff: 0, total_tax: 0 };
    branchSummary[br].staff += 1;
    if (pt > 0) {
      branchSummary[br].taxable_staff += 1;
      branchSummary[br].total_tax += pt;
    }
    totalTax += pt;
    const hit = slabCounts.find((s) => gross >= Number(s.min) && gross <= Number(s.max));
    if (hit) {
      hit.count += 1;
      hit.total_tax += pt;
    }
    detailRows.push([ym, br, e.code || '', e.name || r.employee_id, gross, hit ? `${hit.min}-${hit.max}` : 'Custom', pt]);
  }

  const summaryRows = [
    ['WEST BENGAL PROFESSIONAL TAX — FORM III RETURN SUMMARY', ym],
    ['Slab Min (INR)', 'Slab Max (INR)', 'Rate (INR)', 'Employee Count', 'Total Tax Payable (INR)'],
    ...slabCounts.map((s) => [s.min, s.max, s.amount, s.count, s.total_tax]),
    ['TOTAL', '', '', slabCounts.reduce((a, b) => a + b.count, 0), totalTax],
    [],
    ['BRANCH-WISE PTRC BREAKDOWN'],
    ['Branch', 'Total Staff', 'Taxable Staff', 'Total WB P.Tax (INR)'],
    ...Object.entries(branchSummary).map(([b, v]) => [b, v.staff, v.taxable_staff, v.total_tax]),
    [],
    ...detailRows
  ];

  return {
    ok: true,
    filename: `WB_PTax_FormIII_${ym}.csv`,
    content: toCsv(summaryRows),
    summary: { total_tax: totalTax, branch_summary: branchSummary, slabs: slabCounts }
  };
}

// 4. Bank Bulk Payout Exporter (HDFC ENet / ICICI CIB / SBI CMP)
function generateBankPayoutFile(store, ym, bankFormat = 'hdfc') {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const empMap = new Map((store.employees || []).map((e) => [e.id, decryptEmployeePII(e)]));
  const fmt = String(bankFormat || 'hdfc').toLowerCase();
  const warnings = [];
  const rows = [];
  let totalAmount = 0;

  if (fmt === 'hdfc') {
    rows.push(['Transaction Type', 'Beneficiary Code', 'Beneficiary Account Number', 'Instrument Amount', 'Beneficiary Name', 'IFSC Code', 'Payment Details 1', 'Branch']);
  } else if (fmt === 'icici') {
    rows.push(['Mode', 'Beneficiary Name', 'Beneficiary Account No', 'IFSC', 'Amount', 'Narration', 'Emp Code']);
  } else {
    rows.push(['Transfer Mode', 'Beneficiary Name', 'Account Number', 'IFSC Code', 'Amount (INR)', 'Remarks', 'Emp Code']);
  }

  for (const r of (mobj.records || [])) {
    if (r.payment_status === 'hold') continue;
    const amt = Math.round(Number(r.in_hand_bank || 0));
    if (amt <= 0) continue;
    const e = empMap.get(r.employee_id) || {};
    const acc = String(e.bank_account || '').replace(/\s+/g, '');
    const ifsc = String(e.ifsc || '').trim().toUpperCase();
    const name = sanitizeBankText(e.name || r.employee_id);

    if (!acc) warnings.push(`${e.code}: Missing Bank Account`);
    if (!isValidIfsc(ifsc)) warnings.push(`${e.code}: Invalid IFSC (${ifsc || 'empty'})`);

    const isSameBank = (fmt === 'hdfc' && ifsc.startsWith('HDFC')) || (fmt === 'icici' && ifsc.startsWith('ICIC')) || (fmt === 'sbi' && ifsc.startsWith('SBIN'));
    const mode = isSameBank ? 'IFT' : (amt >= 200000 ? 'RTGS' : 'NEFT');
    totalAmount += amt;

    if (fmt === 'hdfc') {
      rows.push([mode === 'IFT' ? 'I' : (mode === 'RTGS' ? 'R' : 'N'), e.code || '', `'${acc}`, amt, name, ifsc, `SALARY ${ym}`, r.branch]);
    } else if (fmt === 'icici') {
      rows.push([mode, name, `'${acc}`, ifsc, amt, `SALARY ${ym}`, e.code || '']);
    } else {
      rows.push([mode, name, `'${acc}`, ifsc, amt, `SALARY ${ym}`, e.code || '']);
    }
  }

  return {
    ok: true,
    filename: `Bank_Payout_${fmt.toUpperCase()}_${ym}.csv`,
    content: toCsv(rows),
    summary: { bank_format: fmt.toUpperCase(), transfer_count: rows.length - 1, total_amount: totalAmount, warnings }
  };
}

// 5. Double-Entry Accounting GL Journal Summary CSV (Tally-ready)
function generateAccountingGLJournal(store, ym) {
  const mobj = store.payroll_months?.[ym];
  if (!mobj) return { ok: false, error: 'Month not found' };
  const recs = mobj.records || [];

  const grossEarned = recs.reduce((s, r) => s + Math.round(Number(r.gross_on_attendance || 0)) + Math.round(Number(r.extra_day_pay || 0)) + Math.round(Number(r.inc_25_26 || 0) + Number(r.inc_26_27 || 0) + Number(r.extra_h || 0) + Number(r.extra_cl || 0)), 0);
  const pfEmp = recs.reduce((s, r) => s + Math.round(Number(r.pf_deduction || 0)), 0);
  const pfOrg = recs.reduce((s, r) => s + Math.round(Number(r.com_pf || 0)), 0);
  const esiEmp = recs.reduce((s, r) => s + Math.round(Number(r.esi_deduction || 0)), 0);
  const esiOrg = recs.reduce((s, r) => s + Math.round(Number(r.com_esi || 0)), 0);
  const ptax = recs.reduce((s, r) => s + Math.round(Number(r.ptax_deduction || 0)), 0);
  const tds = recs.reduce((s, r) => s + Math.round(Number(r.tds_deduction || 0)), 0);
  const adv = recs.reduce((s, r) => s + Math.round(Number(r.advance_deduction || 0)), 0);
  const netBank = recs.reduce((s, r) => s + Math.round(Number(r.in_hand_bank || 0)), 0);

  // Balance exact rounding difference if any
  const totalDr = grossEarned + pfOrg + esiOrg;
  const rawCr = pfEmp + pfOrg + esiEmp + esiOrg + ptax + tds + adv + netBank;
  const roundDiff = totalDr - rawCr;

  const entries = [
    { ledger: 'Salaries & Wages Expense', type: 'Dr', amount: grossEarned, narration: `Payroll Gross & Extras for ${ym}` },
    { ledger: 'Employer EPF Contribution Expense', type: 'Dr', amount: pfOrg, narration: `Org EPF/EPS for ${ym}` },
    { ledger: 'Employer ESIC Contribution Expense', type: 'Dr', amount: esiOrg, narration: `Org ESIC (3.25%) for ${ym}` },
    { ledger: 'Salary Payable (Net Bank Transfer)', type: 'Cr', amount: netBank, narration: `Net In-Hand Bank Transfer for ${ym}` },
    { ledger: 'EPF Payable (Emp + Org)', type: 'Cr', amount: pfEmp + pfOrg, narration: `EPFO ECR Challan due 15th` },
    { ledger: 'ESIC Payable (Emp + Org)', type: 'Cr', amount: esiEmp + esiOrg, narration: `ESIC Challan due 15th` },
    { ledger: 'West Bengal P.Tax Payable', type: 'Cr', amount: ptax, narration: `WB Form III due 21st` },
    { ledger: 'TDS on Salary Payable (Sec 392)', type: 'Cr', amount: tds, narration: `TDS Challan due 7th` },
    { ledger: 'Staff Advances Recovery', type: 'Cr', amount: adv, narration: `Advance deducted in ${ym}` }
  ];
  if (roundDiff !== 0) {
    entries.push({
      ledger: 'Payroll Rounding Adjustment',
      type: roundDiff > 0 ? 'Cr' : 'Dr',
      amount: Math.abs(roundDiff),
      narration: 'Rupee rounding balance'
    });
  }

  const rows = [
    ['Voucher Date', 'Voucher Type', 'Ledger Name', 'Debit (INR)', 'Credit (INR)', 'Narration'],
    ...entries.filter((e) => e.amount > 0).map((e) => [
      `${ym}-28`, 'Journal', e.ledger,
      e.type === 'Dr' ? e.amount : 0,
      e.type === 'Cr' ? e.amount : 0,
      e.narration
    ])
  ];

  return {
    ok: true,
    filename: `Accounting_GL_Journal_${ym}.csv`,
    content: toCsv(rows),
    summary: {
      total_debit: entries.filter((e) => e.type === 'Dr').reduce((s, e) => s + e.amount, 0),
      total_credit: entries.filter((e) => e.type === 'Cr').reduce((s, e) => s + e.amount, 0),
      entries: entries.filter((e) => e.amount > 0)
    }
  };
}

// 6. Zero-Dependency Pure Node.js ZIP Archive Creator (CRC32 + Store Method)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function buildZipBuffer(files) {
  // files: [{ name: string, data: Buffer | string }]
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const dataBuf = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const crc = crc32(dataBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(0, 8); // store
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(dataBuf.length, 18);
    localHdr.writeUInt32LE(dataBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, dataBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0, 8);
    centralHdr.writeUInt16LE(0, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(dataBuf.length, 20);
    centralHdr.writeUInt32LE(dataBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

module.exports = {
  generateEpfoEcr,
  generateEsicMcXls,
  generateWBPtaxFormIII,
  generateBankPayoutFile,
  generateAccountingGLJournal,
  buildZipBuffer,
  isValidIfsc
};
