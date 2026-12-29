# 2026 Payroll Archive Analysis (`2026.zip`)

**Extracted Scope:** 11 full months (**January 2026 – November 2026**), **3 branches** (`Tamluk`, `Contai`, `Kolkata`), **2 core departments** (`Sales`, `Service`).  
**Headcount Progression:** `37` (Jan) -> `38` (Feb–Mar) -> `40` (Apr) -> `41` (May–Jun) -> `43` (Jul–Oct) -> `40` (Nov).

## 1. Archive Structure Discovered
- **Monthly Salary Workbooks:** `SALARY JAN..NOV 2026.xlsx` (plus branch splits like `SALARY NOV 2026 kolkata.xlsx`, `Sales.xlsx`, `service.xlsx`, `Sales Tamluk only.xlsx`).
- **Master DOJ & Gross Report:** `GROSS SALARY REPORT WITH DOJ.xlsx` (Sep, Oct, Nov).
- **Biometric Attendance Pipeline:**
  - `ATTENDANCE/MAIN/` — Raw monthly biometric matrix exports per branch (`1..31` day columns with `IN\nOUT` timestamps, `A`, `H`, `WO-I`, `MIS`, field codes `HALDIA`, `OFFICE`, `CAMP`, `KOL`, `KV`).
  - `ATTENDANCE/CURRECTION/` (`BY ME`, `by Sir`, `_BABU`) — Manual overrides, `Late Attendance Detail` rows, and `Employee Late Summary` (`COUNTIFS`).
- **Casual Leave (`CL`):** `CL.xlsx` + `BALANCE CL` column tracking annual 12-day CL balance per employee.
- **Increments:** `INCRIMENT LIST.pdf` (carried across Apr–Nov folders) plus separate `INCRIMENT 25-26` and `INCRIMENT 26-27` columns in salary sheets.

## 2. Exact Branch & Shift Reporting Times
| Branch | Department | Reporting Time |
|---|---|---|
| Tamluk | Sales | `09:40 AM` |
| Tamluk | Service | `09:45 AM` |
| Contai | Sales & Service | `10:00 AM` |
| Kolkata | Sales | `10:30 AM` |
| Kolkata | Service | `09:40 AM` / `10:00 AM` (verify per employee/month) |

## 3. Verified Excel Formulas (To Replicate to ₹0.00 Variance)
- **Month Working Target (`target_days`):** `26` for 30-day months (e.g. Jun, Sep, Nov); `27` for 31-day months (e.g. May, Jul, Aug, Oct).
- **Attendance Delta (`TOTAL + & -`):** `(present_from_system + cl_used) - target_days` (+ optional manual adjustment/cap — notice Tamluk/Contai frequently cap bonus delta at `+2`, while Kolkata sales allows `+3`/`+4`).
- **Payable Days (`ACTUAL PRESENT`):** `(calendar_days + attendance_delta) - late_deduction_days`.
- **Daily Rate:** `base_gross / calendar_days` (30 or 31 days).
- **Gross on Attendance:** `ROUND(daily_rate * payable_days, 0)`.
- **ESI (Employee):** `0.75%` of `ESI WAGES` (verified: `18000 × 0.0075 = 135`, `14000 × 0.0075 = 105`).
- **ESI (Employer / `COM.ESI`):** `3.25%` of `GROSS` (verified: `19495 × 0.0325 = 634`, `17724 × 0.0325 = 577`).
- **West Bengal P.Tax:** `₹0` (≤ ₹10k slab), `₹110` (₹10,001–₹15,000), `₹130` (₹15,001–₹25,000).
- **PF (`Employee` & `COM.PF`):** Applied selectively for opted-in Service staff (e.g. Rajib Mandal, Shuvasis Sau, Bivas Dutta, Tanmay Das).
- **In-Hand Bank Pay:** `NET_PAY + INCRIMENT_25_26 + INCRIMENT_26_27 + EXTRA_H + EXTRA_CL - ADVANCES`.
- **Company Total Cost (`TOTAL PAY THIS MONTH`):** `EARNED_GROSS + COM_PF + COM_ESI + INCRIMENTS + EXTRA_H + EXTRA_CL`.

## 4. Notable Edge Cases Found (Must Handle Explicitly)
- **Salary Advances / Deductions:** Embedded in employee names in Excel (e.g., `VICKY SHAW (5K DEDUCTED)`, `PALLABI BHUNIA(advance 6000)`, `ADITYA KUMAR MANNA (500 ADVANCE)`). HRMS will store these in a proper `advances_deductions` table instead of name strings!
- **Salary Holds / Left Staff:** Marked inline (`HOLD SALARY`, `Left`, `NO SALARY`). HRMS will use structured status flags (`active`, `hold`, `left`).
- **Missing Bank / IFSC:** Some newer staff have blank bank details or `NEED CLEAR COPY` notes — HRMS will flag them in a pre-payout checklist.
- **Branch Field Duty Codes:** Biometric exports contain `HALDIA`, `CAMP`, `KOL`, `OFFICE`, `KV`, `MIS` — HRMS will support mapping each code cleanly to `Present (Field)` vs `Missed Punch (Pending Approval)`.
- **Name Normalization:** Minor spelling variants exist across biometric vs salary sheets (e.g., `SURAJ CHAKRABORT` vs `SURAJ CHAKRABORTY`, `RAJIB MONDAL` vs `RAJIB MANDAL`, `SHOUVIK BAG` vs `SOUVIK BAG`). HRMS will maintain a `biometric_alias` mapping table.
