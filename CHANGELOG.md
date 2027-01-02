# Changelog — Simple HR

All notable releases of **Simple HR** (by **Subhabrata Maity**) are documented here. Every release passes `node tests/full_enterprise_audit.js` at **100 / 100 PASS (0 P0/P1 defects)**.

## [v3.7 Final Build — Desktop & Mobile Liquid Glass + Local Share Refresh] — 2027-01-02

### Highlights
- **Colorful Desktop Command Center & Aurora Loader (`?v=85`):**
  - Added multi-accent WCAG 2.2 AA Light & Dark palette (Emerald, Indigo, Violet, Cyan, Amber, Rose), semantic sidebar icon badges, frosted Liquid Glass sticky topbar/table headers, vibrant emerald-teal-indigo Dashboard Command Center hero, gradient SVG payout trend chart, and colorful per-branch progress bars.
  - Upgraded `window.UI_LOADER` with GPU-only aurora top progress bar (`110ms` anti-flash delay + `.finishing` burst), branded spinning-ring boot splash, layout-matched contextual skeletons (`dashboard` | `table` | `cards`), and `withButton()` inline spinner double-submit guard.
- **Mobile Liquid Glass UX Overhaul:**
  - Added floating iOS-style Liquid Glass bottom tab dock (`#mobile-bottom-dock`), 3-layer employee cards, dock-safe circular AI orb, bottom-sheet drawers, and iOS safe-area inset support.
- **Zero-Config Local Share (`hr.local:4343`) & Employee 360° Fix:**
  - Added 1-click Local Share with HTTPS TLS, Bonjour + UDP 5353 mDNS responder across all active LAN subnets, iOS 365-day Root CA profile, and live activity monitor.
  - Fixed `data-emp-360` and `data-mcard-360` DOM attribute lookup so Employee 360° Inspector opens reliably on both desktop and mobile.
- **GitHub Documentation & Visual Showcase:**
  - Updated `README.md` with new desktop/mobile/architecture showcase images in `docs/assets/`, complete feature matrix, and step-by-step installation guide.

## [v3.7 Final Build] — 2026-12-30

### Highlights
- **1-Click Google Drive Cloud Sync & Zero-Config Sync Folder:**
  - Built native zero-dependency Google Drive OAuth 2.0 PKCE + Drive API v3 integration with automatic **AES-256-GCM** encryption, automatic token refresh, **Auto-Sync on Save**, and 1-button **Smart Sync** (auto push/pull with conflict protection & pre-restore safety snapshots).
  - Added 1-click `credentials.json` import plus auto-detected offline Sync Folder support (Google Drive for Desktop, OneDrive, iCloud Drive, Dropbox) across Windows 11, macOS, and Linux.
- **Dedicated On-Device AI Intelligence Hub & Self-Learning AI Sentinel:**
  - Launched dedicated **AI Intelligence** sidebar view (`data-view="ai"`) with live system health score, real-time payroll/compliance/database error detection, interactive on-device Q&A, self-learning feedback brain, header notification bell, and non-blocking pop-up alerts.
