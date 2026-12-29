# Refined Structured Prompt — Plug-and-Play HRMS & Payroll System

## Objective
Build a **100% portable, plug-and-play HRMS & Payroll Management System** located exclusively on the external SSD (`/Volumes/Subha_NVME/payroll`). Zero files, caches, databases, logs, temp files, or browser binaries may be written to the internal Mac drive. Opening `Start_HRMS.command` in one click must automatically initialize/start the database, apply schema migrations, launch the HRMS dashboard, and open it in the browser.

## Required Agent Architecture & Governance
1. **Combine 3 Skill Repositories (Installed Offline in `./vendor/` and linked across harnesses):**
   - **Developer (`addyosmani/agent-skills`):** Full SDLC (`/spec`, `/plan`, `/build`, `/test`, `/review`, `/ship`, `/constraints`).
   - **Designer (`pbakaus/impeccable`):** Anti-slop design vocabulary, `PRODUCT.md`, `DESIGN.md`, `critique`, `polish`, `audit`, `harden`.
   - **QA / QC (`fugazi/test-automation-skills-agents`):** All 11 skills (`playwright-e2e-testing`, `a11y-playwright-testing`, `api-testing`, `qa-manual-istqb`, `qa-investigation`, etc.) and 7 specialized QA agents.
2. **Strong General Manager (`hrms-general-manager`):**
   - Commands Developer, Designer, and QA/QC squads under clear role boundaries (`AGENTS.md` / `CLAUDE.md`).
   - Enforces a **hard minimum QA & QC Gate of 95 / 100** before any build proceeds to release/ship.
   - Blocks any release with P0/P1 bugs, WCAG 2.2 AA violations, or internal-drive leaks.
3. **Database & One-Click Automation:**
   - Auto-detect installed PostgreSQL 16 (`initdb`, `pg_ctl`, `psql`) and Node.js 22.
   - Store the entire PostgreSQL cluster (`./data/postgres`), sockets (`./runtime/pg_sock`), logs (`./runtime/logs`), and PID files (`./runtime/pids`) inside the external drive.
   - Provide `Start_HRMS.command` (one-click launch) and `Stop_HRMS.command` (safe shutdown before SSD eject).
4. **Functional Scope (Phase 1 Foundation -> Phase 2 Excel Calibration):**
   - **Phase 1 (Executed Now):** Portable repo + 3 skill packs + GM & QA/QC 95/100 governance + external PostgreSQL 16 schema + zero-dependency HRMS web dashboard + one-click launcher + isolation verifier.
   - **Phase 2 (Next — Upon User's 6-Month Excel Upload):** Analyze the user's last 6 months of manual Excel payroll data dropped into `./imports/excel/`, extract exact salary formulas, attendance rules, leave balances, late-mark deductions, rounding rules, and configure the live HRMS engine to reconcile at **₹0.00 variance**.
