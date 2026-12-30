<div align="center">

<img src="docs/assets/simple-hr-icon.png" alt="Simple HR — Free Open-Source HRMS & Payroll Software Icon" width="128" height="128" />

# Simple HR `v3.7 Final Build`

**Free, Open-Source, Zero-Config HRMS & Payroll Software for Windows 11, macOS & Linux**

*Developed & Designed by **Subhabrata Maity** using AI · Thoroughly tested for everyday use & updated monthly as needed.*

**`Release v3.7 Final Build`** · **`On-Device AI Hub`** · **`1-Click Google Drive Cloud Sync`** · **`MIT License`** · **`Windows 11 / macOS / Linux`** · **`Zero npm Dependencies`** · **`Zero Python Required`** · **`Single Portable data/ Folder`** · **`Global Month & Year Switcher`** · **`Multi-Year Reports Studio (1Y–5Y / FY / All-Time)`** · **`100/100 Enterprise QA/QC Pass`** · **`Open for Collaborators`**

[Key Features](#-key-features) • [One-Click Install](#-one-click-installation) • [Portable Database](#-single-folder-portable-database) • [Biometric Setup](#-biometric-attendance-secureye--ebkn-m61) • [Customization](#-customization--extensibility) • [Collaborate](#-open-for-collaborators)

</div>

---

## What Is Simple HR?

**Simple HR** is a fast, self-hosted, **offline-first HRMS, Attendance, Biometric, and Indian Payroll Management System** engineered around one motto: ***Simple, Robust, Easy, Clean, Professional.***

Unlike heavy ERP suites that require cloud subscriptions, Docker stacks, Python runtimes, or complex database administration, **Simple HR** runs anywhere out of the box with **zero external npm dependencies** and stores 100% of your company's encrypted data inside a **single portable `data/` folder**.

Whether you manage a growing SME, retail chain, clinic, school, factory, or corporate HR & MIS desk in India, Simple HR handles **Reverse CTC salary structuring, 2026 Indian statutory compliance (EPFO ECR, ESIC, Professional Tax, TDS), biometric device sync, bulk Excel onboarding, bank payout files, and A4 payslips** right from your browser on `127.0.0.1`.

---

## ✨ Key Features

| Module | What You Get Out of the Box |
| :--- | :--- |
| **Unified Full Data Export & Import** | Export 100% of your company setup (profile, logo, branches, employees, payroll, increments, biometric devices, encrypted PII key, accounts & audit log) into **one SHA-256-verified `.zip` file**. Import that single file on any other Windows, macOS, or Linux device — even right on the **First-Time Setup Screen** — to restore everything identically in 1 click. |
| **Company, Logo & Branch Hub** | Guided **First-Time Company Creation Wizard** on fresh installs, multi-company switcher, **Company Logo Upload** (auto-shown in sidebar, login screen & A4 payslips), statutory registration codes (GSTIN/PAN/TAN/PF/ESIC/PT), and full **Branch CRUD** synced across all modules. |
| **Monthly Payroll & Reverse CTC** | Auto-calculates Gross-to-Net and **Reverse CTC-to-Gross** payroll with Pro-Rata Attendance, LOP, Over-Time, Arrears, Loans/Advances, Bank Bulk Payout CSV/XLSX, UTR Reconciliation, and A4 Printable Payslips. |
| **2026 Indian Statutory Compliance** | Built-in **EPFO ECR** text/Excel exports, **ESIC Monthly Contribution (MC)**, **West Bengal Professional Tax (Form III)**, **TDS (New/Old Regime & Form 130)**, and **2-Day Full & Final (FnF) / Gratuity** settlements. |
| **Biometric Attendance & Device Hub** | Native **Secureye / EBKN M61** protocol support (`FkWeb` HTTP JSON, F500 WebSocket, LogClient TCP XML), **1-Click LAN Auto-Discovery**, permanent Device Serial Number (`DeviceSN`) CRUD, searchable/sortable **Employee PIN Mapper**, and **Auto-Arrange Biometric Excel Importer**. |
| **Employee 360° & Bulk Excel Suite** | Complete Employee 360° profile drawer, native OOXML **`.xlsx` Sample Template / Bulk Export / Bulk Upload**, In-App Multi-Select Bulk Edit, and an **On-Device AI Data Fixer** (`127.0.0.1` loopback only — deterministic rules + optional local Ollama/LM Studio). |
| **Increments & YoY Progression** | Financial-Year Increment Register and interactive **Year-on-Year (YoY) Progression Matrix** with automatic Reverse CTC recalculation. |
| **Smooth Wide-Table Navigation** | Built for standard vertical-wheel mice across every screen: auto-appearing **Top Synchronized Scrollbar (`⇤ ‹ › ⇥`)**, mouse-wheel horizontal scroll over table headers, `Shift + Wheel`, click-and-drag panning, sticky Employee columns, and scroll-position memory. |
| **Enterprise Security & Audit** | **5-Role RBAC** (`Super Admin`, `HR Manager`, `Accountant`, `Auditor`, `Staff ESS`), **AES-256-GCM PII Encryption Vault** (PAN, Bank A/C, Aadhaar), scrypt password hashing, HMAC-SHA256 biometric replay protection, immutable append-only audit logs, and 1-click backups. |

---

## 🚀 One-Click Installation

**No manual Node.js setup, no `npm install`, no Python, no admin rights required.**

### 1. Download Simple HR
Clone this repository using Git, or click **Code → Download ZIP** on GitHub and extract the folder anywhere (internal drive, USB stick, or external SSD).

### 2. Double-Click Your OS Launcher

| Operating System | One-Click Start | One-Click Stop | How It Works |
| :--- | :--- | :--- | :--- |
| **Windows 11 / 10** | Double-click **`Start_HRMS.bat`** | Double-click **`Stop_HRMS.bat`** | Checks for Node.js 18+; if missing, automatically downloads portable **Node.js v22 LTS** into `vendor/node/` with zero admin rights, initializes `data/`, and opens Simple HR in your browser. |
| **macOS (Apple Silicon & Intel)** | Double-click **`Start_HRMS.command`** | Double-click **`Stop_HRMS.command`** | Enforces Node.js 18+ (or auto-bootstraps portable Node into `vendor/node/`), starts the local ACID server, and opens your browser. |
| **Linux (Ubuntu, Debian, Fedora, Arch)** | Run **`./Start_HRMS.sh`** | Run **`./Stop_HRMS.sh`** | Enforces Node.js 18+ (or portable Node in `vendor/node/`), starts Simple HR, and launches Simple HR locally on port `8787`. |

### 3. Developer / Terminal Launch (Any OS)
```bash
node scripts/auto_launch.js
```

### Default Local Sign-In Roles (First Launch)
Simple HR ships with 5 ready-to-test local RBAC accounts (changeable anytime in-app):
- **Super Admin:** `admin` / `Admin@2026`
- **HR Manager:** `hr` / `Hr@2026`
- **Accountant:** `accounts` / `Acc@2026`
- **Auditor:** `auditor` / `Audit@2026`
- **Staff Self-Service (ESS):** `staff` / `Staff@2026`

---

## 📦 Single-Folder Portable Database

Moving Simple HR from Windows to macOS, from an office desktop to a laptop, or onto an external SSD takes **one copy-paste**:

```text
simple-hr/
└── data/                     <-- 100% of your company data lives here
    ├── hrms_store.json       (Atomic JSON ACID database — zero config)
    ├── users_auth.json       (5-Role RBAC scrypt credentials)
    ├── .hrms_secret.key      (AES-256-GCM PII encryption key)
    ├── audit_log.jsonl       (Immutable compliance audit trail)
    └── backups/              (Timestamped restore points)
```

> **Copy `data/` → Paste into Simple HR on any other Windows, macOS, or Linux machine → Every employee, payroll run, increment, attendance log, biometric device, and user account transfers intact.**

*(Optional PostgreSQL 16 mode is also supported seamlessly if you prefer an external SQL backend, with automatic Zero-Config Atomic JSON ACID fallback.)*

---

## 🖐️ Biometric Attendance (Secureye / EBKN M61)

1. Open **Biometric & Ops Hub** in Simple HR.
2. Click **Scan LAN** to auto-discover biometric terminals on your local network, or register any device permanently by its **Serial Number (`DeviceSN`)**.
3. Use the **Employee Biometric PIN Mapper** (with instant search, department filter, and sorting) to link terminal User IDs to employee records.
4. Pull live punches via `FkWeb` HTTP (`POST /ebkn`), optional LAN listeners (`HRMS_BIO_LAN=1` for F500 WebSocket `:8089` and LogClient TCP XML `:5005`), or drop any messy biometric Excel export into the **Auto-Arrange Biometric Importer**.

---

## 🎨 Customization & Extensibility

Simple HR is built to be customized cleanly without breaking future monthly updates:

- **In-App Policy Engine (`Customize Rules`):** Edit PF/ESIC wage ceilings, employer/employee rates, Professional Tax slabs, TDS regime rules, late-mark deduction ratios (e.g., 3 lates = 0.5 day), CL/SL/EL leave accruals, shift timings, and company/branch details directly in the UI.
- **Light & Dark Fintech Themes:** Toggle instantly from the top bar (`☾ Dark` / `☀ Light`), or customize CSS variables in `app/public/styles.css`.
- **Clean Modular Architecture (Zero Build Step):**
  - `app/server.js` — Native Node.js HTTP API, RBAC, security headers, static server
  - `app/lib/` — Pure JS engines (`payroll_engine.js`, `xlsx_engine.js`, `biometric_engine.js`, `ebkn_protocol.js`, `lan_discovery.js`, `employee_bulk_engine.js`, `local_ai_fixer.js`)
  - `app/public/` — Vanilla HTML/CSS/JS SPA (`index.html`, `styles.css`, `app.js`, `modules_extra.js`, `favicon.png`, `icon-192.png`, `manifest.json`)
  - `scripts/` — Cross-OS zero-config launchers (`auto_launch.js`, `windows_bootstrap.ps1`)
  - `tests/` — Full regression & 100/100 Enterprise Audit, QA & QC Suite

---

## ✅ Enterprise QA/QC Test Suite

Every release is verified against a 4-pillar **100/100 Enterprise Audit** (Functional + 60-request Concurrency Stress Test, Security/RBAC/PII Vault, Cross-OS Portability, and Zero-Defect QC Gate — see [Full Audit Report](docs/FULL_ENTERPRISE_AUDIT_QA_QC_REPORT.md)):

```bash
node tests/full_enterprise_audit.js
```

---

## 🤝 Open for Collaborators

**Simple HR is open source and welcomes collaborators!** Whether you're an HR domain expert, Node.js developer, UI/UX designer, statutory compliance specialist (additional Indian state Professional Tax slabs or international payroll rules), or biometric hardware engineer, your contributions are welcome.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for our coding standards, **Cross-Platform + Single `data/` Folder** rule, and 100/100 audit gate.
- Use `.github/ISSUE_TEMPLATE/` to report bugs or propose new features.
- Fork the project, run `node tests/full_enterprise_audit.js`, and open a Pull Request!

---

## 📄 Copyright & Open-Source License

- **Software:** Simple HR (v2.12 Enterprise Edition) — see [CHANGELOG.md](CHANGELOG.md)
- **Author & Designer:** Developed and designed by **Subhabrata Maity** using AI.
- **Maintenance:** Thoroughly tested for everyday operational use and updated monthly as needed.
- **License:** Released under the **[MIT License](LICENSE)** — Copyright © 2026 **Subhabrata Maity**. Free for personal, business, and open-source use with attribution.

---

<sub>**Search Keywords:** Simple HR, free open source HRMS India, payroll software India 2026, self-hosted HR software Windows macOS Linux, EPFO ECR generator, ESIC monthly contribution calculator, West Bengal Professional Tax Form III, Reverse CTC salary calculator, Secureye biometric attendance software, EBKN M61 protocol Node.js, offline portable payroll software, zero dependency Node.js HRMS.</sub>
