#!/usr/bin/env node
'use strict';

// ============================================================================
// Simple HR — Zero-Leak Git Publish & Release Security Gate
// Zero external dependencies · Cross-platform (Windows 11 / macOS / Linux)
//
// Verifies before any git commit, git push, or release build:
//   1. No private runtime data or secret files are tracked or staged
//   2. No real API keys, OAuth secrets, client IDs, or private keys exist
//   3. No personal company/branch names or personal emails leak in app code
//   4. Fresh-install bootstrap creates a 100% blank company & zero employees
//   5. .gitignore actively protects data/ & app/config/google_oauth_client.json
//
// Usage:
//   node scripts/release_security_gate.js              (full repo audit)
//   node scripts/release_security_gate.js --staged     (pre-commit fast check)
//   node scripts/release_security_gate.js --install-hooks
// ============================================================================

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ARGS = new Set(process.argv.slice(2));
const STAGED_ONLY = ARGS.has('--staged');
const INSTALL_HOOKS = ARGS.has('--install-hooks');

const FORBIDDEN_PATH_PATTERNS = [
  { re: /^data\//i, reason: 'Private runtime data/ directory' },
  { re: /^app\/config\/google_oauth_client\.json$/i, reason: 'Built-in Google OAuth credentials file' },
  { re: /(^|\/)client_secret.*\.json$/i, reason: 'Downloaded Google OAuth client_secret JSON' },
  { re: /(^|\/)credentials\.json$/i, reason: 'Google credentials.json file' },
  { re: /(^|\/)cloud_sync_config\.json$/i, reason: 'Cloud Sync config & tokens' },
  { re: /(^|\/)hrms_store\.json$/i, reason: 'Company payroll database' },
  { re: /(^|\/)users_auth\.json$/i, reason: 'User accounts & password hashes' },
  { re: /(^|\/)audit_log\.jsonl$/i, reason: 'Audit log file' },
  { re: /(^|\/)\.hrms_secret\.key$/i, reason: 'PII encryption master key' },
  { re: /(^|\/)\.env(\.|$)/i, reason: 'Environment secret file' },
  { re: /\.(db|sqlite|sqlite3)$/i, reason: 'Local SQLite database file' },
  { re: /\.pem$|\.key$|\.p12$/i, reason: 'Private key / certificate file' },
];

const SECRET_PATTERNS = [
  { name: 'Google OAuth Client Secret', re: /GOCSPX-[A-Za-z0-9_-]{12,}/, allowInTests: true },
  { name: 'Google API Key', re: /AIza[0-9A-Za-z_-]{20,}/, allowInTests: false, testIgnoreRe: /TESTKEY|FAKE|DEMO|DUMMY/i },
  { name: 'OpenAI / Generic API Key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/, allowInTests: false },
  { name: 'GitHub Token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, allowInTests: false },
  { name: 'Slack Token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, allowInTests: false },
  { name: 'Private Key Block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, allowInTests: false },
  { name: 'Real Google OAuth Client ID', re: /\b\d{9,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com\b/, allowInTests: true },
];

const PERSONAL_DATA_PATTERNS = [
  { name: 'Real Company (Bindubala)', re: /\bBindubala\b/i },
  { name: 'Real Org (Apex Academy)', re: /\bApex\s+Academy\b/i },
  { name: 'Real Store (Haqse)', re: /\bHaqse\b/i },
  { name: 'Personal Email (iamsubha)', re: /iamsubha/i },
  { name: 'Branch Email (jawa.tamluk)', re: /jawa\.tamluk/i },
  { name: 'Hardcoded Branch (Tamluk)', re: /\bTamluk\b/i },
  { name: 'Hardcoded Branch (Contai)', re: /\bContai\b/i },
  { name: 'Hardcoded Location (Haldia)', re: /\bHaldia\b/i },
  { name: 'Hardcoded Location (Mahishadal)', re: /\bMahishadal\b/i },
];

const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.woff', '.woff2', '.ttf']);

function gitList(cmd) {
  const out = execSync(cmd, { cwd: ROOT, encoding: 'utf8' }).trim();
  return out ? out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
}

function installGitHooks() {
  const hooksDir = path.join(ROOT, '.git', 'hooks');
  if (!fs.existsSync(hooksDir)) {
    throw new Error('Not a git repository (.git/hooks not found).');
  }
  const preCommit = `#!/bin/sh
# Simple HR — Automatic Zero-Leak Pre-Commit Security Gate
node "$(git rev-parse --show-toplevel)/scripts/release_security_gate.js" --staged
`;
  const prePush = `#!/bin/sh
# Simple HR — Automatic Zero-Leak Pre-Push Release Security Gate
node "$(git rev-parse --show-toplevel)/scripts/release_security_gate.js"
`;
  for (const [name, content] of [['pre-commit', preCommit], ['pre-push', prePush]]) {
    const p = path.join(hooksDir, name);
    fs.writeFileSync(p, content, 'utf8');
    try { fs.chmodSync(p, 0o755); } catch (_e) { /* Windows ignores chmod */ }
  }
  console.log('[OK] Installed .git/hooks/pre-commit and .git/hooks/pre-push');
}

function verifyFreshBlankInstall() {
  const issues = [];
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'simplehr-blank-gate-'));
  try {
    // Simulate a true clean GitHub / release clone with NO data/ folder
    const tmpLib = path.join(tmpRoot, 'app', 'lib');
    fs.mkdirSync(tmpLib, { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'app', 'lib', 'db.js'), path.join(tmpLib, 'db.js'));
    fs.copyFileSync(path.join(ROOT, 'app', 'lib', 'security.js'), path.join(tmpLib, 'security.js'));
    const res = execSync(
      `node -e "const db = require('./app/lib/db'); const s = db.readRawStore(); console.log(JSON.stringify({ companies: (s.companies||[]).length, employees: (s.employees||[]).length, months: Object.keys(s.payroll_months||{}).length, branches: ((s.policies||{}).branches||[]).length, holidays: Object.keys(s.branch_holidays||{}).length, setup_completed: Boolean((s.meta||{}).setup_completed), active_company_id: (s.meta||{}).active_company_id ?? null }));"`,
      { cwd: tmpRoot, encoding: 'utf8' }
    ).trim();
    const lines = res.split(/\r?\n/);
    const state = JSON.parse(lines[lines.length - 1]);
    if (state.companies !== 0) issues.push(`Fresh install has ${state.companies} preloaded companies (must be 0)`);
    if (state.employees !== 0) issues.push(`Fresh install has ${state.employees} preloaded employees (must be 0)`);
    if (state.months !== 0) issues.push(`Fresh install has ${state.months} preloaded payroll months (must be 0)`);
    if (state.branches !== 0) issues.push(`Fresh install has ${state.branches} preloaded branches (must be 0)`);
    if (state.holidays !== 0) issues.push(`Fresh install has ${state.holidays} preloaded branch holiday sets (must be 0)`);
    if (state.setup_completed !== false) issues.push(`Fresh install setup_completed must be false`);
    if (state.active_company_id !== null) issues.push(`Fresh install active_company_id must be null`);
  } catch (err) {
    issues.push(`Fresh-install blank check failed: ${err.message}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  return issues;
}

function verifyGitignoreProtections() {
  const issues = [];
  const requiredIgnored = [
    'data/hrms_store.json',
    'data/users_auth.json',
    'data/cloud_sync_config.json',
    'app/config/google_oauth_client.json',
    '.env',
  ];
  for (const rel of requiredIgnored) {
    try {
      execSync(`git check-ignore -q "${rel}"`, { cwd: ROOT });
    } catch (_err) {
      issues.push(`.gitignore does NOT protect "${rel}"`);
    }
  }
  return issues;
}

function runGate() {
  const failures = [];
  const files = STAGED_ONLY
    ? gitList('git diff --cached --name-only --diff-filter=ACMR')
    : gitList('git ls-files');

  // 1. Forbidden file paths
  for (const rel of files) {
    for (const rule of FORBIDDEN_PATH_PATTERNS) {
      if (rule.re.test(rel)) {
        failures.push(`[FORBIDDEN FILE] ${rel} — ${rule.reason}`);
      }
    }
  }

  // 2. Content scan for secrets & personal/company data
  for (const rel of files) {
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXTS.has(ext)) continue;
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const isTest = rel.startsWith('tests/');
    const isDoc = rel.startsWith('docs/') || ext === '.md';
    const isSelf = rel === 'scripts/release_security_gate.js';
    if (isSelf) continue;

    let text = '';
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch (_e) {
      continue;
    }
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      for (const sp of SECRET_PATTERNS) {
        if (sp.allowInTests && isTest) continue;
        if (isTest && sp.testIgnoreRe && sp.testIgnoreRe.test(line)) continue;
        if (sp.re.test(line)) {
          failures.push(`[SECRET LEAK] ${rel}:${i + 1} — ${sp.name}`);
        }
      }

      if (!isTest && !isDoc) {
        for (const pp of PERSONAL_DATA_PATTERNS) {
          if (pp.re.test(line)) {
            failures.push(`[PRIVATE DATA] ${rel}:${i + 1} — ${pp.name}`);
          }
        }
      }
    }
  }

  // 3. .gitignore protection check
  for (const msg of verifyGitignoreProtections()) {
    failures.push(`[GITIGNORE] ${msg}`);
  }

  // 4. Fresh-install blank company & blank data check
  for (const msg of verifyFreshBlankInstall()) {
    failures.push(`[BLANK INSTALL] ${msg}`);
  }

  if (failures.length > 0) {
    console.error('\n====================================================================');
    console.error('  SIMPLE HR GIT PUBLISH SECURITY GATE: BLOCKED');
    console.error('====================================================================');
    for (const f of failures) console.error('  [BLOCK] ' + f);
    console.error('\n  Fix every item above before committing or pushing to GitHub.');
    console.error('====================================================================\n');
    process.exit(1);
  }

  console.log(`[PASS] Simple HR Security Gate (${STAGED_ONLY ? 'staged' : 'full repo'}: ${files.length} files, 0 secrets, 0 personal data, fresh install is 100% blank)`);
}

if (INSTALL_HOOKS) {
  installGitHooks();
  process.exit(0);
}

runGate();
