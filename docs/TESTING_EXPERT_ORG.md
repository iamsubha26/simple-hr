# Testing Expert Organization — Command Structure & Operating Manual

**Top Authority:** `testing-expert-general-manager` (Testing Expert General Manager)  
**Project Root:** `/Volumes/Subha_NVME/payroll` (100% isolated inside external SSD)  
**Hard Release Gate:** **>= 95 / 100** (0 P0/P1 defects, 0 security leaks, 0 internal-drive leaks)

## Command Hierarchy (29 Agents Total)

```text
CEO (User)
 └── Testing Expert General Manager (testing-expert-general-manager)
      ├── Expert Testing Team — Senior Leader: testing-team-lead
      │    ├── test-exploratory-human     (Real-life unscripted explorer)
      │    ├── test-e2e-journey           (Playwright E2E & regression)
      │    ├── test-api-contract          (API contract & negative breaker)
      │    ├── test-edge-boundary         (Boundary, date/TZ & CTC math)
      │    ├── test-chaos-resilience      (Concurrency, DB-offline & healer)
      │    └── test-perf-scale            (Latency, memory & scale tester)
      │
      ├── Audit Team — Senior Leader: audit-team-lead
      │    ├── audit-security-rbac        (scrypt, 5-role RBAC, CSRF, CSP)
      │    ├── audit-pii-privacy          (AES-256-GCM Vault & audited reveal)
      │    ├── audit-statutory-india      (2026 EPFO/ESIC/P.Tax/IT/FnF)
      │    ├── audit-trail-forensics      (Append-only logs & lock triggers)
      │    ├── audit-isolation-ops        (Zero internal drive & 0600 perms)
      │    └── audit-financial-recon      (GL Dr=Cr, Excel ₹0.00 & Bank UTR)
      │
      ├── QA Team (Quality Assurance) — Senior Leader: qa-team-lead
      │    ├── qa-requirements-tracer     (PRD/prompt-to-code traceability)
      │    ├── qa-istqb-designer          (ISTQB risk, decision & state design)
      │    ├── qa-ux-human-empathy        (Cognitive load & clear error UX)
      │    ├── qa-accessibility-wcag      (WCAG 2.2 AA & Dark/Light contrast)
      │    ├── qa-code-maintainability    (Script order, migrations & quality)
      │    └── qa-release-readiness       (Launchers, rollback & docs)
      │
      └── QC Team (Quality Control) — Senior Leader: qc-team-lead
           ├── qc-functional-inspector    (Live click-through every control)
           ├── qc-visual-layout           (Layout, overlap, theme & A4 print)
           ├── qc-data-accuracy           (Exact INR totals & parity check)
           ├── qc-export-artifact         (PDFs, ECR, ESIC, Bank CSV & ZIP)
           ├── qc-browser-console         (0 console errors, 0 404, 0 CSP)
           └── qc-defect-gatekeeper       (P0-P3 triage & 95/100 scorecard)
```

## 100-Point Release Scorecard
| Pillar | Senior Leader | Max Points | Pass Floor |
| :--- | :--- | :---: | :---: |
| Expert Testing | `testing-team-lead` | 25 | 23 |
| Independent Audit | `audit-team-lead` | 25 | 24 |
| QA (Quality Assurance) | `qa-team-lead` | 25 | 23 |
| QC (Quality Control) | `qc-team-lead` | 25 | 24 |
| **Combined Gate** | **`testing-expert-general-manager`** | **100** | **95** |

## Mandatory Handoff Workflow
1. **Intake:** `testing-expert-general-manager` classifies risk & assigns charters to all 4 Senior Team Leaders.
2. **Parallel Execution:** Each Senior Team Leader runs their 6 specialists independently using the **Human-Like Real-World Thinking Protocol**.
3. **Gate Scoring:** `qc-defect-gatekeeper` aggregates all 4 pillars and submits the evidence-backed scorecard.
4. **Remediation (Max 2 Loops):** Any score `< 95/100` or any P0/P1 defect triggers automatic **REJECT** → Remediation Ticket → Fix → Fresh Re-Test.
5. **Final Clearance:** `testing-expert-general-manager` signs the **GO / NO-GO** Executive Brief for the CEO.

## Linked Multi-Harness Availability
All 29 agents are stored in `.claude/agents/` and symlinked via relative paths into `.agents/agents/`, `.cursor/agents/`, `.gemini/agents/`, and `.opencode/agents/` — 100% portable and isolated inside `/Volumes/Subha_NVME/payroll`.
