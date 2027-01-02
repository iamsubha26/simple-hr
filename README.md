<div align="center">

<img src="docs/assets/simple-hr-icon.png" alt="Simple HR — Free Open-Source HRMS & Payroll Software Icon" width="112" height="112" />

# Simple HR `v3.7 Final Build`

**Free, Open-Source, Zero-Config HRMS & Indian Payroll Software for Windows 11, macOS, Linux & Mobile LAN**

*Developed & Designed by **Subhabrata Maity** · Offline-first, encrypted local storage, zero npm dependencies, and 100/100 Enterprise QA/QC verified.*

**`MIT License`** · **`0 npm Dependencies`** · **`Windows 11 / macOS / Linux / Mobile LAN`** · **`Single Portable data/ Folder`** · **`1-Click Google Drive Sync`** · **`hr.local HTTPS Local Share`** · **`100/100 Enterprise QA/QC Pass`**

[Screenshots](#-screenshots--ui-tour) • [Key Features](#-key-features) • [How to Install](#-how-to-install--run) • [Mobile Local Share](#-mobile-access-via-local-share-hrlocal) • [Portable Database](#-single-folder-portable-database) • [Contributing](#-open-for-collaborators)

<br />

<img src="docs/assets/hero-banner.png" alt="Simple HR Desktop and Mobile Liquid Glass Preview" width="100%" />

</div>

---

## What Is Simple HR?

**Simple HR** is a fast, self-hosted, **offline-first HRMS, Attendance, and Indian Payroll Management System** built around one principle: ***Simple, Robust, Easy, Clean, Professional.***

Unlike bloated cloud ERPs that charge per-employee subscriptions or require Docker, Python, or database servers, **Simple HR** launches in one click with **zero external npm dependencies** and keeps 100% of your company's encrypted data inside a **single portable `data/` folder** on your computer, USB drive, or external SSD.

Designed for growing Indian SMEs, retail chains, clinics, schools, offices, and HR/MIS teams, Simple HR delivers **Reverse CTC & Gross-to-Net payroll, 2026 Indian statutory compliance (EPFO ECR, ESIC, West Bengal P.Tax, TDS, FnF & Gratuity), Employee 360° PII Vault, 27-column Excel bulk updates, Reports Studio, 1-click Google Drive encrypted sync, Gemini Smart Assistant, and instant Mobile LAN sharing (`hr.local`)**.

---

## 📸 Screenshots & UI Tour

### Colorful Desktop Command Center & Multi-Accent UI
Vibrant emerald-teal-indigo hero banner, 4 WCAG 2.2 AA multi-accent KPI cards, gradient payout trend chart, colorful per-branch progress bars, semantic sidebar icon badges, frosted Liquid Glass sticky topbar, and a GPU-accelerated aurora progress loader with branded skeletons.

<img src="docs/assets/desktop-dashboard.png" alt="Simple HR Desktop Colorful Dashboard UI" width="100%" />

### Mobile Liquid Glass UI & Employee 360° Inspector
Built specifically for phones over LAN (`hr.local:4343`): floating iOS-style Liquid Glass bottom tab dock (`Home`, `Payroll`, `Staff`, `Attend`, `More`), clean 3-layer employee cards, dock-safe circular AI orb, and slide-up bottom-sheet Employee 360° Inspector with 30-second audited PII reveal.

<img src="docs/assets/mobile-liquid-glass.png" alt="Simple HR Mobile Liquid Glass UI and Employee 360 Inspector" width="100%" />

### Offline-First Portable & Local Share Architecture
Every record stays encrypted inside `data/`. Run locally on `127.0.0.1`, share securely on your office Wi-Fi via `hr.local`, or enable optional 1-click AES-256-GCM Google Drive Sync.

<img src="docs/assets/offline-architecture.png" alt="Simple HR Offline-First Portable Architecture" width="100%" />

---

## ✨ Key Features

| Module | What You Get Out of the Box |
| :--- | :--- |
| **Colorful Desktop & Mobile Liquid Glass UI** | Multi-accent WCAG 2.2 AA Light & Dark themes, frosted Liquid Glass sticky chrome, GPU-only aurora top loader with anti-flash timing, contextual boot skeletons, `⌘K` Quick Search, and a dedicated Mobile Liquid Glass bottom dock + 3-layer cards. |
| **Monthly Payroll & Reverse CTC Engine** | Exact **Gross-to-Net** and **Reverse CTC-to-Gross** payroll with Original CTC tracking, 4-Step Payroll Wizard, Pro-Rata Attendance, LOP, Extra Work Cap, Advances/Loans, Locked-Month mutation guards, Left-employee exclusion, Bank Bulk CSV/XLSX, and A4 Printable Payslips. |
| **2026 Indian Statutory Compliance** | Built-in **EPFO ECR** exports, **ESIC Monthly Contribution (MC)**, **West Bengal Professional Tax (Form III)** slab calculator & tester, **TDS (New/Old Regime)**, and **Full & Final (FnF) Settlement & Gratuity** restricted cleanly to Left employees. |
| **Employee 360° & Audited PII Vault** | Instant 360° Quick-Inspector drawer showing Monthly CTC, 50% Labour Code Basic check, latest payroll snapshot, audit history, and **30-second audited PII reveal** (PAN, Aadhaar, Bank A/C, IFSC, UAN, ESIC IP) encrypted at rest with AES-256-GCM. |
| **27-Column Bulk Excel & Gated Master Editor** | Native zero-dependency `.xlsx` export of all 27 employee columns, bulk update of existing staff (including employee code renaming & swaps), and a gated **Master Editor** with drag-and-drop auto-serial codes, department filters, and PF/ESI/P.Tax toggles. |
| **Attendance & Leaves Hub** | 3-tab Attendance & Leave Command Hub (`Daily Attendance`, `Leave Requests & CL Balances`, `Monthly Summary`), quick flag pills, late-mark deduction rules, and real-time sync into Monthly Payroll. |
| **Reports Studio (Multi-Year 1Y–5Y / FY)** | **8 enterprise templates** with drag-and-drop column reordering, live preview, and zero-dependency exports to **Excel (`.xlsx`), PDF (`.pdf`), CSV, and JSON** across Active Month, Full Financial Year, 1Y–5Y Bulk, All-Time, or Custom Date Ranges. |
| **1-Click Local Share (`hr.local:4343`)** | Share your workspace securely with phones & tablets on your office Wi-Fi via **Zero-Config HTTPS + Bonjour/mDNS (`hr.local`)**, automatic LAN IP detection, iOS Root CA profile download, and a live device activity monitor. |
| **Built-In Google Drive Sync & Full Backups** | 1-click **Google Drive OAuth 2.0 PKCE** sync with client-side **AES-256-GCM** encryption + auto-detected offline Sync Folder (Google Drive Desktop, OneDrive, iCloud, Dropbox) + SHA-256-verified full `.zip` Export/Import. |
| **Smart Assistant & On-Device AI Hub** | Dedicated **Smart Assistant** with Gemini multi-key vault & automatic 429 failover, **Constant Branch Rules**, zero-PII prompt filtering, plus an on-device AI sentinel bell & self-learning health monitor. |
| **Enterprise 5-Role RBAC & Hardening** | Strict 5-role permissions (`Super Admin`, `HR Manager`, `Accountant`, `Auditor`, `Staff ESS`), scrypt password hashing, CSRF guards, CSP headers, corrupt-store auto-recovery, and 10 MB audit log rotation. |

---

## 🚀 How to Install & Run

**No manual Node.js setup, no `npm install`, no Python, and no admin rights required.**

### Step 1: Download Simple HR
Clone the repository with Git:
```bash
git clone https://github.com/iamsubha26/simple-hr.git
cd simple-hr
```
Or click **Code → Download ZIP** on GitHub and extract it anywhere (internal drive, USB stick, or external SSD).

### Step 2: Launch with One Click

| Operating System | Start Simple HR | Stop Simple HR | What Happens Automatically |
| :--- | :--- | :--- | :--- |
| **Windows 11 / 10** | Double-click **`Start_HRMS.bat`** | Double-click **`Stop_HRMS.bat`** | Checks for Node.js 18+; if missing, auto-downloads portable **Node.js v22 LTS** into `vendor/node/` with zero admin rights, initializes `data/`, and opens Simple HR in your browser. |
| **macOS (Apple Silicon & Intel)** | Double-click **`Start_HRMS.command`** | Double-click **`Stop_HRMS.command`** | Verifies Node.js 18+ (or auto-bootstraps portable Node into `vendor/node/`), starts the local ACID server, and opens Simple HR automatically. |
| **Linux (Ubuntu / Debian / Fedora / Arch)** | Run **`./Start_HRMS.sh`** | Run **`./Stop_HRMS.sh`** | Verifies Node.js 18+ (or portable Node in `vendor/node/`), starts the local server, and opens your browser. |

> **macOS First-Time Note:** If macOS Gatekeeper asks before running `Start_HRMS.command`, right-click `Start_HRMS.command` → **Open** (or run `chmod +x Start_HRMS.command` once in Terminal).

### Step 3: Terminal / Developer Launch (Any OS)
If you already have **Node.js 18+** installed:
```bash
node scripts/auto_launch.js
```
Simple HR starts locally on `127.0.0.1:4321` (auto-selecting a free port if busy) and opens in your default browser.

### Default Demo Sign-In Accounts (First Launch)
Fresh installs start 100% blank with a guided **First-Time Company Setup Wizard** and 5 local RBAC accounts (changeable anytime in **Backups & Access**):

| Role | Username | Default Password | Access Scope |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `admin` | `Admin@2026` | Full system, company, payroll, backups & security |
| **HR Manager** | `hr` | `Hr@2026` | Employees, attendance, leaves, increments & payroll prep |
| **Accountant** | `accounts` | `Acc@2026` | Monthly payroll, bank exports, statutory compliance & reports |
| **Auditor** | `auditor` | `Audit@2026` | Read-only audit trail, compliance & reports |
| **Employee Portal (ESS)** | `staff` | `Staff@2026` | Strictly isolated to own profile & payslips |

---

## 📱 Mobile Access via Local Share (`hr.local`)

Want to view dashboards, approve leaves, or inspect Employee 360° profiles from your iPhone or Android on the same office Wi-Fi?

1. Open **Local Share** in the desktop sidebar and toggle **Local Share ON**.
2. Simple HR automatically starts a local **HTTPS (`:4343`) + Bonjour/mDNS** responder and displays your direct LAN IP and `hr.local:4343` QR/link.
3. On iPhone/iPad, tap **Download Root CA Profile** once (then enable trust under *Settings → General → About → Certificate Trust Settings*) for full green-padlock HTTPS on `hr.local:4343`.
4. Enjoy the native **Mobile Liquid Glass UI** with floating bottom dock and touch-friendly bottom sheets.

---

## 📦 Single-Folder Portable Database

Moving Simple HR between Windows, macOS, Linux, or an external SSD takes **one copy-paste**:

```text
simple-hr/
└── data/                     <-- 100% of your company data lives here
    ├── hrms_store.json       (Atomic JSON ACID database — zero config)
    ├── users_auth.json       (5-Role RBAC scrypt credentials)
    ├── .hrms_secret.key      (AES-256-GCM PII encryption key)
    ├── audit_log.jsonl       (Immutable compliance audit trail)
    └── backups/              (Timestamped restore points & auto-recovery)
```

> **Copy `data/` → Paste into Simple HR on any other Windows, macOS, or Linux machine → Every company, branch, employee, payroll run, increment, and user account transfers intact.**

*(Optional PostgreSQL 16 mode is also supported with automatic Zero-Config Atomic JSON ACID fallback.)*

---

## ✅ Enterprise QA/QC & Security Verification

Every release is verified against our zero-dependency unit test suite, repository security gate, and 4-pillar **100/100 Enterprise Audit** (see [Full Audit Report](docs/FULL_ENTERPRISE_AUDIT_QA_QC_REPORT.md)):

```bash
node scripts/release_security_gate.js
node tests/unit_core_engines.js
node tests/full_enterprise_audit.js
```

---

## 🤝 Open for Collaborators

**Simple HR is open source and welcomes collaborators!** Whether you're an HR domain specialist, Node.js developer, UI/UX designer, or Indian statutory compliance expert, your contributions are welcome.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for our coding standards (**zero external dependencies**, **Cross-OS + Single `data/` Folder**, strict CSP, and **100/100 audit gate**).
- Use `.github/ISSUE_TEMPLATE/` to report bugs or propose new features.
- Fork the repo, run `node tests/full_enterprise_audit.js`, and submit a Pull Request.

---

## 📄 Copyright & License

- **Software:** Simple HR (`v3.7 Final Build`) — see [CHANGELOG.md](CHANGELOG.md)
- **Author & Designer:** **Subhabrata Maity**
- **License:** **[MIT License](LICENSE)** — Copyright © 2026 **Subhabrata Maity**. Free for personal, commercial, and open-source use with attribution.

---

<sub>**Keywords:** Simple HR, free open source HRMS India, payroll software India 2026, self-hosted HR software Windows macOS Linux, EPFO ECR generator, ESIC monthly contribution calculator, West Bengal Professional Tax Form III, Reverse CTC salary calculator, offline portable payroll software, zero dependency Node.js HRMS, Liquid Glass HR UI, hr.local LAN payroll app.</sub>
