# HRMS Payroll Project Constraints (`CONSTRAINTS.md`)

Generated following the `addyosmani/agent-skills` `/constraints` bar. Every agent, script, and PR must pass these rules before release.

## 1. Storage & Plug-and-Play Isolation (HARD BLOCKER)
- **External Drive Only:** 100% of project files, PostgreSQL cluster data (`./data/postgres`), Unix sockets (`./runtime/pg_sock`), PID files (`./runtime/pids`), logs (`./runtime/logs`), temp files (`./runtime/tmp`), npm/npx/pip/Playwright/Impeccable caches (`./cache/*`), and Excel imports (`./imports/excel`) must reside inside `PAYROLL_ROOT`.
- **Internal Drive Leak Tolerance:** **0 bytes** written intentionally to `~`, `/tmp`, `/var`, `/Users/*`, or internal disk caches. Verified by `scripts/verify_isolation.sh`.
- **Portability:** All scripts must resolve `PAYROLL_ROOT` dynamically (`cd "$(dirname "$0")/.." && pwd`). No hardcoded usernames or mount assumptions inside app runtime logic.
- **One-Click UX:** Double-clicking `Start_HRMS.command` must initialize PostgreSQL (first run only), apply schema migrations idempotently, start the HRMS app, and open the browser without manual terminal commands.

## 2. QA & QC Release Gate (HARD BLOCKER)
- **Minimum Score:** **95 / 100** combined QA & QC report submitted to `hrms-general-manager`.
- **Defect Ceiling:** **0** P0 (Blocker/Data Loss/Wrong Salary), **0** P1 (Critical Broken Flow), **0** Critical/High security issues.
- **Accessibility:** WCAG 2.2 Level AA compliance verified with `a11y-playwright-testing` (zero critical/serious axe violations, full keyboard navigation, >= 4.5:1 text contrast).
- **Test Hygiene:** Explicit waits only (no arbitrary sleeps), single-tag classification (`@smoke`, `@regression`, `@api`, `@a11y`) per test, deterministic fixtures.

## 3. Financial & Payroll Accuracy
- **Currency & Precision:** Indian Rupee (`INR`, `₹`), all monetary math stored as exact numeric/integer paise (`NUMERIC(12,2)` in PostgreSQL) — never floating-point arithmetic.
- **Auditability:** Every attendance edit, leave approval, late-mark deduction, salary adjustment, and payroll run must write an immutable record to `audit_logs`.
- **Excel Reconciliation:** Once the 6-month sample Excel workbook is imported, calculated net pay per employee per month must match the manual sheet with **₹0.00 unexplained variance** (rounding rule explicitly documented).

## 4. Performance & Reliability
- Dashboard initial load: **< 500 ms** on localhost.
- Payroll recalculation for 500 employees: **< 2 seconds**.
- PostgreSQL port: `5433` (avoids conflicting with any system PostgreSQL on `5432`).
- App server port: `4321` (configurable via `HRMS_PORT`).
- Clean shutdown: `Stop_HRMS.command` must stop Node/app server and PostgreSQL cleanly (`pg_ctl -m fast stop`) before SSD ejection.

## 5. Design & Anti-Slop Rules
- Governed by `PRODUCT.md` and `DESIGN.md` via `pbakaus/impeccable`.
- Use **tabular numerals** (`font-variant-numeric: tabular-nums`) on every monetary figure, attendance count, and date column.
- No generic AI-slop styling (no purple/violet gradients, no glowing dark cards, no nested card soup, no tiny unreadable body text).
- Minimum body font size: **14px**; table cells: **13px+** with comfortable vertical padding.

## 6. Security & Privacy
- Bind local HTTP server strictly to `127.0.0.1` (localhost only — never expose payroll data on LAN `0.0.0.0`).
- Zero plaintext secrets committed to git; parameterized SQL queries only (zero string-interpolated user input in SQL).
- No telemetry, no external cloud calls, no third-party analytics inside the HRMS app.
