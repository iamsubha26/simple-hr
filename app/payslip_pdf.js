'use strict';

// Zero-dependency A4 PDF Generator (PDF 1.4, Helvetica / Helvetica-Bold)
// Supports: Monthly Payslip (with TDS & UTR), Form 130 (Form 16 / Income-tax Act 2025), and FnF Settlement Statement.
// Keeps 100% of execution offline and isolated inside the external SSD.

const INR_FMT = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const fmtRs = (n) => `Rs. ${INR_FMT.format(Math.round(Number(n) || 0))}`;

function monthLabel(ym) {
  const [y, m] = String(ym || '').split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[(Number(m) || 1) - 1] || m} ${y || ''}`.trim();
}

function numberToWordsINR(num) {
  const n = Math.round(Math.max(0, Number(num) || 0));
  if (n === 0) return 'Rupees Zero Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (x) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ' ' + ones[x % 10] : ''}`);
  const threeDigits = (x) => {
    const h = Math.floor(x / 100);
    const rem = x % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? twoDigits(rem) : ''}`;
  };
  const parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(' ')} Only`;
}

function pdfText(str) {
  return String(str ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function truncate(str, maxLen) {
  const s = String(str ?? '');
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '.' : s;
}

function approxWidth(str, fontSize, isBold = false) {
  const factor = isBold ? 0.56 : 0.52;
  let w = 0;
  for (const ch of String(str ?? '')) {
    if ('ilI.,:;!| '.includes(ch)) w += 0.28;
    else if ('mwMW'.includes(ch)) w += 0.82;
    else if ('0123456789'.includes(ch)) w += 0.556;
    else w += factor;
  }
  return w * fontSize;
}

function rgb(hex) {
  const h = hex.replace('#', '');
  const r = (parseInt(h.slice(0, 2), 16) / 255).toFixed(3);
  const g = (parseInt(h.slice(2, 4), 16) / 255).toFixed(3);
  const b = (parseInt(h.slice(4, 6), 16) / 255).toFixed(3);
  return `${r} ${g} ${b}`;
}

function createCanvas() {
  const W = 595.28;
  const H = 841.89;
  const ops = [];
  const py = (topY) => (H - topY).toFixed(2);
  return {
    W,
    H,
    fillRect(x, topY, w, h, hex) {
      ops.push(`${rgb(hex)} rg ${x.toFixed(2)} ${(H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
    },
    strokeRect(x, topY, w, h, hex, lw = 0.8) {
      ops.push(`${lw} w ${rgb(hex)} RG ${x.toFixed(2)} ${(H - topY - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
    },
    line(x1, topY1, x2, topY2, hex, lw = 0.7) {
      ops.push(`${lw} w ${rgb(hex)} RG ${x1.toFixed(2)} ${py(topY1)} m ${x2.toFixed(2)} ${py(topY2)} l S`);
    },
    text(str, x, topY, size = 10, { bold = false, color = '#111827', align = 'left' } = {}) {
      const clean = String(str ?? '').replace(/₹/g, 'Rs. ').replace(/[–—]/g, '-').replace(/·/g, '|').replace(/[^\x20-\x7E]/g, ' ');
      let drawX = x;
      if (align === 'right') drawX = x - approxWidth(clean, size, bold);
      else if (align === 'center') drawX = x - approxWidth(clean, size, bold) / 2;
      const font = bold ? '/F2' : '/F1';
      ops.push(`BT ${font} ${size} Tf ${rgb(color)} rg ${drawX.toFixed(2)} ${py(topY)} Td (${pdfText(clean)}) Tj ET`);
    },
    toPdfBuffer() {
      const stream = ops.join('\n');
      const streamLen = Buffer.byteLength(stream, 'utf8');
      const objects = [
        '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
        `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
        '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
        `6 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}\nendstream\nendobj\n`
      ];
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
  };
}

function generatePayslipPDF({ record: r, employee: e, monthObj: mobj, ym, policies: p }) {
  const c = createCanvas();
  const M = 36;
  const CW = c.W - M * 2;
  const isCtc = (r.salary_mode || e.salary_mode || p?.default_salary_mode) === 'ctc_reverse';
  const extraDayPay = Number(r.extra_day_pay || 0);
  const otherExtras = Number(r.inc_25_26 || 0) + Number(r.inc_26_27 || 0) + Number(r.extra_h || 0) + Number(r.extra_cl || 0);
  const totalEarnings = Number(r.gross_on_attendance || 0) + extraDayPay + otherExtras;
  const pfEmp = Number(r.pf_deduction || 0);
  const esiEmp = Number(r.esi_deduction || 0);
  const ptax = Number(r.ptax_deduction || 0);
  const tds = Number(r.tds_deduction || 0);
  const adv = Number(r.advance_deduction || 0);
  const totalDeductions = pfEmp + esiEmp + ptax + tds + adv;
  const pfOrg = Number(r.com_pf || 0);
  const esiOrg = Number(r.com_esi || 0);
  const totalOrg = pfOrg + esiOrg;

  c.strokeRect(M - 6, 30, CW + 12, 740, '#CBD2DC', 1.0);

  let y = 36;
  c.fillRect(M, y, CW, 56, '#0F5132');
  c.text('SALARY SLIP / PAYSLIP', M + 14, y + 23, 16, { bold: true, color: '#FFFFFF' });
  c.text(`HRMS & Payroll Command Desk  |  ${r.branch || '-'} Branch (${r.department || '-'})`, M + 14, y + 41, 9.5, { color: '#D1FAE5' });

  c.text('PAY PERIOD', M + CW - 14, y + 18, 8, { bold: true, color: '#A7F3D0', align: 'right' });
  c.text(monthLabel(ym), M + CW - 14, y + 34, 13, { bold: true, color: '#FFFFFF', align: 'right' });
  c.text(`${isCtc ? 'Reverse CTC Band' : 'Standard Gross'}  |  ${String(r.payment_status || 'PENDING').toUpperCase()}`, M + CW - 14, y + 47, 8.5, { color: '#D1FAE5', align: 'right' });

  y += 68;
  c.fillRect(M, y, CW, 76, '#FAFBFD');
  c.strokeRect(M, y, CW, 76, '#CBD2DC', 0.8);
  c.line(M, y + 38, M + CW, y + 38, '#E2E6EC', 0.6);

  const colW = CW / 4;
  const metaRow1 = [
    ['EMPLOYEE NAME', truncate(e.name || r.employee_id, 22)],
    ['EMPLOYEE CODE', truncate(e.code || '-', 18)],
    ['BRANCH / DEPT', truncate(`${r.branch || '-'} | ${r.department || '-'}`, 22)],
    ['DATE OF JOINING', e.doj || '-']
  ];
  const metaRow2 = [
    ['BANK A/C NUMBER', truncate(e.bank_account || 'Not Provided', 22)],
    ['IFSC CODE', truncate(e.ifsc || 'Not Provided', 18)],
    ['MONTH / TARGET DAYS', `${mobj.calendar_days} cal / ${mobj.target_days} target`],
    ['ATTENDANCE / PAY DAYS', `${r.present_from_system}P + ${r.cl_used}CL - ${r.late_deduction_days}L = ${r.payable_days}d`]
  ];

  metaRow1.forEach(([lbl, val], i) => {
    const cx = M + i * colW + 10;
    if (i > 0) c.line(M + i * colW, y, M + i * colW, y + 76, '#E2E6EC', 0.6);
    c.text(lbl, cx, y + 14, 7.5, { bold: true, color: '#6B7280' });
    c.text(val, cx, y + 29, 9.5, { bold: true, color: '#111827' });
  });
  metaRow2.forEach(([lbl, val], i) => {
    const cx = M + i * colW + 10;
    c.text(lbl, cx, y + 52, 7.5, { bold: true, color: '#6B7280' });
    c.text(val, cx, y + 67, 9.2, { bold: true, color: '#111827' });
  });

  y += 90;
  const gap = 12;
  const tblW = (CW - gap) / 2;
  const leftX = M;
  const rightX = M + tblW + gap;

  const earnRows = [
    [isCtc ? 'Fixed Monthly CTC Band (Ref)' : 'Base Monthly Gross (Ref)', fmtRs(r.base_gross), '#6B7280'],
    [isCtc ? 'Reverse-Calculated Gross' : 'Earned Gross on Attendance', fmtRs(r.gross_on_attendance), '#111827']
  ];
  if (extraDayPay > 0) earnRows.push([`Extra Day Salary (${r.extra_days_count}d)`, fmtRs(extraDayPay), '#0F5132']);
  if (otherExtras > 0) earnRows.push(['Increments / Extra Allowances', fmtRs(otherExtras), '#111827']);

  const pfPct = Math.round(Number(p?.pf_employee_rate ?? 0.12) * 100);
  const esiPct = (Number(p?.esi_employee_rate ?? 0.0075) * 100).toFixed(2);
  const dedRows = [
    [`Employee PF (EPF ${pfPct}%)`, fmtRs(pfEmp), '#111827'],
    [`Employee ESI (${esiPct}%)`, fmtRs(esiEmp), '#111827'],
    ['West Bengal P.Tax', fmtRs(ptax), '#111827'],
    ['Income Tax TDS (Sec 392)', fmtRs(tds), '#111827'],
    ['Advance / Other Deduction', fmtRs(adv), '#111827']
  ];

  const rowH = 22;
  const maxRows = Math.max(earnRows.length, dedRows.length);
  const tblH = 26 + maxRows * rowH + 26;

  c.fillRect(leftX, y, tblW, 26, '#E8F3EE');
  c.strokeRect(leftX, y, tblW, tblH, '#CBD2DC', 0.8);
  c.text('EARNINGS', leftX + 10, y + 17, 9, { bold: true, color: '#0F5132' });
  c.text('AMOUNT', leftX + tblW - 10, y + 17, 9, { bold: true, color: '#0F5132', align: 'right' });

  earnRows.forEach(([lbl, val, clr], idx) => {
    const ry = y + 26 + idx * rowH;
    c.line(leftX, ry, leftX + tblW, ry, '#E2E6EC', 0.5);
    c.text(lbl, leftX + 10, ry + 15, 9, { color: clr });
    c.text(val, leftX + tblW - 10, ry + 15, 9, { bold: idx === 1, color: clr, align: 'right' });
  });
  const earnTotY = y + 26 + maxRows * rowH;
  c.fillRect(leftX + 0.5, earnTotY, tblW - 1, 25.5, '#FAFBFD');
  c.line(leftX, earnTotY, leftX + tblW, earnTotY, '#CBD2DC', 0.9);
  c.text('Total Earnings', leftX + 10, earnTotY + 16, 9.5, { bold: true, color: '#111827' });
  c.text(fmtRs(totalEarnings), leftX + tblW - 10, earnTotY + 16, 9.5, { bold: true, color: '#0F5132', align: 'right' });

  c.fillRect(rightX, y, tblW, 26, '#FEE2E2');
  c.strokeRect(rightX, y, tblW, tblH, '#CBD2DC', 0.8);
  c.text('EMPLOYEE DEDUCTIONS', rightX + 10, y + 17, 9, { bold: true, color: '#991B1B' });
  c.text('AMOUNT', rightX + tblW - 10, y + 17, 9, { bold: true, color: '#991B1B', align: 'right' });

  dedRows.forEach(([lbl, val, clr], idx) => {
    const ry = y + 26 + idx * rowH;
    c.line(rightX, ry, rightX + tblW, ry, '#E2E6EC', 0.5);
    c.text(lbl, rightX + 10, ry + 15, 9, { color: clr });
    c.text(val, rightX + tblW - 10, ry + 15, 9, { color: clr, align: 'right' });
  });
  const dedTotY = y + 26 + maxRows * rowH;
  c.fillRect(rightX + 0.5, dedTotY, tblW - 1, 25.5, '#FAFBFD');
  c.line(rightX, dedTotY, rightX + tblW, dedTotY, '#CBD2DC', 0.9);
  c.text('Total Deductions', rightX + 10, dedTotY + 16, 9.5, { bold: true, color: '#111827' });
  c.text(fmtRs(totalDeductions), rightX + tblW - 10, dedTotY + 16, 9.5, { bold: true, color: '#991B1B', align: 'right' });

  y += tblH + 14;
  c.fillRect(M, y, CW, 52, '#E8F3EE');
  c.strokeRect(M, y, CW, 52, '#0F5132', 1.4);
  c.text('NET IN-HAND BANK PAY', M + 14, y + 20, 9, { bold: true, color: '#0F5132' });
  c.text(truncate(numberToWordsINR(r.in_hand_bank), 72), M + 14, y + 38, 9.5, { color: '#1F2937' });
  c.text(fmtRs(r.in_hand_bank), M + CW - 14, y + 33, 18, { bold: true, color: '#0F5132', align: 'right' });

  y += 66;
  c.fillRect(M, y, CW, 46, '#F8FAFC');
  c.strokeRect(M, y, CW, 46, '#CBD2DC', 0.8);
  const ctcCols = [
    ['EMPLOYER PF (ORG)', fmtRs(pfOrg), '#1E40AF'],
    ['EMPLOYER ESI (ORG)', fmtRs(esiOrg), '#1E40AF'],
    ['TOTAL ORG STATUTORY', fmtRs(totalOrg), '#111827'],
    ['TOTAL COMPANY COST (CTC)', fmtRs(r.total_company_cost), '#0F5132']
  ];
  ctcCols.forEach(([lbl, val, clr], i) => {
    const cx = M + i * colW + 10;
    if (i > 0) c.line(M + i * colW, y, M + i * colW, y + 46, '#E2E6EC', 0.6);
    c.text(lbl, cx, y + 16, 7.5, { bold: true, color: '#4B5563' });
    c.text(val, cx, y + 34, 11, { bold: true, color: clr });
  });

  y += 60;
  if (r.utr_number) {
    c.text(`Bank Disbursement UTR Reference: ${r.utr_number}`, M + 2, y, 8.5, { bold: true, color: '#0F5132' });
    y += 14;
  }
  if (isCtc) {
    c.text(`Reverse CTC Note: Emp & Org PF, Emp & Org ESI, and WB P.Tax are reverse-calculated strictly inside the fixed CTC band (${fmtRs(r.base_gross)}).`, M + 2, y, 8.2, { color: '#4B5563' });
    y += 13;
    if (extraDayPay > 0) {
      c.text(`Extra Worked Days: ${r.extra_days_count} extra day(s) added on top of the fixed band (+${fmtRs(extraDayPay)}).`, M + 2, y, 8.2, { color: '#0F5132' });
      y += 13;
    }
  }
  if (r.notes) {
    c.text(`Remarks: ${truncate(r.notes, 90)}`, M + 2, y, 8.5, { color: '#374151' });
    y += 14;
  }

  const sigY = Math.max(y + 44, 690);
  c.line(M + 10, sigY, M + 185, sigY, '#6B7280', 0.8);
  c.text('Employee Signature', M + 97.5, sigY + 14, 8.5, { color: '#4B5563', align: 'center' });

  c.line(M + CW - 185, sigY, M + CW - 10, sigY, '#6B7280', 0.8);
  c.text('Authorized Signatory', M + CW - 97.5, sigY + 14, 8.5, { color: '#4B5563', align: 'center' });

  const today = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  c.text(`Computer-generated payslip  |  Generated on ${today}  |  Stored securely on External SSD`, c.W / 2, 756, 8, { color: '#6B7280', align: 'center' });

  return c.toPdfBuffer();
}

function generateForm130PDF({ employee: e, taxYear = 'Tax Year 2026-27', taxSummary: t }) {
  const c = createCanvas();
  const M = 36;
  const CW = c.W - M * 2;
  c.strokeRect(M - 6, 30, CW + 12, 740, '#CBD2DC', 1.0);

  let y = 36;
  c.fillRect(M, y, CW, 56, '#0F172A');
  c.text('FORM 130 (FORM 16) — CERTIFICATE OF TAX DEDUCTED AT SOURCE', M + 14, y + 23, 13, { bold: true, color: '#FFFFFF' });
  c.text(`Under Section 392(1) of the Income-tax Act, 2025  |  ${taxYear}`, M + 14, y + 41, 9.5, { color: '#94A3B8' });

  y += 72;
  c.fillRect(M, y, CW, 58, '#F8FAFC');
  c.strokeRect(M, y, CW, 58, '#CBD2DC', 0.8);
  c.text(`Employee: ${e.name || e.id} (${e.code || '-'})`, M + 12, y + 20, 10, { bold: true });
  c.text(`Branch / Dept: ${e.branch || '-'} | ${e.department || '-'}`, M + 12, y + 36, 9, { color: '#4B5563' });
  c.text(`PAN: ${e.pan || 'Not Provided'}`, M + CW - 12, y + 20, 10, { bold: true, align: 'right' });
  c.text(`Tax Regime: ${String(t.regime || 'new').toUpperCase()} REGIME`, M + CW - 12, y + 36, 9, { bold: true, color: '#0F5132', align: 'right' });

  y += 76;
  const rows = [
    ['1. Gross Annual Salary (Sec 392)', fmtRs(t.annual_gross)],
    ['2. Less: Standard Deduction', fmtRs(t.standard_deduction)],
    ['3. Less: Chapter VI-A / Eligible Deductions', fmtRs(t.chapter_vi_a || 0)],
    ['4. Net Taxable Income', fmtRs(t.taxable_income)],
    ['5. Tax on Total Income (Slab Calculation)', fmtRs(t.slab_tax)],
    ['6. Less: Section 87A Rebate', fmtRs(t.rebate_87a)],
    ['7. Less: Marginal Relief (if applicable)', fmtRs(t.marginal_relief || 0)],
    ['8. Add: Health & Education Cess (4%)', fmtRs(t.cess_4pct)],
    ['9. Total Annual Income Tax Payable', fmtRs(t.annual_tax)],
    ['10. Monthly TDS Deduction Rate', fmtRs(t.monthly_tds)]
  ];

  c.fillRect(M, y, CW, 26, '#E8F3EE');
  c.strokeRect(M, y, CW, 26 + rows.length * 26, '#CBD2DC', 0.8);
  c.text('PARTICULARS (INCOME-TAX ACT, 2025)', M + 12, y + 17, 9, { bold: true, color: '#0F5132' });
  c.text('AMOUNT (INR)', M + CW - 12, y + 17, 9, { bold: true, color: '#0F5132', align: 'right' });

  rows.forEach(([lbl, val], idx) => {
    const ry = y + 26 + idx * 26;
    c.line(M, ry, M + CW, ry, '#E2E6EC', 0.5);
    const isTotal = idx === 8 || idx === 9;
    c.text(lbl, M + 12, ry + 17, 9.5, { bold: isTotal });
    c.text(val, M + CW - 12, ry + 17, 9.5, { bold: isTotal, color: isTotal ? '#0F5132' : '#111827', align: 'right' });
  });

  const sigY = 690;
  c.line(M + CW - 200, sigY, M + CW - 10, sigY, '#6B7280', 0.8);
  c.text('Authorized Employer Signatory', M + CW - 105, sigY + 14, 8.5, { color: '#4B5563', align: 'center' });
  c.text('Generated by Plug-and-Play HRMS & Payroll (External SSD)', c.W / 2, 756, 8, { color: '#6B7280', align: 'center' });
  return c.toPdfBuffer();
}

function generateFnfPDF({ fnf }) {
  const c = createCanvas();
  const M = 36;
  const CW = c.W - M * 2;
  c.strokeRect(M - 6, 30, CW + 12, 740, '#CBD2DC', 1.0);

  let y = 36;
  c.fillRect(M, y, CW, 56, '#7C2D12');
  c.text('FULL & FINAL (FnF) SETTLEMENT STATEMENT', M + 14, y + 23, 15, { bold: true, color: '#FFFFFF' });
  c.text('Code on Wages Sec 17(2) — Mandatory 2-Working-Day Settlement Ledger', M + 14, y + 41, 9.5, { color: '#FED7AA' });

  y += 72;
  c.fillRect(M, y, CW, 62, '#FAFBFD');
  c.strokeRect(M, y, CW, 62, '#CBD2DC', 0.8);
  c.text(`Employee: ${fnf.employee_name} (${fnf.employee_code})`, M + 12, y + 20, 10, { bold: true });
  c.text(`Branch: ${fnf.branch}  |  DOJ: ${fnf.doj || '-'}`, M + 12, y + 40, 9, { color: '#4B5563' });
  c.text(`Last Working Day: ${fnf.last_working_day}`, M + CW - 12, y + 20, 9.5, { bold: true, align: 'right' });
  c.text(`Statutory Payout Due By: ${fnf.due_by_date}`, M + CW - 12, y + 40, 9.5, { bold: true, color: '#991B1B', align: 'right' });

  y += 78;
  const rows = [
    ['Pro-Rata Unpaid Salary', fmtRs(fnf.prorata_salary)],
    [`Leave Encashment (${fnf.leave_days_encashed} CL days)`, fmtRs(fnf.leave_encashment)],
    [`Gratuity (${fnf.gratuity_details?.rounded_years || 0} yrs, 15/26 formula)`, fmtRs(fnf.gratuity_amount)],
    ['Statutory Bonus Payable', fmtRs(fnf.bonus_amount)],
    ['Less: Pending Advances / Recoveries', `- ${fmtRs(fnf.recoveries)}`]
  ];
  c.fillRect(M, y, CW, 26, '#E8F3EE');
  c.strokeRect(M, y, CW, 26 + rows.length * 28, '#CBD2DC', 0.8);
  c.text('SETTLEMENT COMPONENT', M + 12, y + 17, 9, { bold: true, color: '#0F5132' });
  c.text('AMOUNT (INR)', M + CW - 12, y + 17, 9, { bold: true, color: '#0F5132', align: 'right' });

  rows.forEach(([lbl, val], idx) => {
    const ry = y + 26 + idx * 28;
    c.line(M, ry, M + CW, ry, '#E2E6EC', 0.5);
    c.text(lbl, M + 12, ry + 18, 9.5);
    c.text(val, M + CW - 12, ry + 18, 9.5, { bold: true, align: 'right' });
  });

  y += 26 + rows.length * 28 + 18;
  c.fillRect(M, y, CW, 52, '#E8F3EE');
  c.strokeRect(M, y, CW, 52, '#0F5132', 1.4);
  c.text('NET FULL & FINAL PAYABLE', M + 14, y + 20, 9, { bold: true, color: '#0F5132' });
  c.text(truncate(numberToWordsINR(fnf.net_payable), 72), M + 14, y + 38, 9.5);
  c.text(fmtRs(fnf.net_payable), M + CW - 14, y + 33, 18, { bold: true, color: '#0F5132', align: 'right' });

  const sigY = 690;
  c.line(M + 10, sigY, M + 185, sigY, '#6B7280', 0.8);
  c.text('Employee Acceptance', M + 97.5, sigY + 14, 8.5, { color: '#4B5563', align: 'center' });
  c.line(M + CW - 185, sigY, M + CW - 10, sigY, '#6B7280', 0.8);
  c.text('Authorized Signatory', M + CW - 97.5, sigY + 14, 8.5, { color: '#4B5563', align: 'center' });
  return c.toPdfBuffer();
}

module.exports = { generatePayslipPDF, generateForm130PDF, generateFnfPDF };
