# PRODUCT.md — Plug-and-Play HRMS & Payroll Management System

## Product Summary
A local-first, external-drive plug-and-play **HRMS & Payroll Management System** designed to run entirely from `/Volumes/Subha_NVME/payroll` with zero files stored on the internal Mac drive. Plug in the SSD, double-click `Start_HRMS.command`, and immediately manage employees, salaries, attendance, leaves, late marks, deductions, advances, and monthly payroll disbursements.

## Primary User
- **Owner / HR & Payroll Administrator (CEO):** Wants single-click launch, total accuracy matching existing 6-month manual Excel sheets, zero internal disk clutter, and effortless monthly salary processing.

## Core Modules
1. **Employee Master:** Employee ID, full name, department, designation, joining date, active/inactive status, bank/UPI payment details, base monthly salary structure.
2. **Salary Structure & Components:** Basic pay, HRA, allowances, overtime rules, advances/loans, deductions (PF/ESI/PT/TDS if applicable from Excel), custom adjustments.
3. **Daily Attendance Engine:** Present, Absent, Half-Day, Weekly Off, Paid Holiday, On Leave, Work From Home; monthly attendance grid and bulk updates.
4. **Leave Management:** CL/SL/EL/LWP balances, leave requests/entries, accrual/carry-forward rules (to be calibrated from the 6-month Excel workbook).
5. **Late Marks & Grace Policy:** Check-in timestamps, configurable grace minutes, late-to-half-day/deduction conversion rules (to be calibrated from the 6-month Excel workbook).
6. **Monthly Payroll Run & Payslips:** Automated calculation engine, side-by-side variance check against Excel, lock/finalize run, payment status (`Pending`, `Paid`, `Hold`), exportable summary/payslips.
7. **Excel Importer (6-Month Calibration):** Drop zone at `./imports/excel/` to analyze the last 6 months of manual calculations and configure exact formulas, rounding, and rules.
8. **QA/QC Governance Panel:** Tracks the latest QA/QC score (minimum **95/100** required), isolation verification status, and audit trail.

## Non-Goals
- No cloud SaaS dependency or forced internet login.
- No internal drive storage of databases, caches, logs, or employee records.
- No unverified payroll formula assumptions prior to inspecting the 6-month Excel workbook.
