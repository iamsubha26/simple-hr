# HRMS Team Charter & 95/100 QA/QC Gate Policy

## Organizational Hierarchy

```
CEO (User)
 └── HRMS General Manager (`hrms-general-manager` — aligned with `sw-general-manager`)
      ├── Oversight A: Isolation & Plug-and-Play Auditor (Zero Internal Drive Rule)
      ├── Oversight B: Executive Audit & Final Clearance (1-to-1 CEO Prompt Fidelity)
      ├── Engineering Squad (`addyosmani/agent-skills` — 26 skills, 10 commands)
      │     └── /spec -> /plan -> /build (TDD) -> /review -> /ship
      ├── Design Squad (`pbakaus/impeccable` — 24 commands, anti-slop detector)
      │     └── init -> document -> critique -> polish -> audit -> harden
      └── QA & QC Squad (`fugazi/test-automation-skills-agents` — 11 skills, 7 agents)
            ├── qa-orchestrator
            ├── playwright-test-planner & playwright-test-generator
            ├── playwright-test-healer & test-refactor-specialist
            ├── api-tester-specialist
            └── selenium-test-specialist
```

## 100-Point QA & QC Gate Rubric (Minimum **95 / 100** Required)

| Category | Max Points | Pass Criteria |
|---|---:|---|
| 1. Functional Accuracy & Payroll Math | 25 | Exact decimal arithmetic, CRUD verified, ₹0.00 Excel variance (post-import) |
| 2. Plug-and-Play & Zero Internal Drive | 20 | `verify_isolation.sh` passes 100%; DB, sockets, caches, logs inside `PAYROLL_ROOT` |
| 3. Automated Testing (Unit, API, E2E) | 20 | Passing suites, explicit waits, `@smoke`/`@regression` single tags, 0 P0/P1 bugs |
| 4. UI/UX Anti-Slop & WCAG 2.2 AA | 15 | `PRODUCT.md`/`DESIGN.md` adhered, tabular numerals, >= 4.5:1 contrast, keyboard nav |
| 5. Security, Localhost Binding & Audit Logs | 10 | Bound to `127.0.0.1`, parameterized SQL, immutable `audit_logs`, no secrets |
| 6. One-Click Startup, Recovery & Docs | 10 | `Start_HRMS.command` & `Stop_HRMS.command` clean, idempotent DB init, clear docs |
| **Total** | **100** | **Minimum 95 / 100 + 0 P0/P1 + 0 Internal Leaks** |

## Mandatory Escalation & Remediation Protocol
- **Score >= 95/100** and 0 blockers -> GM issues **CLEARED / GO** and authorizes `/review` -> `/ship`.
- **Score < 95/100** or any blocker -> GM issues **REJECT**, compiles prioritized Remediation Tickets, sends back to Engineering/Design Squad, and re-runs affected QA/QC gates (maximum **2 remediation cycles** before escalating a decision brief to the CEO).