- **Enterprise Hardening (Fixes #6–#10):**
  - Added corrupt-store auto-recovery from latest valid backup, 10 MB audit log rotation, HTTP Slowloris timeouts, sanitized 500 responses, bounded session store with expiry pruning & password-change revocation, and dedicated core engine unit test suite (`tests/unit_core_engines.js`, 10/10 PASS).

## [v2.14] — 2026-12-30

### Highlights
- **Modern Global Loader & Skeleton Shimmer System:**
  - Added fixed top-edge slim animated progress bar (`#global-top-loader`) wired automatically into workspace boot, company switching, active period switching, navigation, and report exports via `window.UI_LOADER`.
  - Replaced flat text loading placeholders with a branded boot splash card and reusable animated skeleton shimmer cards (`.boot-loader-card`, `.skel-card`, `.skel-line`) across async views.
- **Unified Design System Across All 11 Views:**
  - Upgraded the 4 remaining legacy flat views (**Employees Directory**, **Increments & YoY**, **Compliance & Exports**, and **Biometric & Ops Hub**) with matching compact colored hero banners (`.mod-hero`), live KPI strips, active company/period pills, and plain-English subtitles.
- **Decluttered Topbar, Compact Sidebar & Readability Polish:**
  - Tucked `#isolation-pill` and `#qa-pill` into a sleek `System Healthy` topbar popover (`<details class="sys-status-menu">`) so the header stays clean without wrapping.
  - Tightened sidebar vertical rhythm so all 11 navigation items, both global switchers, and Sign Out fit comfortably on standard laptop screens, and simplified sidebar footer text to plain English (`Encrypted Local Storage · Private & Offline`).
  - Fixed hardcoded light backgrounds in dark mode (`.cell-input`, `.btn-danger`, payroll table columns, active selections) and raised micro-font floors to `>= 11px`.

## [v2.13] — 2026-12-30

### Highlights
- **Universal Active Period (Month & Year) Switcher in Sidebar:**
  - Mirrors the Global Company Switcher right below it in the sidebar — pick any **Month** (`Jan`–`Dec`) and **Year**, or click **Now** to jump directly to the real-world current month.
  - Switching the Active Period immediately reacts across the entire software: **Overview Dashboard**, **Monthly Payroll**, **Attendance & Leaves**, **Compliance & Exports**, **Biometric & Ops Hub**, and **Reports Studio**, with per-company persistence in browser storage.
  - Selecting an uninitialized month shows a clean **Initialize Month** card (and a sidebar `+ Init` button) to create that exact `YYYY-MM` payroll run in 1 click without silently falling back to an older month.
- **Multi-Year & Bulk Period Engine in Reports Studio:**
  - Added 9 period scopes across **Excel (`.xlsx`)**, **PDF (`.pdf`)**, **CSV (`.csv`)**, and **JSON (`.json`)**: **Active Month (Synced to Sidebar)**, **Full Financial Year (Apr–Mar)**, **Bulk 1 Year (12m)**, **Bulk 2 Years (24m)**, **Bulk 3 Years (36m)**, **Bulk 4 Years (48m)**, **Bulk 5 Years (60m)**, **All-Time History**, and **Custom Month Range (`From` – `To`)**.
  - Automatically prepends the **Payroll Month (`period`)** column on multi-month / multi-year payroll, bank payout, statutory, attendance, and branch cost reports, and filters Leave Register & FY Increments cleanly by period scope.

## [v2.12] — 2026-12-30

### Highlights
- **Reports Studio & Custom Export Center (`Reports Studio`):**
  - **8 Enterprise Report Templates:** Monthly Payroll Register, Bank Salary Transfer Sheet, Employee Master Directory, PF / ESIC / P.Tax Statutory Register, Monthly Attendance Summary, Leave Register & CL Balances, FY Increments & Appraisal Report, and Branch & Department Cost Analytics.
  - **Interactive Column Customization:** Toggle any column on/off grouped by category, reorder selected columns (`←` / `→` / `×`), apply 1-click presets (`Recommended`, `Select All`, `Key 6 Only`), and auto-save per-report column preferences in browser storage.
  - **4 Zero-Dependency Export Formats:** Native multi-sheet **Excel (`.xlsx`)** (Data + `Report_Summary` sheet), Native multi-page tabular **PDF (`.pdf`)** (auto Landscape/Portrait, color banner, totals row, page numbers), Excel-ready UTF-8 BOM **CSV (`.csv`)**, and structured **JSON (`.json`)**.
  - **Live Preview, Smart Filters & RBAC PII Protection:** Instant preview table with 4 KPI cards, optional Totals footer, Month/FY/Branch/Department/Status/Search/Sort filters, and automatic Bank/PAN/Aadhaar masking with admin-only unmask toggle.

## [v2.11] — 2026-12-30

### Highlights
- **Colorful 3-Tab Attendance & Leave Command Hub:** Reorganized Attendance & Leaves into 3 sleek tabs (`Daily Attendance`, `Leave Requests & CL Balances`, `Monthly Summary`), quick flag pills, live search/filters, and Light+Dark mode polish.

## [v2.10] — 2026-12-30

### Highlights
- **4-Zone Executive Monthly Payroll Command Center:** Clean hero summary, step-by-step action toolbar, interactive payroll ledger with quick filters, and one-click payslip/export controls.

## [v2.9] — 2026-12-30

### Highlights
- **4-Tab Beginner-Friendly Customize Rules & Policies Hub:** Streamlined PF/ESIC/P.Tax, Attendance/Leave, Payroll Cycles, and Company Policy configuration into 4 clear guided tabs.

## [v2.8] — 2026-12-30

### Highlights
- **Global Company Switcher Everywhere:** Persistent sidebar dropdown (`Active Company`) + quick `+` button + `Cmd+K` command palette let you switch companies from any screen in 1 click.
- **100% Isolated Per-Company Workspaces:** Switching companies automatically swaps every module's data — Employees, Monthly Payroll, Increments, Attendance & Leaves, Branches, Biometric Devices/Punches, Arrears/Loans, FnF, Tax Declarations, Policies, and Company Logo/Branding — with zero cross-company data leakage.
- **Clean, Organized 3-Tab Organization Hub (`Company & Branches`):**
  1. **Companies & Branches (Master-Detail):** Left panel lists all companies with live per-company stats (`staff · branches · months`) and instant `Switch` button; right panel lets you add, edit, or delete branches for **any selected company (active or inactive)** cleanly.
  2. **Company Profile & Logo:** Focused Identity/Contact & Statutory Registrations form with Logo upload/removal.
  3. **Data Export & Import:** Dedicated 1-file SHA-256 verified full-setup migration panel (exports/imports all company workspaces together).
- **Dynamic Branches & Empty-Workspace Polish:** Removed all hardcoded branch arrays across Dashboard, Payroll, Attendance, and Employee forms, and added clean zero-month empty states for newly created companies.
- **Enterprise QA/QC Certification:** **100 / 100 PASS** including automated end-to-end Multi-Company Workspace Isolation, Switching, and Inactive-Company Branch CRUD verification.

## [v2.7] — 2026-12-30

### Highlights
- **Unified Full Data Export & Import System (1-File Device-to-Device Migration):** Export 100% of your company setup (company profile, logo, branches, employees, monthly payroll runs, increments, attendance, biometric devices/PINs, AES-256 PII encryption key `.hrms_secret.key`, 5-role RBAC accounts `users_auth.json`, and `audit_log.jsonl`) into **one SHA-256-verified `.zip` bundle** (`SimpleHR-FullData-<Company>-<Date>.zip`).
- **1-Click Restore Anywhere (Including First-Time Setup Screen):** Import that single `.zip` file on any fresh Windows 11, macOS, or Linux machine — either right from the **First-Time Company Setup Wizard** or inside **Company & Branches** — to automatically restore everything identically with zero restart required (live security key reload + session refresh + automatic pre-import safety backup).
- **Tamper-Proof Integrity Verification:** Every exported file carries a SHA-256 digest in `manifest.json`; corrupted or modified bundles are rejected before touching `data/`.
- **Enterprise QA/QC Certification:** **100 / 100 PASS** including automated end-to-end Unified Export/Import round-trip, SHA-256 tamper rejection, and fresh-directory restore verification.

## [v2.6] — 2026-12-30

### Highlights
- **First-Time Company Creation Wizard:** Fresh installations automatically prompt the user to create their company profile, upload a logo, and configure their Head Office / branches before entering the dashboard.
- **Dedicated Company & Branches Manager (`Company & Branches`):** Create multiple companies, switch active company in 1 click, edit company profile & statutory codes (GSTIN, PAN, TAN, EPFO, ESIC, PT), and add/edit/delete operating branches with automatic sync across Employees, Monthly Payroll, Attendance, Increments, and Bulk Excel templates.
- **Company Logo Upload & Branding:** Upload PNG, JPG, WebP, or SVG logos (client-side auto-optimization + server-side SVG XSS sanitization, stored strictly inside the single portable `data/` folder). Displays automatically in the sidebar, login gate, and A4 printable payslips.
- **Enterprise QA/QC Certification:** **100 / 100 PASS** including automated tests for first-time company onboarding, SVG XSS protection, logo upload, and branch CRUD.

## [v2.5] — 2026-12-29

### Highlights
- **Windows 11 One-Click Auto-Installer (`Start_HRMS.bat` + `scripts/windows_bootstrap.ps1`):** Double-click to launch on any fresh Windows 11/10 PC—automatically enforces Node.js 18+ and downloads a portable Node.js v22 LTS runtime into `vendor/node/` with zero admin rights, zero npm install, and zero Python required.
- **Cross-Platform Parity (Windows 11, macOS, Linux):** Unified zero-config launchers (`Start_HRMS.bat`, `Start_HRMS.command`, `Start_HRMS.sh`) and 100% relative portable paths.
- **Single Portable `data/` Database Folder:** All persistent data (`hrms_store.json`, `users_auth.json`, `.hrms_secret.key`, `audit_log.jsonl`, `backups/`) is strictly consolidated inside `data/` so one copy-paste moves your entire HR & payroll database to any device.
- **Smooth Wide-Table Horizontal Navigation:** Auto-appearing top synchronized scrollbar (`⇤ ‹ › ⇥` click or press-and-hold glide), mouse-wheel horizontal scroll on table headers & top bar, `Shift + Wheel`, click-and-drag pan, scroll-position memory on inline edits, and sticky Employee columns across every wide table and drawer.
- **Secureye / EBKN M61 Biometric Attendance & Total Device Management:** LAN auto-discovery scanner, permanent `DeviceSN` CRUD, `FkWeb` / F500 / LogClient protocol adapter, searchable/sortable Employee Biometric PIN Mapper, and Auto-Arrange Biometric Excel Importer.
- **Employee 360° & Bulk Excel Suite + On-Device AI Fixer:** Fixed Employee 360° drawer, native OOXML `.xlsx` Sample/Export/Upload engine, multi-select Bulk Edit, and `127.0.0.1`-only AI Data Fixer.
- **Simple HR Branding, App Icons & Open-Source Release:** Custom Simple HR app icons (`favicon.png`, `icon-192.png`, `docs/assets/simple-hr-icon.png`), Web App Manifest, copyright footer by Subhabrata Maity, MIT License, `CONTRIBUTING.md`, and GitHub issue/PR templates.
- **Enterprise QA/QC Certification:** **100 / 100 PASS** across Testing (33+ core tests + 60-request concurrency stress test), Security/Audit (RBAC, AES-256-GCM PII vault, HMAC-SHA256 replay protection), Portability QA, and Zero-Defect QC.
