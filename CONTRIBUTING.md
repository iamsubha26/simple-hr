# Contributing to Simple HR

Thank you for your interest in contributing to **Simple HR** (created by **Subhabrata Maity**)! We welcome bug fixes, new state statutory rules, biometric protocol adapters, UI polish, documentation improvements, and translations.

## Core Engineering Principles (Non-Negotiable)

1. **Simple, Robust, Easy, Clean, Professional:** Keep the interface intuitive for non-technical HR and accounting teams.
2. **100% Cross-Platform Always:** Every feature must work identically on **Windows 11, macOS, and Linux** using relative paths (`path.join`) and zero OS-specific assumptions.
3. **Zero External Dependencies:** Keep core runtime dependencies at **zero** (pure Node.js 18+ standard library + vanilla HTML/CSS/JS) so one-click launchers remain instant and reliable.
4. **Single Portable `data/` Folder Rule:** All persistent user data, databases, keys, and logs must stay strictly inside `data/`. Never write persistent files outside `data/`.
5. **100% Privacy & Zero Leaks:** Never commit `data/`, `.hrms_secret.key`, real employee data, or external cloud telemetry.

## Getting Started

1. Fork this repository and clone your fork locally.
2. Create a feature branch: `git checkout -b feat/your-feature-name`
3. Start the app locally: `node scripts/auto_launch.js`
4. Make your changes and update `app/public/index.html` cache-busting query strings (`?v=...`) if you modify frontend assets.
5. Run the **Full Enterprise QA/QC Audit** before opening a PR:
   ```bash
   node tests/full_enterprise_audit.js
   ```
   All pull requests must pass with **100 / 100 — PASS (PRODUCTION READY)** and **0 P0/P1 defects**.

## Submitting a Pull Request

- Keep PRs focused on a single feature or bug fix.
- Include a brief description of what changed, how you tested it, and screenshots for UI changes.
- By contributing, you agree that your contributions will be licensed under the project's [MIT License](LICENSE).
