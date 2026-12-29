# HRMS v2.0 R&D Specification: Secure Biometric Attendance, Auto-Arrange Excel Importer & Employee Bulk AI Engine

All components run strictly inside `/Volumes/Subha_NVME/payroll` with zero external npm dependencies and zero internal-drive writes.

## 1. Secure On-Time Biometric Attendance System (`app/lib/biometric_engine.js`)
- **Device Registry:** Each biometric terminal is registered via `POST /api/biometric/devices` and issued a 48-hex cryptographic token. Only the SHA-256 hash (`token_hash`) is persisted in the store; plaintext tokens are displayed once at registration.
- **Push Endpoints:**
  - `POST /iclock/cdata` — ZKTeco / eSSL ADMS push protocol.
  - `POST /api/biometric/push` — Secure JSON push endpoint.
- **Authentication & Replay Protection:**
  - Mode A: `X-Device-Id` + `X-Device-Token` (constant-time SHA-256 verification).
  - Mode B: `X-Device-Id` + `X-Device-Signature` (`HMAC-SHA256(timestamp + "." + body, token)`) + `X-Device-Timestamp` (strict ±5 minute replay window).
- **On-Time Classification & Debounce:**
  - 3-minute double-tap debounce per employee.
  - Compares first check-in against configured branch shift start and grace window to classify every punch as `on_time`, `grace`, or `late` (calculating exact `late_minutes`).

## 2. Auto-Detect & Auto-Arrange Biometric Excel Importer (`app/lib/xlsx_engine.js` + `app/lib/biometric_engine.js`)
- **Supported Formats:** Native `.xlsx` (OOXML zip/XML parser), `.xls` (HTML/XML spreadsheet exports), `.csv`, `.tsv`, and raw ZKTeco `attlog.dat`.
- **Auto-Detection Pipeline:**
  1. Scans top rows and automatically skips company title/banner rows to locate the true header row.
  2. Auto-detects layout: `punch_log`, `daily_in_out`, or `monthly_matrix` (1..31 day columns).
  3. Fuzzy-matches employee codes and names against the live HRMS directory.
  4. Arranges records deterministically by `Branch → Employee → Date`, computes Present, On-Time, Grace, Late, Late Deduction, and Missed Punch anomalies, and applies to the selected payroll month in one click.
- **Sample Template:** `GET /api/biometric/sample-xlsx?month=YYYY-MM`.

## 3. Employee Bulk Operations Suite & On-Device AI Data Fixer (`app/lib/employee_bulk_engine.js` + `app/lib/local_ai_fixer.js`)
- **Zero Cloud Leakage:** All AI data cleaning runs exclusively on `127.0.0.1`. Employee PII (PAN, Bank A/C, IFSC, UAN, ESIC, salaries) never leaves the local machine.
- **Two-Tier On-Device AI Architecture:**
  - **Tier 1 (Deterministic Rules — Always Active):** Normalizes uppercase PAN/IFSC, strips non-digits from UAN/ESIC/Bank A/C, parses mixed date formats (`DD/MM/YYYY`, Excel serial dates, `DD-Mon-YYYY`) to `YYYY-MM-DD`, normalizes Title Case names, fuzzy-matches Branch/Department names, cleans currency strings (`₹25,000/-` → `25000`), and normalizes `salary_mode` and boolean flags.
  - **Tier 2 (Optional Local LLM Assist — `127.0.0.1` Only):** Auto-detects local Ollama (`:11434`), oMLX (`:8000`), or LM Studio (`:1234`) via `GET /api/ai/local/status` and can assist with ambiguous column/value cleanup while logging every Before → After change for human review before atomic apply.
- **Endpoints:**
  - `GET /api/employees/bulk/sample-xlsx` (2-sheet `.xlsx`: `Employees_Template` + `Field_Guide`)
  - `GET /api/employees/bulk/export-xlsx?unmask=0|1`
  - `POST /api/employees/bulk/parse`
  - `POST /api/employees/bulk/ai-fix`
  - `POST /api/employees/bulk/apply`
  - `POST /api/employees/bulk/edit` (in-app multi-select bulk update)
