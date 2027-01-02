'use strict';

// HRMS v2.0 Companion Modules (Phases 1-5 + R&D Biometric & Bulk AI Suite):
// - Auth Gate + Session/CSRF API Wrapper
// - Dark / Light Fintech Theme Toggle
// - Global Cmd+K Command Palette
// - 2026 Indian Compliance & Exports Hub (EPFO ECR, ESIC MC, WB P.Tax, Bank Bulk, GL Journal, ZIP Pack, TDS Form 130, FnF/Gratuity)
// - Biometric & Ops Hub (Auto-Detect Biometric Excel Importer, Live On-Time Attendance & Secure Device Setup, Arrears/Loans, Bank UTR Matcher)
// - Employee Bulk Operations Suite (Bulk Upload/Import Excel, Bulk Export .xlsx, Sample Excel, In-App Multi-Select Bulk Edit, On-Device AI Data Fixer)
// - 4-Step Guided Monthly Payroll Wizard + State Machine Controls
// - Employee 360° Quick-Inspector Drawer (Audited 30s PII Reveal + Change-Log)
// - Security, Activity History & Point-in-Time Backups Governance View

window.HRMS_V2 = (() => {
  const v2State = {
    user: null,
    csrfToken: null,
    alerts: [],
    compTab: 'exports', // exports | tds | fnf | gl
    opsTab: 'arrears', // arrears | reconcile
    govTab: 'audit', // audit | backups | cloud_sync | users | isolation
    cmpTab: 'org', // org | profile | transfer
    selectedOrgCompanyId: null,
    exportSummary: null,
    checklist: null,
    auditLogs: [],
    backups: [],
    users: [],
    bioPreview: null,
    bioExcelPreview: null,
    bioDevices: [],
    bioPending: [],
    bioUnmappedPins: [],
    bioNetwork: null,
    bioScanResults: null,
    bioScanning: false,
    bioPrefill: null,
    liveBoard: null,
    bioRecentPunches: [],
    bioAutoRefresh: true,
    bioPullStatus: null,
    newDeviceToken: null,
    aiStatus: null,
    bulkPreview: null,
    bulkUpdateExistingOnly: true,
    bulkUseLlm: false,
    bulkProvider: '',
    bulkModel: '',
    reconcilePreview: null,
    fnfPreview: null,
    fnfEmpId: null,
    fnfEditingId: null,
    tdsEmpId: null,
    tdsPreview: null,
    repCatalog: null,
    repCanUnmask: false,
    repSelectedId: 'payroll_register',
    repColumns: {},
    repFilters: {
      periodMode: 'active_month',
      month: '',
      fromMonth: '',
      toMonth: '',
      fy: 'ALL',
      branch: 'ALL',
      department: 'ALL',
      status: 'ALL',
      search: '',
      sortBy: '',
      sortDir: 'asc',
      includeTotals: true,
      unmaskPii: false
    },
    repPreview: null,
    repLoading: false,
    repExporting: ''
  };

  async function apiFetch(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.method && opts.method !== 'GET' && v2State.csrfToken) {
      headers['X-CSRF-Token'] = v2State.csrfToken;
    }
    if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, { ...opts, headers });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (res.status === 401) {
      showAuthGate();
      throw new Error(data.error || 'Session expired');
    }
    return { ok: res.ok, status: res.status, data };
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('Failed to read file'));
      reader.readAsDataURL(file);
    });
  }

  // ---------- Theme Toggle ----------
  function initTheme() {
    const saved = localStorage.getItem('hrms_theme') || 'light';
    applyTheme(saved);
    const btn = document.getElementById('btn-theme-toggle');
    if (btn) {
      btn.onclick = () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'light';
        applyTheme(cur === 'dark' ? 'light' : 'dark');
      };
    }
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('hrms_theme', theme);
    const btn = document.getElementById('btn-theme-toggle');
    if (btn) btn.textContent = theme === 'dark' ? '☀ Light' : '☾ Dark';
  }

  // ---------- Auth Gate ----------
  function showAuthGate() {
    document.getElementById('auth-gate').style.display = 'grid';
    document.getElementById('app-shell').style.display = 'none';
  }

  function hideAuthGate() {
    document.getElementById('auth-gate').style.display = 'none';
    document.getElementById('app-shell').style.display = 'grid';
  }

  function applyUserChrome(user) {
    v2State.user = user;
    const nameEl = document.getElementById('rail-user-name');
    const roleEl = document.getElementById('rail-user-role');
    if (nameEl) nameEl.textContent = user.display_name || user.username;
    if (roleEl) roleEl.textContent = String(user.role || '').toUpperCase().replace('_', ' ');

    const isEss = user.role === 'ess';
    document.querySelectorAll('[data-hide-ess="1"]').forEach((el) => {
      el.style.display = isEss ? 'none' : '';
    });
  }

  async function doLogin(username, password) {
    const errEl = document.getElementById('login-error');
    if (errEl) errEl.style.display = 'none';
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (!data.ok) {
      if (errEl) {
        errEl.textContent = data.error || 'Login failed';
        errEl.style.display = 'block';
      }
      return false;
    }
    v2State.csrfToken = data.csrfToken;
    applyUserChrome(data.user);
    hideAuthGate();
    await window.HRMS_LOAD_STORE();
    return true;
  }

  function wireAuthUI() {
    const form = document.getElementById('login-form');
    if (form) {
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const u = document.getElementById('login-user').value.trim();
        const p = document.getElementById('login-pass').value;
        await doLogin(u, p);
      };
    }
    document.querySelectorAll('[data-quick-login]').forEach((btn) => {
      btn.onclick = () => doLogin(btn.dataset.quickLogin, btn.dataset.quickPass);
    });
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.onclick = async () => {
        await fetch('/api/auth/logout', { method: 'POST' });
        v2State.user = null;
        v2State.csrfToken = null;
        showAuthGate();
      };
    }
  }

  // ---------- Global Cmd+K Command Palette ----------
  function openCmdK() {
    const bd = document.getElementById('cmdk-backdrop');
    const inp = document.getElementById('cmdk-input');
    bd.classList.add('open');
    inp.value = '';
    renderCmdK('');
    setTimeout(() => inp.focus(), 20);
  }

  function closeCmdK() {
    document.getElementById('cmdk-backdrop').classList.remove('open');
  }

  function renderCmdK(query) {
    const q = String(query || '').trim().toLowerCase();
    const items = [];
    const views = [
      { label: 'Overview Dashboard', sub: 'Analytics, MoM Waterfall & Alerts', act: () => jumpView('dashboard') },
      { label: 'Monthly Payroll Calculator', sub: 'Edit attendance, Reverse CTC & Payslips', act: () => jumpView('payroll') },
      { label: '4-Step Guided Payroll Wizard', sub: 'Step-by-step verify, lock & export', act: () => openPayrollWizard() },
      { label: 'Employees Directory', sub: 'Filters, Bulk Edit, Bulk Upload & Employee 360°', act: () => jumpView('employees') },
      { label: 'Employee Bulk Upload, Export & On-Device AI Fixer', sub: 'Sample Excel .xlsx, bulk import/update & local 127.0.0.1 AI data protection', act: () => openEmployeeBulkHub() },
      { label: 'Reports Studio & Custom Export Center', sub: '8 enterprise reports, custom columns, Excel / PDF / CSV / JSON', act: () => jumpView('reports') },
      { label: 'FY Increments & YoY Report', sub: 'Apr–Mar appraisals & Reverse CTC sync', act: () => jumpView('increments') },
      { label: 'Attendance & Leaves', sub: 'Monthly sheet, Leave register & shifts', act: () => jumpView('attendance') },
      { label: '2026 Compliance & Exports', sub: 'EPFO ECR, ESIC MC, WB P.Tax, Bank, GL, ZIP, TDS, FnF', act: () => jumpView('compliance') },
      { label: 'Loans, Arrears & Bank Matching', sub: 'Staff loans, arrears EMI schedule & bank payout matching', act: () => switchView('operations') },
      { label: 'Company, Branches & Unified Data Transfer', sub: 'Company profile, logo, branches & 1-file full data Export/Import', act: () => jumpView('company') },
      { label: 'Security, Audit & Backups', sub: 'Append-only Audit Log, RBAC Users & pg_dump Backups', act: () => jumpView('qa') },
      { label: 'Cloud Sync (Google Drive & Sync Folder)', sub: 'Direct Google Drive OAuth sync or zero-config encrypted sync folder', act: () => { v2State.govTab = 'cloud_sync'; jumpView('qa'); } },
      { label: 'Toggle Dark / Light Theme', sub: 'Switch Fintech color mode', act: () => document.getElementById('btn-theme-toggle')?.click() }
    ];
    for (const v of views) {
      if (!q || `${v.label} ${v.sub}`.toLowerCase().includes(q)) items.push(v);
    }
    const allCompanies = window.state?.store?.companies || [];
    const activeCid = window.state?.store?.meta?.active_company_id;
    for (const c of allCompanies) {
      if (c.id === activeCid) continue;
      const entry = {
        label: `Switch Company: ${c.name}`,
        sub: `${(c.branches || []).length} branch(es) · Switch workspace & reload all data`,
        act: () => switchActiveCompany(c.id)
      };
      if (!q || `${entry.label} ${entry.sub}`.toLowerCase().includes(q)) items.push(entry);
    }
    const emps = (window.state?.store?.employees || []);
    for (const e of emps) {
      if (q && `${e.name} ${e.code} ${e.branch} ${e.department}`.toLowerCase().includes(q)) {
        items.push({
          label: `${e.name} (${e.code})`,
          sub: `${e.branch || '—'} · ${e.department || '—'} · ${String(e.status || 'active').toUpperCase()} — Open 360° Inspector`,
          act: () => openEmployee360(e.id)
        });
      }
      if (items.length >= 18) break;
    }

    const list = document.getElementById('cmdk-list');
    list.innerHTML = items.length === 0
      ? '<div style="padding:18px;text-align:center;color:var(--muted)">No matching commands or employees.</div>'
      : items.map((it, i) => `
          <button type="button" class="cmdk-item ${i === 0 ? 'active' : ''}" data-cmdk-idx="${i}">
            <div><strong>${esc(it.label)}</strong><div class="cmdk-item-sub">${esc(it.sub)}</div></div>
            <span class="badge badge-info">Run</span>
          </button>
        `).join('');
    list.querySelectorAll('[data-cmdk-idx]').forEach((btn) => {
      btn.onclick = () => {
        closeCmdK();
        items[Number(btn.dataset.cmdkIdx)].act();
      };
    });
  }

  function jumpView(v) {
    window.state.view = v;
    if (v === 'operations' || v === 'compliance' || v === 'qa' || v === 'reports') {
      loadViewData(v).then(() => window.render());
    } else if (v === 'ai' && window.AI_SENTINEL) {
      window.AI_SENTINEL.loadHubData().then(() => window.render());
    } else {
      window.render();
    }
  }

  function initCmdK() {
    const btn = document.getElementById('btn-open-cmdk');
    if (btn) btn.onclick = openCmdK;
    const bd = document.getElementById('cmdk-backdrop');
    if (bd) bd.addEventListener('click', (e) => { if (e.target.id === 'cmdk-backdrop') closeCmdK(); });
    const inp = document.getElementById('cmdk-input');
    if (inp) inp.oninput = (e) => renderCmdK(e.target.value);
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (bd.classList.contains('open')) closeCmdK();
        else openCmdK();
      } else if (e.key === 'Escape' && bd.classList.contains('open')) {
        closeCmdK();
      }
    });
  }

  // ---------- Employee Bulk Upload, Export & On-Device AI Fixer Hub ----------
  async function fetchAiStatus() {
    try {
      const r = await apiFetch('/api/ai/local/status');
      if (r.data.ok) {
        v2State.aiStatus = r.data;
        const online = (r.data.providers || []).find((p) => p.online && (p.models || []).length > 0);
        if (online && !v2State.bulkProvider) {
          v2State.bulkProvider = online.id;
          v2State.bulkModel = online.models[0];
        }
      }
    } catch (aiErr) {
      console.warn('[SimpleHR] Local AI status check failed:', aiErr.message);
    }
  }

  async function openEmployeeBulkHub() {
    if (!v2State.aiStatus) await fetchAiStatus();
    renderEmployeeBulkHubDrawer();
  }

  function renderEmployeeBulkHubDrawer() {
    const ai = v2State.aiStatus || { on_device_only: true, deterministic_engine: 'active', llm_available: false, providers: [] };
    const onlineProviders = (ai.providers || []).filter((p) => p.online);
    const activeProv = onlineProviders.find((p) => p.id === v2State.bulkProvider) || onlineProviders[0] || null;
    const prev = v2State.bulkPreview;
    const canUnmask = v2State.user?.role === 'super_admin' || v2State.user?.role === 'hr_admin';
    const empCount = (window.state?.store?.employees || []).length;
    const applyBlocked = !prev || prev.valid_count === 0 || prev.error_count > 0;

    window.openDrawer('Bulk Update Existing Employees & Export All Columns', `
      <div class="card" style="padding:13px;border-left:4px solid #1d4ed8;background:var(--bg-soft)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <strong style="font-size:13.5px">Easy 3-Step Existing Staff Bulk Update (All 27 Columns + Employee Code Renaming)</strong>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">Export all ${empCount} existing employee(s) to Excel, edit any field including <strong>Employee Code</strong>, Salary, Branch, Dept, Bank, PAN, Aadhaar, UAN, ESIC IP, or Biometric PIN, and re-upload. <strong>Keep Column A (System Employee ID) untouched</strong> so existing records update in place without creating duplicates.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="badge badge-pass">100% On-Device</span>
            <span class="badge ${ai.llm_available ? 'badge-pass' : 'badge-info'}">AI Rules: ACTIVE${ai.llm_available ? ` · ${onlineProviders.map((p) => p.name).join(', ')}` : ''}</span>
          </div>
        </div>
        ${onlineProviders.length > 0 ? `
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:1px solid var(--border);font-size:12px">
            <label style="display:flex;align-items:center;gap:5px;cursor:pointer">
              <input type="checkbox" id="bulk-use-llm" ${v2State.bulkUseLlm ? 'checked' : ''} />
              <strong>Assist with Local LLM</strong>
            </label>
            <select id="bulk-llm-provider" style="font-size:12px;padding:3px 6px">
              ${onlineProviders.map((p) => `<option value="${esc(p.id)}" ${p.id === (activeProv?.id || '') ? 'selected' : ''}>${esc(p.name)} (${esc(p.endpoint)})</option>`).join('')}
            </select>
            <select id="bulk-llm-model" style="font-size:12px;padding:3px 6px">
              ${(activeProv?.models || []).map((m) => `<option value="${esc(m)}" ${m === v2State.bulkModel ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
        ` : ''}
      </div>

      <div class="card" style="padding:13px">
        <h3 style="margin:0 0 6px">Step 1 — Export All Existing Employees (All 27 Columns .xlsx)</h3>
        <p class="sub" style="margin:0 0 10px">Downloads every existing employee with all 27 columns (<code>Employees_All_Data</code> + <code>Field_Guide</code>). Edit anything in Excel — including replacing sample <strong>Employee Codes</strong> with real codes — while leaving Column A (<code>System Employee ID</code>) unchanged.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${canUnmask ? `<a class="btn btn-primary btn-sm" href="/api/employees/bulk/export-xlsx?unmask=1" download>Export All Existing Employees — Full Data (.xlsx, 27 Cols)</a>` : ''}
          <a class="btn ${canUnmask ? 'btn-sm' : 'btn-primary btn-sm'}" href="/api/employees/bulk/export-xlsx?unmask=0" download>Export All Columns — Masked PII (.xlsx)</a>
          <a class="btn btn-sm" href="/api/employees/bulk/sample-xlsx" download>Blank Sample Excel (.xlsx)</a>
        </div>
      </div>

      <div class="card" style="padding:13px">
        <h3 style="margin:0 0 6px">Step 2 — Upload Your Updated Excel / CSV</h3>
        <p class="sub" style="margin:0 0 10px">Supports <code>.xlsx</code>, <code>.xls</code>, <code>.csv</code>, and <code>.tsv</code>. Matches existing staff by <strong>System Employee ID</strong> first (so Employee Code renames &amp; swaps work safely), then falls back to Employee Code.</p>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
          <input type="file" id="bulk-emp-file" accept=".xlsx,.xls,.csv,.tsv" style="max-width:260px" />
          <button type="button" class="btn btn-primary btn-sm" id="btn-bulk-parse">Parse &amp; Preview Changes</button>
        </div>
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;font-size:12px">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="bulk-update-existing-only" ${v2State.bulkUpdateExistingOnly ? 'checked' : ''} />
            <strong>Update Existing Employees Only</strong> <span style="color:var(--muted)">(blocks accidental new inserts)</span>
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="bulk-auto-ai" checked />
            Auto-Fix messy formatting with On-Device AI
          </label>
        </div>
      </div>

      ${prev ? `
        <div class="card" style="padding:13px">
          <div class="toolbar" style="margin-bottom:10px">
            <div>
              <h3 style="margin:0">Step 3 — Review Changes &amp; Apply Atomically</h3>
              <div style="font-size:12px;color:var(--muted)">Format: <strong>${esc(prev.file_format || 'xlsx')}</strong> · Sheet: <strong>${esc(prev.sheet_name || 'Employees_All_Data')}</strong> · Mode: <strong>${prev.update_existing_only ? 'Update Existing Only' : 'Update + Insert New'}</strong></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-sm" id="btn-bulk-run-ai" style="background:#0f766e;color:#fff;border-color:#0f766e">Run On-Device AI Fixer</button>
              <button type="button" class="btn btn-primary btn-sm" id="btn-bulk-apply" ${applyBlocked ? 'disabled' : ''}>${prev.error_count > 0 ? `Fix ${prev.error_count} Error(s) Before Apply` : `Apply ${prev.valid_count} Row(s) Atomically`}</button>
            </div>
          </div>

          <div class="summary-strip" style="margin-bottom:12px">
            <div><div class="summary-item-label">Total Rows</div><div class="summary-item-val">${prev.total_rows}</div></div>
            <div><div class="summary-item-label">Updates</div><div class="summary-item-val accent">${prev.update_count}</div></div>
            <div><div class="summary-item-label">Code Renames</div><div class="summary-item-val" style="color:#1d4ed8">${prev.code_rename_count || 0}</div></div>
            <div><div class="summary-item-label">New Inserts</div><div class="summary-item-val">${prev.insert_count}</div></div>
            <div><div class="summary-item-label">Valid Ready</div><div class="summary-item-val accent">${prev.valid_count}</div></div>
            <div><div class="summary-item-label">Errors / Warnings</div><div class="summary-item-val" style="color:${prev.error_count > 0 ? 'var(--risk-ink)' : 'var(--warn-ink)'}">${prev.error_count} / ${prev.warning_count}</div></div>
            <div><div class="summary-item-label">AI Fixes</div><div class="summary-item-val" style="color:#0f766e">${prev.ai_report?.fixes_count || 0}</div></div>
          </div>

          ${prev.ai_report && prev.ai_report.fixes_count > 0 ? `
            <details style="margin-bottom:12px">
              <summary style="cursor:pointer;font-weight:600;font-size:12.5px;color:#0f766e">On-Device AI Auto-Fixes (${prev.ai_report.fixes_count} change(s) — ${esc(prev.ai_report.engine_note || 'On-Device')})</summary>
              <div class="table-wrap" style="max-height:180px;overflow-y:auto;margin-top:6px">
                <table>
                  <thead><tr><th>Row</th><th>Code</th><th>Field</th><th>Before</th><th>After</th><th>Reason</th></tr></thead>
                  <tbody>
                    ${(prev.ai_report.fixes || []).slice(0, 60).map((f) => `
                      <tr>
                        <td class="mono">${f.row}</td>
                        <td class="mono">${esc(f.code || '—')}</td>
                        <td><strong>${esc(f.field)}</strong></td>
                        <td style="color:var(--risk-ink);text-decoration:line-through">${esc(String(f.before ?? ''))}</td>
                        <td style="color:#0f766e;font-weight:600">${esc(String(f.after ?? ''))}</td>
                        <td style="font-size:11.5px;color:var(--muted)">${esc(f.reason)}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </details>
          ` : ''}

          <div class="table-wrap" style="max-height:280px;overflow-y:auto">
            <table>
              <thead><tr><th>Row</th><th>Action</th><th>Employee Code</th><th>Name</th><th>Branch / Dept</th><th class="num">Gross / CTC</th><th>Changed Fields &amp; Validation</th></tr></thead>
              <tbody>
                ${(prev.rows || []).slice(0, 120).map((r) => {
                  const chk = r._check || {};
                  const act = chk.action || 'update';
                  const renamed = chk.code_renamed;
                  const issues = chk.issues || [];
                  const warnings = chk.warnings || [];
                  const changed = chk.changed_fields || [];
                  return `
                  <tr>
                    <td class="mono">${r._row ?? '—'}</td>
                    <td><span class="badge ${act === 'insert' ? 'badge-pass' : (act === 'blocked_insert' ? 'badge-risk' : 'badge-info')}">${esc(act === 'blocked_insert' ? 'BLOCKED' : act.toUpperCase())}</span></td>
                    <td class="mono">
                      ${renamed
                        ? `<span style="color:var(--muted);text-decoration:line-through">${esc(renamed.from)}</span> → <strong style="color:#1d4ed8">${esc(renamed.to)}</strong>`
                        : esc(r.code || '—')}
                    </td>
                    <td><strong>${esc(r.name || '—')}</strong></td>
                    <td>${esc(r.branch || '—')} · ${esc(r.department || '—')}</td>
                    <td class="num">${fmtINR(r.base_gross || 0)}</td>
                    <td style="font-size:11.5px">
                      ${issues.length > 0 ? `<span class="badge badge-risk">${esc(issues.join('; '))}</span>`
                        : warnings.length > 0 ? `<span class="badge badge-warn">${esc(warnings.join('; '))}</span>`
                        : changed.length > 0 ? `<span class="badge badge-pass">${changed.length} field(s): ${esc(changed.slice(0, 4).map((c) => (typeof c === 'string' ? c : c.field)).join(', '))}${changed.length > 4 ? '…' : ''}</span>`
                        : (act === 'insert' ? '<span class="badge badge-pass">New Employee Ready</span>' : '<span class="badge badge-info">No Changes</span>')}
                    </td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `, true);

    const llmChk = document.getElementById('bulk-use-llm');
    if (llmChk) llmChk.onchange = () => { v2State.bulkUseLlm = llmChk.checked; };
    const provSel = document.getElementById('bulk-llm-provider');
    if (provSel) provSel.onchange = () => {
      v2State.bulkProvider = provSel.value;
      const p = onlineProviders.find((x) => x.id === provSel.value);
      v2State.bulkModel = p?.models?.[0] || '';
      renderEmployeeBulkHubDrawer();
    };
    const modSel = document.getElementById('bulk-llm-model');
    if (modSel) modSel.onchange = () => { v2State.bulkModel = modSel.value; };
    const updOnlyChk = document.getElementById('bulk-update-existing-only');
    if (updOnlyChk) updOnlyChk.onchange = () => { v2State.bulkUpdateExistingOnly = updOnlyChk.checked; };

    const parseBtn = document.getElementById('btn-bulk-parse');
    if (parseBtn) {
      parseBtn.onclick = async () => {
        const inp = document.getElementById('bulk-emp-file');
        const file = inp?.files?.[0];
        if (!file) return showToast('Please choose an .xlsx, .xls, or .csv file first');
        try {
          parseBtn.disabled = true;
          parseBtn.textContent = 'Parsing...';
          const b64 = await fileToBase64(file);
          const autoFix = !!document.getElementById('bulk-auto-ai')?.checked;
          const r = await apiFetch('/api/employees/bulk/parse', {
            method: 'POST',
            body: {
              file_base64: b64,
              filename: file.name,
              auto_fix_ai: autoFix,
              update_existing_only: v2State.bulkUpdateExistingOnly,
              ai_options: {
                use_llm: v2State.bulkUseLlm,
                provider_id: v2State.bulkProvider,
                model: v2State.bulkModel
              }
            }
          });
          if (!r.data.ok) return showToast(r.data.error || 'Parse failed');
          v2State.bulkPreview = r.data;
          showToast(`Parsed ${r.data.total_rows} row(s): ${r.data.update_count} update(s), ${r.data.code_rename_count || 0} code rename(s)`);
          renderEmployeeBulkHubDrawer();
        } catch (err) {
          showToast(err.message);
        } finally {
          parseBtn.disabled = false;
          parseBtn.textContent = 'Parse & Preview Changes';
        }
      };
    }

    const aiBtn = document.getElementById('btn-bulk-run-ai');
    if (aiBtn && prev) {
      aiBtn.onclick = async () => {
        try {
          aiBtn.disabled = true;
          aiBtn.textContent = 'Fixing on-device...';
          const r = await apiFetch('/api/employees/bulk/ai-fix', {
            method: 'POST',
            body: {
              rows: prev.rows || [],
              update_existing_only: v2State.bulkUpdateExistingOnly,
              use_llm: v2State.bulkUseLlm,
              provider_id: v2State.bulkProvider,
              model: v2State.bulkModel
            }
          });
          if (!r.data.ok) return showToast(r.data.error || 'AI Fix failed');
          v2State.bulkPreview = { ...prev, ...r.data };
          showToast(`On-Device AI applied ${r.data.ai_report?.fixes_count || 0} fix(es)`);
          renderEmployeeBulkHubDrawer();
        } catch (err) {
          showToast(err.message);
        } finally {
          aiBtn.disabled = false;
          aiBtn.textContent = 'Run On-Device AI Fixer';
        }
      };
    }

    const applyBtn = document.getElementById('btn-bulk-apply');
    if (applyBtn && prev) {
      applyBtn.onclick = async () => {
        if (prev.error_count > 0) return showToast('Please fix validation errors in your file before applying');
        try {
          applyBtn.disabled = true;
          applyBtn.textContent = 'Applying...';
          const r = await apiFetch('/api/employees/bulk/apply', {
            method: 'POST',
            body: {
              rows: prev.rows || [],
              update_existing_only: v2State.bulkUpdateExistingOnly
            }
          });
          if (!r.data.ok) return showToast(r.data.error || 'Apply failed');
          const syncedCount = Array.isArray(r.data.synced_months) ? r.data.synced_months.length : Number(r.data.synced_months || 0);
          const parts = [`${r.data.updated} updated`];
          if (r.data.renamed_codes > 0) parts.push(`${r.data.renamed_codes} code(s) renamed`);
          if (r.data.inserted > 0) parts.push(`${r.data.inserted} inserted`);
          if (syncedCount > 0) parts.push(`${syncedCount} draft payroll month(s) synced`);
          showToast(`Bulk Update complete: ${parts.join(', ')}`);
          v2State.bulkPreview = null;
          window.closeDrawer();
          await window.HRMS_LOAD_STORE();
        } catch (err) {
          showToast(err.message);
        } finally {
          applyBtn.disabled = false;
        }
      };
    }
  }

  // ---------- In-App Multi-Select Bulk Edit Drawer ----------
  function openEmployeeBulkEditDrawer(empIds) {
    const ids = Array.isArray(empIds) ? empIds : [];
    if (ids.length === 0) return showToast('Select at least one employee checkbox first');
    const emap = window.getEmpMap();
    const selected = ids.map((id) => emap.get(id)).filter(Boolean);
    const branches = window.getActiveBranches ? window.getActiveBranches() : Array.from(new Set((window.state.store.employees || []).map((e) => e.branch).filter(Boolean))).sort();
    const depts = window.getActiveDepartments ? window.getActiveDepartments() : Array.from(new Set((window.state.store.employees || []).map((e) => e.department).filter(Boolean))).sort();

    window.openDrawer(`Bulk Edit ${selected.length} Selected Employee(s)`, `
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        ${selected.slice(0, 12).map((e) => `<span class="badge badge-info">${esc(e.code)} · ${esc(e.name)}</span>`).join('')}
        ${selected.length > 12 ? `<span class="badge badge-warn">+${selected.length - 12} more</span>` : ''}
      </div>
      <p class="sub" style="margin:0 0 12px">Leave any field as <strong>No Change</strong> to keep each employee's existing value.</p>
      <form id="bulk-edit-form" class="form-grid">
        <div class="field">
          <label>Branch</label>
          <select name="branch">
            <option value="">— No Change —</option>
            ${branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Department</label>
          <select name="department">
            <option value="">— No Change —</option>
            ${depts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Salary Mode</label>
          <select name="salary_mode">
            <option value="">— No Change —</option>
            <option value="gross">Fixed Gross</option>
            <option value="ctc_reverse">Reverse All-Inclusive CTC</option>
          </select>
        </div>
        <div class="field">
          <label>Employment Status</label>
          <select name="status" id="be-status">
            <option value="">— No Change —</option>
            <option value="active">Active</option>
            <option value="left">Left / Separated</option>
          </select>
        </div>
        <div class="field">
          <label>Date of Leaving (if Left)</label>
          <input type="date" name="dol" />
        </div>
        <div class="field">
          <label>CL Balance Override</label>
          <input type="number" name="balance_cl" step="0.5" placeholder="Leave blank for no change" />
        </div>
        <div class="field">
          <label>EPF Enabled</label>
          <select name="pf_enabled"><option value="">— No Change —</option><option value="true">Yes (Enabled)</option><option value="false">No (Disabled)</option></select>
        </div>
        <div class="field">
          <label>ESIC Enabled</label>
          <select name="esi_enabled"><option value="">— No Change —</option><option value="true">Yes (Enabled)</option><option value="false">No (Disabled)</option></select>
        </div>
        <div class="field">
          <label>P.Tax Enabled</label>
          <select name="ptax_enabled"><option value="">— No Change —</option><option value="true">Yes (Enabled)</option><option value="false">No (Disabled)</option></select>
        </div>
        <div class="field">
          <label>Salary Adjustment Type</label>
          <select name="salary_adjust_type">
            <option value="none">None</option>
            <option value="pct">Percentage Increase/Decrease (%)</option>
            <option value="flat">Flat Amount Change (₹)</option>
          </select>
        </div>
        <div class="field">
          <label>Adjustment Value (% or ₹)</label>
          <input type="number" name="salary_adjust_val" step="0.1" value="0" />
        </div>
        <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
          <button type="button" class="btn btn-sm" id="btn-be-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Apply Bulk Update (${selected.length})</button>
        </div>
      </form>
    `, true);

    document.getElementById('btn-be-cancel').onclick = () => window.closeDrawer();
    document.getElementById('bulk-edit-form').onsubmit = async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const patch = {};
      for (const k of ['branch', 'department', 'salary_mode', 'status', 'dol']) {
        const v = String(fd.get(k) || '').trim();
        if (v) patch[k] = v;
      }
      if (patch.status === 'left' && !patch.dol) {
        return showToast('Please enter Date of Leaving (DOL) when setting status to Left');
      }
      for (const bk of ['pf_enabled', 'esi_enabled', 'ptax_enabled']) {
        const v = String(fd.get(bk) || '');
        if (v === 'true') patch[bk] = true;
        else if (v === 'false') patch[bk] = false;
      }
      const cl = String(fd.get('balance_cl') || '').trim();
      if (cl !== '') patch.balance_cl = Number(cl);
      const adjType = String(fd.get('salary_adjust_type') || 'none');
      const adjVal = Number(fd.get('salary_adjust_val') || 0);
      if (adjType !== 'none' && adjVal !== 0) {
        patch.salary_adjust_type = adjType;
        patch.salary_adjust_val = adjVal;
      }

      const r = await apiFetch('/api/employees/bulk/edit', {
        method: 'POST',
        body: { employee_ids: ids, patch }
      });
      if (!r.data.ok) return showToast(r.data.error || 'Bulk edit failed');
      window.state.selectedEmpIds = [];
      window.closeDrawer();
      showToast(`Bulk updated ${r.data.modified_count} employee(s)`);
      await window.HRMS_LOAD_STORE();
    };
  }

  // ---------- Employee 360° Quick-Inspector Drawer (Instant Open, Audited 30s PII Reveal & Live Snapshot) ----------
  let active360EmpId = null;
  let pii360Timer = null;
  let pii360Interval = null;

  function clear360Timers() {
    if (pii360Timer) { clearTimeout(pii360Timer); pii360Timer = null; }
    if (pii360Interval) { clearInterval(pii360Interval); pii360Interval = null; }
    active360EmpId = null;
  }

  function openEmployee360(empId) {
    clear360Timers();
    const emap = window.getEmpMap();
    const e = emap.get(empId)
      || emap.get(String(empId))
      || (window.state.store?.employees || []).find((x) => String(x.id) === String(empId));
    if (!e) {
      showToast('Employee record not found');
      return;
    }
    empId = e.id;
    active360EmpId = empId;

    const statusStr = String(e.status || 'active').toLowerCase();
    const comp = window.getEmployeeComp(e);
    const basicRatio = Number(window.state.store.policies?.pf_basic_ratio ?? 0.5);
    const basic = Number(e.basic_fixed) > 0 ? Number(e.basic_fixed) : Math.round(comp.gross * basicRatio);
    const ratioPct = comp.gross > 0 ? Math.round((basic / comp.gross) * 1000) / 10 : 100;
    const wageFloorOk = ratioPct >= 50;
    const isReverseCtc = e.salary_mode === 'reverse_ctc';

    // Locate selected or latest payroll record for this employee
    const monthsMap = window.state.store?.payroll_months || {};
    const sortedMonths = Object.keys(monthsMap).sort().reverse();
    const prefMonth = window.state.selectedMonth;
    let snapYm = null;
    let snapRec = null;
    if (prefMonth && monthsMap[prefMonth]) {
      const found = (monthsMap[prefMonth].records || []).find((r) => r.employee_id === empId);
      if (found) { snapYm = prefMonth; snapRec = found; }
    }
    if (!snapRec) {
      for (const m of sortedMonths) {
        const found = (monthsMap[m].records || []).find((r) => r.employee_id === empId);
        if (found) { snapYm = m; snapRec = found; break; }
      }
    }

    const snapDed = snapRec
      ? (Number(snapRec.pf_emp || 0) + Number(snapRec.esi_emp || 0) + Number(snapRec.ptax || 0) + Number(snapRec.tds || 0) + Number(snapRec.advance_ded || 0))
      : 0;
    const payStatus = String(snapRec?.payment_status || 'pending').toLowerCase();
    const payBadgeCls = payStatus === 'paid' ? 'badge-pass' : (payStatus === 'hold' ? 'badge-warn' : 'badge-info');

    const renderPiiFields = (src) => `
      <div class="emp360-pii-item"><span class="muted">Bank A/C</span><strong class="mono">${esc(src.bank_account || '—')}</strong></div>
      <div class="emp360-pii-item"><span class="muted">IFSC</span><strong class="mono">${esc(src.ifsc || '—')}</strong></div>
      <div class="emp360-pii-item"><span class="muted">PAN</span><strong class="mono">${esc(src.pan || '—')}</strong></div>
      <div class="emp360-pii-item"><span class="muted">Aadhaar</span><strong class="mono">${esc(src.aadhaar || '—')}</strong></div>
      <div class="emp360-pii-item"><span class="muted">UAN (12d)</span><strong class="mono">${esc(src.uan || '—')}</strong></div>
      <div class="emp360-pii-item"><span class="muted">ESIC IP (10d)</span><strong class="mono">${esc(src.esic_ip || '—')}</strong></div>
      <div class="emp360-pii-item" style="grid-column:1 / -1"><span class="muted">DOJ / DOL</span><strong class="mono">${esc(e.doj || '—')} / ${esc(e.dol || (statusStr === 'active' ? 'Active' : '—'))}</strong></div>
    `;

    window.openDrawer(`Employee 360° — ${e.name}`, `
      <div class="emp360-badges">
        <span class="badge ${statusStr === 'active' ? 'badge-pass' : 'badge-risk'}">${esc(statusStr.toUpperCase())}</span>
        <span class="badge badge-info">${esc(e.code || '—')} · ${esc(e.branch || '—')} · ${esc(e.department || '—')}</span>
        <span class="badge ${wageFloorOk ? 'badge-pass' : 'badge-warn'}">50% Labour Code: ${ratioPct}% Basic</span>
      </div>

      <div class="emp360-kpi-grid">
        <div class="inc-preview-card accent">
          <div class="inc-preview-label">Monthly CTC</div>
          <div class="inc-preview-val">${fmtINR(comp.ctc)}</div>
          <div class="yoy-cell-sub">Gross ${fmtINR(comp.gross)} · In-Hand ${fmtINR(comp.net_pay)}</div>
        </div>
        <div class="inc-preview-card">
          <div class="inc-preview-label">Statutory Snapshot</div>
          <div class="inc-preview-val">PF ${fmtINR(comp.pf_emp)}+${fmtINR(comp.pf_com)}</div>
          <div class="yoy-cell-sub">ESI ${fmtINR(comp.esi_emp)}+${fmtINR(comp.esi_com)} · P.Tax ${fmtINR(comp.ptax)}</div>
        </div>
        <div class="inc-preview-card">
          <div class="inc-preview-label">Employment Status</div>
        <div class="inc-preview-val">${e.status === 'left' ? 'Exited' : 'Active'}</div>
          <div class="yoy-cell-sub">CL Balance: <strong>${Number(e.balance_cl ?? 0)}</strong> day(s)</div>
        </div>
        <div class="inc-preview-card">
          <div class="inc-preview-label">Salary Mode</div>
          <div class="inc-preview-val">${isReverseCtc ? 'Reverse CTC' : 'Fixed Gross'}</div>
          <div class="yoy-cell-sub">${e.pf_enabled ? 'PF' : 'No PF'} · ${e.esi_enabled ? 'ESIC' : 'No ESIC'} · ${e.ptax_enabled ? 'P.Tax' : 'No P.Tax'}</div>
        </div>
      </div>

      <div class="card" style="padding:13px">
        <div class="toolbar" style="margin-bottom:8px">
          <h3 style="margin:0">Payroll &amp; Attendance Snapshot${snapYm ? ` (${esc(monthLabel(snapYm))})` : ''}</h3>
          ${snapRec ? `<span class="badge ${payBadgeCls}">${esc(payStatus.toUpperCase())}</span>` : ''}
        </div>
        ${snapRec ? `
          <div class="emp360-payroll-grid">
            <div class="emp360-metric"><div class="emp360-metric-lbl">Present / CL</div><div class="emp360-metric-val">${Number(snapRec.present_days || 0)} / ${Number(snapRec.cl_taken || 0)}</div></div>
            <div class="emp360-metric"><div class="emp360-metric-lbl">Late / Payable</div><div class="emp360-metric-val">${Number(snapRec.late_days || 0)} / ${Number(snapRec.payable_days || 0)}d</div></div>
            <div class="emp360-metric"><div class="emp360-metric-lbl">Earned Gross</div><div class="emp360-metric-val">${fmtINR(snapRec.earned_gross || 0)}</div></div>
            <div class="emp360-metric"><div class="emp360-metric-lbl">Deductions</div><div class="emp360-metric-val ded">-${fmtINR(snapDed)}</div></div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;padding-top:8px;border-top:1px solid var(--border);font-size:12.5px">
            <span class="muted">In-Hand Bank Payout${snapRec.utr_number ? ` · UTR <code class="mono">${esc(snapRec.utr_number)}</code>` : ''}</span>
            <strong style="font-size:15px;color:var(--accent)">${fmtINR(snapRec.in_hand_bank || 0)}</strong>
          </div>
        ` : '<div style="font-size:12.5px;color:var(--muted)">No monthly payroll record generated for this employee yet.</div>'}
      </div>

      <div class="card" style="padding:13px">
        <div class="toolbar" style="margin-bottom:8px">
          <h3 style="margin:0">Private ID &amp; Bank Vault</h3>
          <div style="display:flex;gap:6px;align-items:center">
            <span id="pii-360-countdown" class="badge badge-warn" style="display:none"></span>
            <button type="button" class="btn btn-sm" id="btn-reveal-pii-360">Reveal for 30s (Audited)</button>
            <button type="button" class="btn btn-sm" id="btn-mask-pii-360" style="display:none">Mask Now</button>
          </div>
        </div>
        <div id="pii-vault-box" class="emp360-pii-grid">${renderPiiFields(e)}</div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="btn-360-edit">Edit Employee</button>
        ${snapRec ? `<button type="button" class="btn btn-sm" id="btn-360-payslip">View Payslip</button>` : ''}
        ${snapRec ? `<button type="button" class="btn btn-sm" id="btn-360-payslip-pdf">Payslip PDF</button>` : ''}
        <a class="btn btn-sm" href="/api/tds/form130-pdf/${encodeURIComponent(e.id)}" download>Form 130 (Form 16) PDF</a>
        ${statusStr === 'left' ? `<a class="btn btn-sm" href="/api/fnf/pdf/${encodeURIComponent(e.id)}" download>FnF Settlement PDF</a>` : ''}
      </div>

      <div class="card" style="padding:13px">
        <h3 style="margin:0 0 8px">Per-Employee Change-Log</h3>
        <div id="emp-360-audit-box" style="font-size:12px;color:var(--muted)">Loading audit history…</div>
      </div>
    `, true);

    const editBtn = document.getElementById('btn-360-edit');
    if (editBtn) editBtn.onclick = () => { clear360Timers(); window.openEmployeeDrawer(empId); };

    const psBtn = document.getElementById('btn-360-payslip');
    if (psBtn && snapYm) {
      psBtn.onclick = () => {
        clear360Timers();
        window.state.selectedMonth = snapYm;
        if (typeof window.openPayslip === 'function') window.openPayslip(empId);
      };
    }
    const psPdfBtn = document.getElementById('btn-360-payslip-pdf');
    if (psPdfBtn && snapYm) {
      psPdfBtn.onclick = () => {
        window.state.selectedMonth = snapYm;
        if (typeof window.downloadPayslipPDF === 'function') window.downloadPayslipPDF(empId);
      };
    }
    const pinBtn = document.getElementById('btn-360-pinmap');
    if (pinBtn) pinBtn.onclick = () => { clear360Timers(); openPinMapperDrawer(); };

    const revBtn = document.getElementById('btn-reveal-pii-360');
    const maskBtn = document.getElementById('btn-mask-pii-360');
    const cdBadge = document.getElementById('pii-360-countdown');

    const maskNow = (silent = false) => {
      if (pii360Timer) { clearTimeout(pii360Timer); pii360Timer = null; }
      if (pii360Interval) { clearInterval(pii360Interval); pii360Interval = null; }
      const box = document.getElementById('pii-vault-box');
      if (box && active360EmpId === empId) box.innerHTML = renderPiiFields(e);
      if (revBtn) { revBtn.style.display = ''; revBtn.disabled = false; revBtn.textContent = 'Reveal for 30s (Audited)'; }
      if (maskBtn) maskBtn.style.display = 'none';
      if (cdBadge) cdBadge.style.display = 'none';
      if (!silent) showToast('PII re-masked');
    };

    if (maskBtn) maskBtn.onclick = () => maskNow(false);

    if (revBtn) {
      revBtn.onclick = async () => {
        revBtn.disabled = true;
        revBtn.textContent = 'Decrypting…';
        try {
          const r = await apiFetch(`/api/pii/reveal/${encodeURIComponent(empId)}`);
          if (active360EmpId !== empId) return;
          if (!r.data.ok) {
            revBtn.disabled = false;
            revBtn.textContent = 'Reveal for 30s (Audited)';
            return showToast(r.data.error || 'PII reveal not permitted');
          }
          const p = r.data.pii || {};
          const box = document.getElementById('pii-vault-box');
          if (box) box.innerHTML = renderPiiFields(p);
          revBtn.style.display = 'none';
          if (maskBtn) maskBtn.style.display = '';
          let secs = 30;
          if (cdBadge) { cdBadge.textContent = `Auto-masking in ${secs}s`; cdBadge.style.display = ''; }
          showToast('PII decrypted & logged to immutable Audit Trail');
          pii360Interval = setInterval(() => {
            secs -= 1;
            if (active360EmpId !== empId) { clear360Timers(); return; }
            if (cdBadge && secs > 0) cdBadge.textContent = `Auto-masking in ${secs}s`;
          }, 1000);
          pii360Timer = setTimeout(() => maskNow(true), 30000);
        } catch (err) {
          revBtn.disabled = false;
          revBtn.textContent = 'Reveal for 30s (Audited)';
          showToast(err.message || 'PII reveal failed');
        }
      };
    }

    // Load per-employee audit log asynchronously without blocking drawer open
    apiFetch(`/api/audit?entity_type=employee&entity_id=${encodeURIComponent(empId)}&limit=10`)
      .then((r) => {
        if (active360EmpId !== empId) return;
        const box = document.getElementById('emp-360-audit-box');
        if (!box) return;
        if (r.status === 403) {
          box.innerHTML = '<span class="muted">Audit history is restricted to HR / Admin / Auditor roles.</span>';
          return;
        }
        const logs = r.data?.ok ? (r.data.logs || []) : [];
        if (logs.length === 0) {
          box.innerHTML = '<span class="muted">No recent audited events for this employee yet.</span>';
          return;
        }
        box.innerHTML = logs.map((a) => `
          <div class="emp360-audit-row">
            <div><strong class="mono">${esc(a.action)}</strong> by ${esc(a.actor || 'system')}</div>
            <span class="muted">${a.ts ? new Date(a.ts).toLocaleString('en-IN') : '—'}</span>
          </div>
        `).join('');
      })
      .catch(() => {
        if (active360EmpId !== empId) return;
        const box = document.getElementById('emp-360-audit-box');
        if (box) box.innerHTML = '<span class="muted">Unable to load audit log right now.</span>';
      });
  }

  // ---------- 4-Step Guided Monthly Payroll Wizard ----------
  async function openPayrollWizard() {
    const ym = window.state.selectedMonth;
    const mobj = window.state.store.payroll_months[ym];
    if (!mobj) return;
    let chk = { checks: [], blockers: [], warnings: [], ready_to_lock: true };
    try {
      const r = await apiFetch(`/api/payroll/checklist/${ym}`);
      if (r.data.ok) chk = r.data;
    } catch (chkErr) {
      console.warn('[SimpleHR] Payroll checklist fetch warning:', chkErr.message);
    }

    const st = mobj.status || 'draft';
    const nextAction = st === 'draft' ? 'reviewed' : (st === 'reviewed' ? 'approved' : (st === 'approved' ? 'locked' : (st === 'locked' ? 'paid' : null)));

    window.openDrawer(`4-Step Guided Payroll Run Wizard — ${monthLabel(ym)}`, `
      <div class="state-steps" style="margin-bottom:8px">
        ${['draft', 'reviewed', 'approved', 'locked', 'paid'].map((s, idx) => {
          const curIdx = ['draft', 'reviewed', 'approved', 'locked', 'paid'].indexOf(st);
          const cls = idx < curIdx ? 'done' : (idx === curIdx ? 'current' : '');
          return `<span class="state-step ${cls}">${idx + 1}. ${s}</span>`;
        }).join('')}
      </div>

      <div class="card" style="padding:14px">
        <h3>Step 1 &amp; 2 — Pre-Run Anomaly &amp; Compliance Checklist</h3>
        <div class="check-list">
          ${(chk.checks || []).map((c) => `
            <div class="check-row ${c.passed ? 'pass' : 'fail'}">
              <span>${c.passed ? '✓' : '⚠'} ${esc(c.label)}</span>
              <span class="badge ${c.passed ? 'badge-pass' : 'badge-warn'}">${c.passed ? 'PASS' : `${c.count} Flag(s)`}</span>
            </div>
          `).join('')}
        </div>
        ${(chk.warnings || []).length > 0 ? `
          <details style="margin-top:10px;font-size:12px">
            <summary style="cursor:pointer;font-weight:600;color:var(--warn-ink)">Inspect ${chk.warnings.length} Warning Detail(s)</summary>
            <div style="margin-top:6px;max-height:140px;overflow-y:auto;display:grid;gap:4px">
              ${chk.warnings.slice(0, 25).map((w) => `<div><strong>${esc(w.code || w.emp)}:</strong> ${esc(w.detail)}</div>`).join('')}
            </div>
          </details>
        ` : ''}
      </div>

      <div class="card" style="padding:14px">
        <h3>Step 3 — Workflow State Transition &amp; Lock</h3>
        <p class="sub" style="margin-bottom:10px">Current status: <strong>${st.toUpperCase()}</strong>. Locking automatically creates a pre-lock backup snapshot and blocks silent edits.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${nextAction ? `<button type="button" class="btn btn-primary" id="btn-wiz-advance" data-next="${nextAction}">Advance to ${nextAction.toUpperCase()} →</button>` : '<span class="badge badge-pass">Month Completed &amp; PAID</span>'}
          ${(st === 'locked' || st === 'paid') && v2State.user?.role === 'super_admin' ? `<button type="button" class="btn btn-danger btn-sm" id="btn-wiz-reopen">Super Admin Reopen</button>` : ''}
        </div>
      </div>

      <div class="card" style="padding:14px">
        <h3>Step 4 — One-Click Statutory &amp; Bank Exports</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <a class="btn btn-primary btn-sm" href="/api/exports/pack/${ym}" download>Download All-in-One Compliance ZIP</a>
          <a class="btn btn-sm" href="/api/exports/ecr/${ym}" download>EPFO ECR .txt</a>
          <a class="btn btn-sm" href="/api/exports/esic/${ym}" download>ESIC MC .xls</a>
          <a class="btn btn-sm" href="/api/exports/ptax/${ym}" download>WB P.Tax Form III</a>
          <a class="btn btn-sm" href="/api/exports/bank/${ym}?format=hdfc" download>HDFC Bank CSV</a>
          <a class="btn btn-sm" href="/api/exports/gl/${ym}" download>Accounting GL CSV</a>
        </div>
      </div>
    `, true);

    const advBtn = document.getElementById('btn-wiz-advance');
    if (advBtn) {
      advBtn.onclick = async () => {
        const res = await apiFetch(`/api/payroll/transition/${ym}`, { method: 'POST', body: { status: advBtn.dataset.next } });
        if (!res.data.ok) return showToast(res.data.error);
        showToast(`Payroll ${ym} moved to ${advBtn.dataset.next.toUpperCase()}`);
        await window.HRMS_LOAD_STORE();
        openPayrollWizard();
      };
    }
    const reopenBtn = document.getElementById('btn-wiz-reopen');
    if (reopenBtn) {
      reopenBtn.onclick = async () => {
        const reason = await window.uiPrompt('Mandatory audit reason to reopen this LOCKED/PAID month:', {
          title: 'Reopen Locked Payroll Month',
          placeholder: 'Enter audit reason (min 3 chars)',
          confirmText: 'Reopen Month',
          danger: true,
          minLength: 3
        });
        if (!reason) return;
        const res = await apiFetch(`/api/payroll/transition/${ym}`, { method: 'POST', body: { status: 'draft', reason } });
        if (!res.data.ok) return showToast(res.data.error);
        showToast(`Payroll ${ym} reopened to DRAFT (audited)`);
        await window.HRMS_LOAD_STORE();
        openPayrollWizard();
      };
    }
  }

  // ---------- 2026 Compliance & Exports Hub View ----------
  function renderComplianceView() {
    const months = Object.keys(window.state.store.payroll_months || {}).sort();
    const ym = window.state.selectedMonth || months[months.length - 1];
    const sum = v2State.exportSummary;
    const emps = window.state.store.employees || [];
    const leftEmps = emps.filter((e) => String(e.status || '').toLowerCase() === 'left');
    const activeTdsId = v2State.tdsEmpId || emps[0]?.id || '';
    const settledFnfList = (window.state.store.fnf_settlements || []).slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    const settledFnfMap = new Map(settledFnfList.map((f) => [f.employee_id, f]));
    const pendingLeftEmps = leftEmps.filter((e) => !settledFnfMap.has(e.id));
    const editingFnf = v2State.fnfEditingId ? settledFnfMap.get(v2State.fnfEditingId) || null : null;
    const editingFnfEmp = editingFnf ? (emps.find((e) => e.id === editingFnf.employee_id) || null) : null;
    const activeFnfEmp = pendingLeftEmps.find((e) => e.id === v2State.fnfEmpId) || pendingLeftEmps[0] || null;
    const activeFnfId = activeFnfEmp?.id || '';
    const activeFnfPreview = v2State.fnfPreview && settledFnfMap.has(v2State.fnfPreview.employee_id) ? v2State.fnfPreview : null;
    const fnfTotalNet = settledFnfList.reduce((acc, f) => acc + Number(f.net_payable || 0), 0);
    const fnfPaidCount = settledFnfList.filter((f) => f.status === 'paid').length;

    const compCompanyName = window.state.store?.company?.name || window.state.store?.meta?.company_name || 'Active Company';
    return `
      <div class="view">
        <section class="mod-hero mod-hero-amber">
          <div class="mod-hero-top">
            <div>
              <div class="mod-hero-eyebrow">
                <span class="mod-hero-pill">Statutory Compliance · v3.7 Final</span>
                <span class="mod-hero-pill">${esc(compCompanyName)}</span>
                <span class="mod-hero-pill">${esc(monthLabel(ym))}</span>
              </div>
              <h2 class="mod-hero-title">Compliance &amp; Statutory Exports</h2>
              <p class="mod-hero-sub">Download ready-to-upload monthly PF (EPFO ECR), ESIC, West Bengal P.Tax, bank transfer files, TDS Form 130, and 2-day FnF settlements.</p>
            </div>
            <div class="mod-hero-actions">
              <a class="btn btn-sm mod-hero-btn" href="/api/exports/pack/${ym}" download>↓ Monthly Compliance ZIP</a>
            </div>
          </div>
          <div class="mod-hero-kpis">
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">PF Challan (EPFO)</div><div class="mod-hero-kpi-val">${fmtINR(sum?.ecr?.grand_challan_payable || 0)}</div></div>
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">ESIC Payable</div><div class="mod-hero-kpi-val">${fmtINR(sum?.esic?.total_contribution || 0)}</div></div>
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">WB P.Tax</div><div class="mod-hero-kpi-val">${fmtINR(sum?.ptax?.total_ptax || 0)}</div></div>
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Net Bank Payout</div><div class="mod-hero-kpi-val">${fmtINR(sum?.bank?.total_payable || 0)}</div></div>
          </div>
        </section>
        <div class="card">
          <div class="toolbar">
            <div class="tab-bar">
              <button type="button" class="tab-btn ${v2State.compTab === 'exports' ? 'active' : ''}" data-comp-tab="exports">Statutory &amp; Bank Exports</button>
              <button type="button" class="tab-btn ${v2State.compTab === 'tds' ? 'active' : ''}" data-comp-tab="tds">Income Tax (TDS)</button>
              <button type="button" class="tab-btn ${v2State.compTab === 'fnf' ? 'active' : ''}" data-comp-tab="fnf">Final Settlement &amp; Gratuity</button>
              <button type="button" class="tab-btn ${v2State.compTab === 'gl' ? 'active' : ''}" data-comp-tab="gl">Accounting Journal</button>
            </div>
            <div class="toolbar-group">
              <select id="comp-month">
                ${months.map((m) => `<option value="${m}" ${m === ym ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}
              </select>
              <a class="btn btn-primary btn-sm" href="/api/exports/pack/${ym}" download>Download Monthly Compliance ZIP</a>
            </div>
          </div>
        </div>

        ${v2State.compTab === 'exports' ? `
          <div class="export-grid" style="margin-top:14px">
            <div class="export-card">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <h3 style="margin:0">EPFO ECR v2 (.txt)</h3>
                  <span class="badge badge-info">Ceiling ${fmtINR(sum?.epfo_rule?.wage_ceiling || 25000)}</span>
                </div>
                <p class="sub" style="margin:6px 0 8px">11-column <code>#~#</code> delimited, zero-header. Dual effective-dated ceiling (₹15k ≤16 Sep 2026 / ₹25k ≥17 Sep 2026).</p>
                <div class="export-stat">${fmtINR(sum?.ecr?.grand_challan_payable || 0)}</div>
                <div class="yoy-cell-sub">${sum?.ecr?.member_count || 0} PF members · Admin ${fmtINR(sum?.ecr?.admin_charges || 0)}</div>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/exports/ecr/${ym}" download>Download EPFO ECR .txt</a>
            </div>

            <div class="export-card">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <h3 style="margin:0">ESIC MC Upload (.xls)</h3>
                  <span class="badge badge-info">6-Mo Lock</span>
                </div>
                <p class="sub" style="margin:6px 0 8px">6 Text columns, upward rupee rounding, contractual gross check (₹21k / ₹25k PwD) &amp; Reason Codes 0–13.</p>
                <div class="export-stat">${fmtINR(sum?.esic?.grand_challan_payable || 0)}</div>
                <div class="yoy-cell-sub">${sum?.esic?.ip_count || 0} IPs · Emp ${fmtINR(sum?.esic?.total_esi_emp || 0)} + Org ${fmtINR(sum?.esic?.total_esi_org || 0)}</div>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/exports/esic/${ym}" download>Download ESIC MC .xls</a>
            </div>

            <div class="export-card">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <h3 style="margin:0">West Bengal P.Tax Form III</h3>
                  <span class="badge badge-info">Due 21st</span>
                </div>
                <p class="sub" style="margin:6px 0 8px">Slab-wise Form III return + branch-wise PTRC totals.</p>
                <div class="export-stat">${fmtINR(sum?.ptax?.total_tax || 0)}</div>
                <div class="yoy-cell-sub">Official WB slabs: Nil / ₹110 / ₹130 / ₹150 / ₹200</div>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/exports/ptax/${ym}" download>Download WB Form III CSV</a>
            </div>

            <div class="export-card">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <h3 style="margin:0">Bank Bulk Payout</h3>
                  <span class="badge badge-info">IFSC Validated</span>
                </div>
                <p class="sub" style="margin:6px 0 8px">Validated 11-char IFSC, stripped special chars, Text-typed A/C, auto IFT/NEFT/RTGS routing.</p>
                <div class="export-stat">${fmtINR(sum?.bank?.total_amount || 0)}</div>
                <div class="yoy-cell-sub">${sum?.bank?.transfer_count || 0} transfers · ${(sum?.bank?.warnings || []).length} IFSC/A/C warning(s)</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <a class="btn btn-primary btn-sm" href="/api/exports/bank/${ym}?format=hdfc" download>HDFC ENet</a>
                <a class="btn btn-sm" href="/api/exports/bank/${ym}?format=icici" download>ICICI CIB</a>
                <a class="btn btn-sm" href="/api/exports/bank/${ym}?format=sbi" download>SBI CMP</a>
              </div>
            </div>

            <div class="export-card">
              <div>
                <h3 style="margin:0">Accounting Journal</h3>
                <p class="sub" style="margin:6px 0 8px">Balanced Double-Entry Debit/Credit journal voucher ready for Tally or Zoho Books.</p>
                <div class="export-stat">${fmtINR(sum?.gl?.total_debit || 0)}</div>
                <div class="yoy-cell-sub">Dr = Cr Balanced (${(sum?.gl?.entries || []).length} ledger lines)</div>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/exports/gl/${ym}" download>Download GL Journal CSV</a>
            </div>

            <div class="export-card">
              <div>
                <h3 style="margin:0">All-in-One Compliance ZIP</h3>
                <p class="sub" style="margin:6px 0 8px">Bundles ECR .txt, ESIC .xls, WB Form III, HDFC Bank CSV, GL Journal + all employee A4 PDF payslips.</p>
                <div class="export-stat">1 Click</div>
                <div class="yoy-cell-sub">Accountant &amp; CA-ready monthly archive</div>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/exports/pack/${ym}" download>Download Complete ZIP</a>
            </div>
          </div>
        ` : v2State.compTab === 'tds' ? `
          <div class="card" style="margin-top:14px">
            <h2>Income-tax Act, 2025 — Sec 392(1) TDS &amp; Form 130 (Form 16)</h2>
            <p class="sub">New Regime Default (₹75,000 Std Ded, 7 slabs, ₹60,000 Sec 87A Rebate up to ₹12.75L gross + Marginal Relief) vs. Old Regime.</p>
            <div class="toolbar" style="margin-bottom:14px">
              <div class="toolbar-group">
                <select id="tds-emp-sel">
                  ${emps.map((e) => `<option value="${e.id}" ${e.id === activeTdsId ? 'selected' : ''}>${esc(e.name)} (${esc(e.code)} · ${fmtINR(e.base_gross)}/mo)</option>`).join('')}
                </select>
                <select id="tds-regime-sel">
                  <option value="new">New Regime (2025 Act Default)</option>
                  <option value="old">Old Regime (80C / 80D / HRA)</option>
                </select>
                <button type="button" class="btn btn-primary btn-sm" id="btn-calc-tds">Compute TDS</button>
              </div>
              <a class="btn btn-sm" id="btn-dl-form130" href="/api/tds/form130-pdf/${encodeURIComponent(activeTdsId)}" download>Download Form 130 PDF</a>
            </div>
            ${v2State.tdsPreview ? `
              <div class="summary-strip">
                <div><div class="summary-item-label">Annual Gross</div><div class="summary-item-val">${fmtINR(v2State.tdsPreview.annual_gross)}</div></div>
                <div><div class="summary-item-label">Taxable Income</div><div class="summary-item-val">${fmtINR(v2State.tdsPreview.taxable_income)}</div></div>
                <div><div class="summary-item-label">87A Rebate / Relief</div><div class="summary-item-val accent">-${fmtINR(v2State.tdsPreview.rebate_87a + (v2State.tdsPreview.marginal_relief || 0))}</div></div>
                <div><div class="summary-item-label">Annual Tax (+4% Cess)</div><div class="summary-item-val">${fmtINR(v2State.tdsPreview.annual_tax)}</div></div>
                <div><div class="summary-item-label">Monthly TDS</div><div class="summary-item-val accent">${fmtINR(v2State.tdsPreview.monthly_tds)}/mo</div></div>
              </div>
            ` : '<div style="color:var(--muted);font-size:13px">Select an employee and click <strong>Compute TDS</strong>.</div>'}
          </div>
        ` : v2State.compTab === 'fnf' ? `
          <div class="card" style="margin-top:14px" id="fnf-mgmt-card">
            <div class="toolbar" style="margin-bottom:10px">
              <div>
                <h2 style="margin:0">Final Settlement (FnF) &amp; Gratuity Management</h2>
                <p class="sub" style="margin:3px 0 0">Code on Wages Sec 17(2): settle unpaid wages within 2 working days of Last Working Day. Gratuity: <code>(15 × Last Wages × Years) / 26</code> (₹20L cap).</p>
              </div>
            </div>

            <div class="summary-strip" style="margin-bottom:16px">
              <div><div class="summary-item-label">Pending Left Staff</div><div class="summary-item-val" style="color:${pendingLeftEmps.length > 0 ? 'var(--risk-ink)' : 'var(--pass-ink)'}">${pendingLeftEmps.length}</div></div>
              <div><div class="summary-item-label">Completed Settlements</div><div class="summary-item-val">${settledFnfList.length}</div></div>
              <div><div class="summary-item-label">Paid / Approved</div><div class="summary-item-val">${fnfPaidCount} Paid · ${settledFnfList.length - fnfPaidCount} Approved</div></div>
              <div><div class="summary-item-label">Total Net FnF Payable</div><div class="summary-item-val accent">${fmtINR(fnfTotalNet)}</div></div>
            </div>

            ${editingFnf ? `
              <div style="padding:14px;border:1px solid var(--accent);border-radius:10px;background:var(--surface-2);margin-bottom:16px">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px">
                  <div>
                    <span class="badge badge-warn" style="margin-right:6px">EDITING SETTLEMENT</span>
                    <strong>${esc(editingFnf.employee_name || editingFnfEmp?.name || editingFnf.employee_id)}</strong>
                    <span style="color:var(--muted);font-size:12.5px"> (${esc(editingFnf.employee_code || editingFnfEmp?.code || '')})</span>
                  </div>
                  <button type="button" class="btn btn-sm" id="btn-fnf-cancel-edit">Cancel Edit</button>
                </div>
                <input type="hidden" id="fnf-emp-sel" value="${esc(editingFnf.employee_id)}" />
                <div class="form-grid" style="margin-bottom:12px">
                  <div class="field"><label>Last Working Day (DOL)</label><input type="date" id="fnf-dol" value="${esc(editingFnf.last_working_day || editingFnfEmp?.dol || new Date().toISOString().slice(0, 10))}" /></div>
                  <div class="field"><label>Worked Days in Exit Month</label><input type="number" id="fnf-worked" min="0" max="31" step="0.5" value="${Number(editingFnf.worked_days ?? 15)}" /></div>
                  <div class="field"><label>Pending Advances / Recoveries (₹)</label><input type="number" id="fnf-rec" min="0" value="${Number(editingFnf.recoveries || 0)}" /></div>
                  <div class="field">
                    <label>Settlement Status</label>
                    <select id="fnf-status">
                      <option value="approved" ${editingFnf.status !== 'paid' ? 'selected' : ''}>Approved (Pending Payout)</option>
                      <option value="paid" ${editingFnf.status === 'paid' ? 'selected' : ''}>Paid &amp; Closed</option>
                    </select>
                  </div>
                  <div class="field" style="grid-column:1 / -1"><label>Remarks / Payment Reference</label><input type="text" id="fnf-remarks" value="${esc(editingFnf.remarks || '')}" placeholder="Optional UTR, cheque no., or exit note…" /></div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn btn-primary btn-sm" id="btn-calc-fnf">Update Final Settlement</button>
                  <button type="button" class="btn btn-sm" id="btn-fnf-cancel-edit-2">Cancel</button>
                </div>
              </div>
            ` : pendingLeftEmps.length === 0 ? `
              <div style="padding:14px 16px;border:1px dashed var(--line);border-radius:10px;color:var(--muted);font-size:13px;margin-bottom:16px">
                ${leftEmps.length === 0
                  ? 'No employees are currently marked as <strong>Left</strong>. Mark an employee as <strong>Left</strong> in the <strong>Employees</strong> section to run Final Settlement &amp; Gratuity.'
                  : `All <strong>${settledFnfList.length}</strong> Left employee(s) have completed Final Settlements. Use the <strong>Completed Final Settlements</strong> list below to edit, mark as paid, or download PDFs.`}
              </div>
            ` : `
              <div style="padding:14px;border:1px solid var(--line);border-radius:10px;margin-bottom:16px">
                <div style="font-weight:600;font-size:13.5px;margin-bottom:10px">New Final Settlement — Pending Left Employees (${pendingLeftEmps.length})</div>
                <div class="form-grid" style="margin-bottom:12px">
                  <div class="field">
                    <label>Pending Left Employee</label>
                    <select id="fnf-emp-sel">
                      ${pendingLeftEmps.map((e) => `<option value="${e.id}" ${e.id === activeFnfId ? 'selected' : ''}>${esc(e.name)} (${esc(e.code)} · DOL: ${esc(e.dol || 'Not set')})</option>`).join('')}
                    </select>
                  </div>
                  <div class="field"><label>Last Working Day (DOL)</label><input type="date" id="fnf-dol" value="${esc(activeFnfEmp?.dol || new Date().toISOString().slice(0, 10))}" /></div>
                  <div class="field"><label>Worked Days in Exit Month</label><input type="number" id="fnf-worked" min="0" max="31" step="0.5" value="15" /></div>
                  <div class="field"><label>Pending Advances / Recoveries (₹)</label><input type="number" id="fnf-rec" min="0" value="0" /></div>
                  <div class="field">
                    <label>Initial Status</label>
                    <select id="fnf-status">
                      <option value="approved" selected>Approved (Pending Payout)</option>
                      <option value="paid">Paid &amp; Closed</option>
                    </select>
                  </div>
                  <div class="field"><label>Remarks / Reference</label><input type="text" id="fnf-remarks" value="" placeholder="Optional exit note or UTR…" /></div>
                </div>
                <div style="display:flex;gap:8px">
                  <button type="button" class="btn btn-primary btn-sm" id="btn-calc-fnf">Calculate &amp; Complete FnF</button>
                </div>
              </div>
            `}

            ${activeFnfPreview ? `
              <div style="padding:12px 14px;border:1px solid var(--pass-ink);border-radius:10px;margin-bottom:16px">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px">
                  <div style="font-weight:600;font-size:13px">Latest Saved Settlement — ${esc(activeFnfPreview.employee_name)} (${esc(activeFnfPreview.employee_code)})</div>
                  <a class="btn btn-primary btn-sm" href="/api/fnf/pdf/${encodeURIComponent(activeFnfPreview.employee_id)}" download>Download FnF PDF</a>
                </div>
                <div class="summary-strip">
                  <div><div class="summary-item-label">2-Day Statutory Due By</div><div class="summary-item-val" style="color:var(--risk-ink)">${esc(activeFnfPreview.due_by_date)}</div></div>
                  <div><div class="summary-item-label">Pro-Rata + Leave Encash</div><div class="summary-item-val">${fmtINR(Number(activeFnfPreview.prorata_salary || 0) + Number(activeFnfPreview.leave_encashment || 0))}</div></div>
                  <div><div class="summary-item-label">Gratuity (${activeFnfPreview.gratuity_details?.rounded_years || 0}y)</div><div class="summary-item-val">${fmtINR(activeFnfPreview.gratuity_amount)}</div></div>
                  <div><div class="summary-item-label">Statutory Bonus</div><div class="summary-item-val">${fmtINR(activeFnfPreview.bonus_amount)}</div></div>
                  <div><div class="summary-item-label">Net FnF Payable</div><div class="summary-item-val accent">${fmtINR(activeFnfPreview.net_payable)}</div></div>
                </div>
              </div>
            ` : ''}

            <div style="margin-top:6px">
              <h3 style="margin:0 0 8px;font-size:15px">Completed Final Settlements (${settledFnfList.length})</h3>
              ${settledFnfList.length === 0 ? `
                <div style="color:var(--muted);font-size:13px;padding:10px 0">No completed Final Settlements recorded yet.</div>
              ` : `
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>LWD / Due By</th>
                        <th class="num">Pro-Rata + Leave</th>
                        <th class="num">Gratuity</th>
                        <th class="num">Bonus</th>
                        <th class="num">Recoveries</th>
                        <th class="num">Net Payable</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${settledFnfList.map((f) => {
                        const isPaid = f.status === 'paid';
                        const proPlusLeave = Number(f.prorata_salary || 0) + Number(f.leave_encashment || 0);
                        return `
                          <tr>
                            <td>
                              <div style="font-weight:600">${esc(f.employee_name || f.employee_id)}</div>
                              <div style="font-size:11.5px;color:var(--muted)">${esc(f.employee_code || '')}${f.branch ? ' · ' + esc(f.branch) : ''}${f.remarks ? ' · ' + esc(f.remarks) : ''}</div>
                            </td>
                            <td style="white-space:nowrap">
                              <div>${esc(f.last_working_day || '—')}</div>
                              <div style="font-size:11.5px;color:var(--muted)">Due ${esc(f.due_by_date || '—')}</div>
                            </td>
                            <td class="num">${fmtINR(proPlusLeave)}</td>
                            <td class="num">${fmtINR(f.gratuity_amount || 0)}</td>
                            <td class="num">${fmtINR(f.bonus_amount || 0)}</td>
                            <td class="num">${Number(f.recoveries || 0) > 0 ? '-' + fmtINR(f.recoveries) : '₹0'}</td>
                            <td class="num" style="font-weight:700;color:var(--accent)">${fmtINR(f.net_payable || 0)}</td>
                            <td>
                              <span class="badge ${isPaid ? 'badge-pass' : 'badge-warn'}">${isPaid ? 'Paid' : 'Approved'}</span>
                              ${isPaid && f.paid_date ? `<div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(f.paid_date)}</div>` : ''}
                            </td>
                            <td style="white-space:nowrap">
                              <button type="button" class="btn btn-sm" data-fnf-edit="${esc(f.employee_id)}">Edit</button>
                              <button type="button" class="btn btn-sm" data-fnf-status="${esc(f.employee_id)}" data-next-status="${isPaid ? 'approved' : 'paid'}">${isPaid ? 'Unmark Paid' : 'Mark Paid'}</button>
                              <a class="btn btn-primary btn-sm" href="/api/fnf/pdf/${encodeURIComponent(f.employee_id)}" download>PDF</a>
                              <button type="button" class="btn btn-sm" data-fnf-del="${esc(f.employee_id)}" data-fnf-name="${esc(f.employee_name || f.employee_code || f.employee_id)}" title="Delete settlement and move back to Pending">Delete</button>
                            </td>
                          </tr>
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                </div>
              `}
            </div>
          </div>
        ` : `
          <div class="card" style="margin-top:14px">
            <div class="toolbar" style="margin-bottom:10px">
              <div><h2 style="margin:0">Double-Entry Accounting Journal (${monthLabel(ym)})</h2><p class="sub" style="margin:2px 0 0">Balanced Debit/Credit summary ready for Tally / CA filing.</p></div>
              <a class="btn btn-primary btn-sm" href="/api/exports/gl/${ym}" download>Export GL CSV</a>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Ledger Name</th><th>Narration</th><th class="num">Debit (₹)</th><th class="num">Credit (₹)</th></tr></thead>
                <tbody>
                  ${(sum?.gl?.entries || []).map((e) => `
                    <tr>
                      <td><strong>${esc(e.ledger)}</strong></td>
                      <td style="color:var(--muted)">${esc(e.narration)}</td>
                      <td class="num">${e.type === 'Dr' ? fmtINR(e.amount) : '—'}</td>
                      <td class="num">${e.type === 'Cr' ? fmtINR(e.amount) : '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="2">TOTAL BALANCED VOUCHER</td>
                    <td class="num">${fmtINR(sum?.gl?.total_debit || 0)}</td>
                    <td class="num">${fmtINR(sum?.gl?.total_credit || 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        `}
      </div>
    `;
  }

  // ---------- Biometric & Operations Hub View ----------
  function renderOperationsView() {
    const months = Object.keys(window.state.store.payroll_months || {}).sort();
    const ym = window.state.selectedMonth || months[months.length - 1];
    const arrears = window.state.store.arrears_loans || [];
    const emps = window.state.store.employees || [];
    const emap = window.getEmpMap();
    const branches = Array.from(new Set(emps.map((e) => e.branch).filter(Boolean))).sort();
    const bioEx = v2State.bioExcelPreview;
    const devices = v2State.bioDevices || [];
    const pending = v2State.bioPending || [];
    const netInfo = v2State.bioNetwork || { primary_ip: '127.0.0.1', primary_subnet: '192.168.1', http_port: 4321, ebkn_ws_port: 8089, ebkn_tcp_port: 5005, bio_lan_enabled: false };
    const scanRes = v2State.bioScanResults;
    const prefill = v2State.bioPrefill || {};
    const board = v2State.liveBoard || { date: new Date().toISOString().slice(0, 10), total_punches_today: 0, staff_checked_in: 0, on_time_count: 0, grace_count: 0, late_count: 0, board: [] };
    const origin = window.location.origin;
    const lanIp = netInfo.primary_ip || '127.0.0.1';

    const opsCompanyName = window.state.store?.company?.name || window.state.store?.meta?.company_name || 'Active Company';
    return `
      <div class="view">
        <section class="mod-hero mod-hero-blue">
          <div class="mod-hero-top">
            <div>
              <div class="mod-hero-eyebrow">
                <span class="mod-hero-pill">Payroll Operations</span>
                <span class="mod-hero-pill">${esc(opsCompanyName)}</span>
                <span class="mod-hero-pill">${esc(monthLabel(ym))}</span>
              </div>
              <h2 class="mod-hero-title">Loans, Arrears &amp; Bank Matching</h2>
              <p class="mod-hero-sub">Manage employee loans, salary arrears, and match bank payout reference numbers in one place.</p>
            </div>
          </div>
          <div class="mod-hero-kpis">
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Checked In Today</div><div class="mod-hero-kpi-val">${board.staff_checked_in || 0}</div></div>
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Arrears &amp; Loans</div><div class="mod-hero-kpi-val">${arrears.length}</div></div>
            <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Active Period</div><div class="mod-hero-kpi-val">${esc(monthLabel(ym))}</div></div>
          </div>
        </section>
        <div class="card">
          <div class="toolbar">
            <div class="tab-bar">
              <button type="button" class="tab-btn ${v2State.opsTab === 'arrears' ? 'active' : ''}" data-ops-tab="arrears">Loans &amp; Arrears (${arrears.length})</button>
              <button type="button" class="tab-btn ${v2State.opsTab === 'reconcile' ? 'active' : ''}" data-ops-tab="reconcile">Bank Payout Matching</button>
            </div>
            <div class="toolbar-group">
              <button type="button" class="btn btn-sm" id="btn-ops-bulk-hub" style="background:#1d4ed8;color:#fff;border-color:#1d4ed8">Employee Bulk &amp; AI Fixer</button>
              <select id="ops-month">
                ${months.map((m) => `<option value="${m}" ${m === ym ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>

        ${v2State.opsTab !== 'reconcile' ? `
          <div class="card" style="margin-top:14px">
            <div class="toolbar" style="margin-bottom:10px">
              <div><h2 style="margin:0">Arrears, Loans &amp; Advances EMI Ledger</h2><p class="sub" style="margin:2px 0 0">Track retro-pay arrears or staff loans (<code>Draft → Confirmed → Applied</code>).</p></div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-add-arrear">+ Add Arrear / Loan</button>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Employee</th><th>Type</th><th class="num">Total (₹)</th><th class="num">Monthly EMI</th><th>Target Month</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  ${arrears.length === 0 ? '<tr><td colspan="7" style="text-align:center;padding:22px;color:var(--muted)">No arrears or loan schedules recorded yet.</td></tr>' : arrears.map((a, i) => {
                    const e = emap.get(a.employee_id) || {};
                    return `
                      <tr>
                        <td><strong>${esc(e.name || a.employee_id)}</strong> <span class="emp-sub mono">${esc(e.code || '')}</span></td>
                        <td><span class="badge badge-info">${esc(String(a.type || '').toUpperCase())}</span></td>
                        <td class="num">${fmtINR(a.amount)}</td>
                        <td class="num">${fmtINR(a.emi_amount || a.amount)}</td>
                        <td class="mono">${esc(a.target_month || ym)}</td>
                        <td><span class="badge ${a.status === 'applied' ? 'badge-pass' : 'badge-warn'}">${esc(a.status)}</span></td>
                        <td><button type="button" class="btn btn-danger btn-sm" data-del-arrear="${i}">Remove</button></td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : `
          <div class="card" style="margin-top:14px">
            <h2>Bank Payout UTR Reconciliation Matcher (${monthLabel(ym)})</h2>
            <p class="sub">Paste your bank disbursement confirmation CSV (columns: <code>Code,Account,Amount,UTR</code>) to auto-match against ${monthLabel(ym)} payroll and stamp UTR numbers onto payslips.</p>
            <textarea id="rec-csv-text" rows="5" style="width:100%;font-family:monospace;font-size:12px" placeholder="Code,Account,Amount,UTR\nCNT-001,45238490160,10500,UTR20261130001"></textarea>
            <div style="display:flex;gap:8px;margin-top:10px">
              <button type="button" class="btn btn-sm" id="btn-rec-preview">Preview Match</button>
              <button type="button" class="btn btn-primary btn-sm" id="btn-rec-apply">Stamp Matched UTRs &amp; Mark Paid</button>
            </div>
            ${v2State.reconcilePreview ? `
              <div class="summary-strip" style="margin-top:14px">
                <div><div class="summary-item-label">Matched &amp; Claimed</div><div class="summary-item-val accent">${v2State.reconcilePreview.matched_count}</div></div>
                <div><div class="summary-item-label">Unmatched Bank Rows</div><div class="summary-item-val" style="color:var(--warn-ink)">${v2State.reconcilePreview.unmatched_bank_count}</div></div>
                <div><div class="summary-item-label">Unpaid Payroll Rows</div><div class="summary-item-val">${v2State.reconcilePreview.unmatched_payroll_count}</div></div>
              </div>
            ` : ''}
          </div>
        `}
      </div>
    `;
  }

  // ---------- Security, Activity History & Backups Governance View ----------
  function renderGovernanceView() {
    const h = window.state.health || {};
    const gates = window.state.store.qa_qc_gates || [];
    return `
      <div class="view">
        <div class="card">
          <div class="toolbar">
            <div class="tab-bar">
              <button type="button" class="tab-btn ${v2State.govTab === 'cloud_sync' ? 'active' : ''}" data-gov-tab="cloud_sync">Google Drive Sync</button>
              <button type="button" class="tab-btn ${v2State.govTab === 'backups' ? 'active' : ''}" data-gov-tab="backups">Other Backups (${v2State.backups.length})</button>
              <button type="button" class="tab-btn ${v2State.govTab === 'audit' ? 'active' : ''}" data-gov-tab="audit">Activity History (${v2State.auditLogs.length})</button>
              <button type="button" class="tab-btn ${v2State.govTab === 'users' ? 'active' : ''}" data-gov-tab="users">User Roles &amp; Access</button>
              <button type="button" class="tab-btn ${v2State.govTab === 'isolation' ? 'active' : ''}" data-gov-tab="isolation">Storage Info</button>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-create-backup">+ Create Backup Snapshot Now</button>
          </div>
        </div>

        ${v2State.govTab === 'audit' ? `
          <div class="card" style="margin-top:14px">
            <h2>Activity &amp; Change History</h2>
            <p class="sub">Protected by PostgreSQL <code>BEFORE UPDATE OR DELETE</code> trigger and append-only SSD log (<code>data/audit_log.jsonl</code>).</p>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Timestamp</th><th>Actor</th><th>Role</th><th>Action</th><th>Entity</th><th>Reason / Details</th></tr></thead>
                <tbody>
                  ${v2State.auditLogs.map((a) => `
                    <tr>
                      <td class="mono">${new Date(a.ts).toLocaleString('en-IN')}</td>
                      <td><strong>${esc(a.actor)}</strong></td>
                      <td><span class="badge badge-info">${esc(a.role)}</span></td>
                      <td class="mono">${esc(a.action)}</td>
                      <td class="mono">${esc(a.entity_type)}:${esc(a.entity_id)}</td>
                      <td style="font-size:12px;color:var(--ink-2)">${esc(a.reason || JSON.stringify(a.details || {}))}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : v2State.govTab === 'backups' ? `
          ${window.HRMS_CLOUD_SYNC?.renderOtherBackupsSection?.() || ''}
          <div class="card" style="margin-top:14px">
            <div class="toolbar" style="margin-bottom:8px">
              <div>
                <h2 style="margin:0">Local Snapshots &amp; Full Data Export (.zip)</h2>
                <p class="sub" style="margin:2px 0 0">Stored strictly inside <code>${esc(h.payroll_root || 'PAYROLL_ROOT')}/data/backups/</code>. Restoring automatically creates a pre-restore safety snapshot.</p>
              </div>
              <a class="btn btn-primary btn-sm" href="/api/data-bundle/export" download>Export Full Data Bundle (.zip)</a>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Snapshot File</th><th>Type</th><th class="num">Size</th><th>Modified</th><th>Action</th></tr></thead>
                <tbody>
                  ${v2State.backups.map((b) => `
                    <tr>
                      <td class="mono"><strong>${esc(b.filename)}</strong></td>
                      <td><span class="badge badge-info">${esc(b.type)}</span></td>
                      <td class="num">${(b.size_bytes / 1024).toFixed(1)} KB</td>
                      <td class="mono">${new Date(b.modified_at).toLocaleString('en-IN')}</td>
                      <td>${b.filename.endsWith('.json') ? `<button type="button" class="btn btn-sm" data-restore-snap="${esc(b.filename)}">Restore</button>` : '<span class="muted">SQL Dump</span>'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : v2State.govTab === 'cloud_sync' ? (
          window.HRMS_CLOUD_SYNC?.renderTab() || '<div class="card" style="margin-top:14px">Loading Cloud Sync…</div>'
        ) : v2State.govTab === 'users' ? `
          <div class="card" style="margin-top:14px">
            <h2>User Accounts &amp; Roles</h2>
            <p class="sub">Passwords are stored with salted <code>scrypt</code> hashes in <code>data/users_auth.json</code> (mode 0600).</p>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Username</th><th>Display Name</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  ${v2State.users.map((u) => `
                    <tr>
                      <td class="mono"><strong>${esc(u.username)}</strong></td>
                      <td>${esc(u.display_name)}</td>
                      <td><span class="badge badge-info">${esc(u.role)}</span></td>
                      <td><span class="badge badge-pass">Active</span></td>
                      <td><button type="button" class="btn btn-sm" data-chg-pass="${esc(u.username)}">Change Password</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : `
          <div class="grid-2" style="margin-top:14px">
            <div class="card">
              <h2>Zero Internal Drive Storage Proof</h2>
              <div class="table-wrap">
                <table>
                  <tbody>
                    <tr><td><strong>External Root</strong></td><td class="mono path-break">${esc(h.payroll_root)}</td></tr>
                    <tr><td><strong>Persistence Engine</strong></td><td><span class="badge badge-pass">${esc(h.db_engine || 'postgresql_16')}</span></td></tr>
                    <tr><td><strong>PostgreSQL 16 Data Dir</strong></td><td class="mono path-break">${esc(h.db_data_directory)}</td></tr>
                    <tr><td><strong>Active EPFO Ceiling</strong></td><td class="mono"><strong>${fmtINR(h.epfo_active_ceiling || 25000)}</strong> (S.O. 5109(E))</td></tr>
                    <tr><td><strong>Internal Drive Writes</strong></td><td><span class="badge badge-pass">0 Bytes</span></td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div class="card">
              <h2>QA / QC Gate History (Min 95 / 100)</h2>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Gate</th><th class="num">Score</th><th>Status</th></tr></thead>
                  <tbody>
                    ${gates.map((g) => {
                      const label = g.gate_label || g.gate_name || g.name || g.phase || 'Release Gate';
                      const score = Number(g.score_total ?? g.score ?? 0);
                      const maxScore = Number(g.max_score || 100);
                      const status = g.status || (score >= 95 ? 'PASS' : 'REVIEW');
                      const badgeCls = status === 'PASS' ? 'badge-pass' : 'badge-risk';
                      return `<tr><td>${esc(label)}</td><td class="num"><strong>${score}/${maxScore}</strong></td><td><span class="badge ${badgeCls}">${esc(status)}</span></td></tr>`;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        `}
      </div>
    `;
  }

  async function loadViewData(view) {
    const ym = window.state.selectedMonth;
    window.UI_LOADER?.start();
    try {
      if (view === 'compliance') {
        if (ym) {
          const r = await apiFetch(`/api/exports/summary/${ym}`);
          if (r.data.ok) v2State.exportSummary = r.data;
        } else {
          v2State.exportSummary = null;
        }
      } else if (view === 'operations') {
        const [d, ai] = await Promise.all([
          apiFetch('/api/biometric/devices'),
          apiFetch('/api/ai/local/status')
        ]);
        if (d.data.ok) {
          v2State.bioDevices = d.data.devices || [];
          v2State.bioPending = d.data.pending_devices || [];
          v2State.bioUnmappedPins = d.data.unmapped_pins || [];
          v2State.bioNetwork = d.data.network || null;
          v2State.liveBoard = d.data.live_board || null;
          v2State.bioRecentPunches = d.data.recent_punches || [];
        }
        if (ai.data.ok) v2State.aiStatus = ai.data;
      } else if (view === 'qa') {
        const [a, b, u] = await Promise.all([
          apiFetch('/api/audit?limit=120'),
          v2State.user?.role === 'super_admin' ? apiFetch('/api/backups') : Promise.resolve({ data: { ok: false } }),
          v2State.user?.role === 'super_admin' ? apiFetch('/api/users') : Promise.resolve({ data: { ok: false } }),
          v2State.user?.role === 'super_admin' ? window.HRMS_CLOUD_SYNC?.loadStatus(true) : Promise.resolve()
        ]);
        if (a.data.ok) v2State.auditLogs = a.data.logs || [];
        if (b.data.ok) v2State.backups = b.data.backups || [];
        if (u.data.ok) v2State.users = u.data.users || [];
      } else if (view === 'reports') {
        await loadReportsCatalogAndPreview();
      }
    } catch (loadErr) {
      console.warn('[SimpleHR] View data load warning:', loadErr.message);
    } finally {
      window.UI_LOADER?.done();
    }
  }

  function bindExtraEvents() {
    bindCompanyEvents();
    bindReportsEvents();
    window.HRMS_CLOUD_SYNC?.bindEvents();
    document.querySelectorAll('[data-comp-tab]').forEach((b) => {
      b.onclick = () => { v2State.compTab = b.dataset.compTab; window.render(); };
    });
    document.querySelectorAll('[data-ops-tab]').forEach((b) => {
      b.onclick = async () => {
        v2State.opsTab = b.dataset.opsTab;
        
        window.render();
      };
    });
    document.querySelectorAll('[data-gov-tab]').forEach((b) => {
      b.onclick = async () => {
        v2State.govTab = b.dataset.govTab;
        if ((v2State.govTab === 'cloud_sync' || v2State.govTab === 'backups') && v2State.user?.role === 'super_admin') {
          await window.HRMS_CLOUD_SYNC?.loadStatus(true);
        }
        window.render();
      };
    });
    const compM = document.getElementById('comp-month');
    if (compM) compM.onchange = async (e) => { await window.setGlobalActiveMonth?.(e.target.value); };
    const opsM = document.getElementById('ops-month');
    if (opsM) opsM.onchange = async (e) => { await window.setGlobalActiveMonth?.(e.target.value); };

    const opsBulkBtn = document.getElementById('btn-ops-bulk-hub');
    if (opsBulkBtn) opsBulkBtn.onclick = () => openEmployeeBulkHub();

    // TDS compute
    const tdsBtn = document.getElementById('btn-calc-tds');
    if (tdsBtn) {
      tdsBtn.onclick = async () => {
        const empId = document.getElementById('tds-emp-sel').value;
        const regime = document.getElementById('tds-regime-sel').value;
        v2State.tdsEmpId = empId;
        const r = await apiFetch(`/api/tds/compute/${encodeURIComponent(empId)}?regime=${regime}`);
        if (r.data.ok) { v2State.tdsPreview = r.data.summary; window.render(); }
      };
    }

    // FnF employee selector (pending left-only), create/edit, status toggle & delete
    const fnfSel = document.getElementById('fnf-emp-sel');
    if (fnfSel && fnfSel.tagName === 'SELECT') {
      fnfSel.onchange = (ev) => {
        v2State.fnfEmpId = ev.target.value;
        const chosen = (window.state.store?.employees || []).find((e) => e.id === v2State.fnfEmpId);
        const dolEl = document.getElementById('fnf-dol');
        if (dolEl && chosen?.dol) dolEl.value = chosen.dol;
      };
    }
    const cancelEditFn = () => {
      v2State.fnfEditingId = null;
      window.render();
    };
    const cancelBtn1 = document.getElementById('btn-fnf-cancel-edit');
    const cancelBtn2 = document.getElementById('btn-fnf-cancel-edit-2');
    if (cancelBtn1) cancelBtn1.onclick = cancelEditFn;
    if (cancelBtn2) cancelBtn2.onclick = cancelEditFn;

    const fnfBtn = document.getElementById('btn-calc-fnf');
    if (fnfBtn) {
      fnfBtn.onclick = async () => {
        const empId = document.getElementById('fnf-emp-sel')?.value;
        if (!empId) { showToast('Select a pending Left employee first'); return; }
        const wasEditing = Boolean(v2State.fnfEditingId);
        const r = await apiFetch('/api/fnf/calculate', {
          method: 'POST',
          body: {
            employee_id: empId,
            dol: document.getElementById('fnf-dol')?.value || '',
            worked_days: Number(document.getElementById('fnf-worked')?.value || 0),
            recoveries: Number(document.getElementById('fnf-rec')?.value || 0),
            status: document.getElementById('fnf-status')?.value || 'approved',
            remarks: document.getElementById('fnf-remarks')?.value || '',
            save: true
          }
        });
        if (r.data.ok) {
          if (Array.isArray(r.data.fnf_settlements)) {
            window.state.store.fnf_settlements = r.data.fnf_settlements;
          }
          v2State.fnfPreview = r.data.fnf;
          v2State.fnfEditingId = null;
          v2State.fnfEmpId = null;
          showToast(wasEditing ? 'Final settlement updated' : 'Final settlement completed & moved to register');
          window.render();
        } else {
          showToast(r.data.error || 'Could not save Final Settlement');
        }
      };
    }

    document.querySelectorAll('[data-fnf-edit]').forEach((btn) => {
      btn.onclick = () => {
        v2State.fnfEditingId = btn.dataset.fnfEdit;
        window.render();
        document.getElementById('fnf-mgmt-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });

    document.querySelectorAll('[data-fnf-status]').forEach((btn) => {
      btn.onclick = async () => {
        const empId = btn.dataset.fnfStatus;
        const nextStatus = btn.dataset.nextStatus || 'paid';
        const r = await apiFetch('/api/fnf/status', {
          method: 'POST',
          body: { employee_id: empId, status: nextStatus }
        });
        if (r.data.ok) {
          if (Array.isArray(r.data.fnf_settlements)) {
            window.state.store.fnf_settlements = r.data.fnf_settlements;
          }
          if (v2State.fnfPreview?.employee_id === empId) v2State.fnfPreview = r.data.fnf;
          showToast(nextStatus === 'paid' ? 'Final settlement marked as Paid' : 'Final settlement marked as Approved');
          window.render();
        } else {
          showToast(r.data.error || 'Could not update status');
        }
      };
    });

    document.querySelectorAll('[data-fnf-del]').forEach((btn) => {
      btn.onclick = async () => {
        const empId = btn.dataset.fnfDel;
        const empName = btn.dataset.fnfName || empId;
        if (!(await window.uiConfirm(`Delete Final Settlement for ${empName}? They will move back to the Pending Left list.`, { title: 'Delete Final Settlement', confirmText: 'Delete', danger: true }))) return;
        const r = await apiFetch('/api/fnf/delete', {
          method: 'POST',
          body: { employee_id: empId }
        });
        if (r.data.ok) {
          if (Array.isArray(r.data.fnf_settlements)) {
            window.state.store.fnf_settlements = r.data.fnf_settlements;
          }
          if (v2State.fnfEditingId === empId) v2State.fnfEditingId = null;
          if (v2State.fnfPreview?.employee_id === empId) v2State.fnfPreview = null;
          showToast('Final settlement deleted — employee returned to Pending list');
          window.render();
        } else {
          showToast(r.data.error || 'Could not delete settlement');
        }
      };
    });

    // Biometric Excel Auto-Arrange (file or raw text)
    const bioSample = document.getElementById('btn-bio-sample');
    if (bioSample) {
      bioSample.onclick = () => {
        const firstCode = (window.state.store.employees[0]?.code) || 'CNT-001';
        const ym = window.state.selectedMonth;
        document.getElementById('bio-raw-text').value = [
          `${firstCode}\t${ym}-02 09:50:12\tZK-01\t0`,
          `${firstCode}\t${ym}-02 09:51:45\tZK-01\t0`,
          `${firstCode}\t${ym}-02 18:40:00\tZK-01\t1`,
          `${firstCode}\t${ym}-03 10:25:00\tZK-01\t0`
        ].join('\n');
      };
    }
    const runBioExcel = async (apply) => {
      const fileInp = document.getElementById('bio-excel-file');
      const file = fileInp?.files?.[0];
      const raw = document.getElementById('bio-raw-text')?.value || '';
      if (!file && !raw.trim()) return showToast('Upload a biometric Excel/CSV/DAT file or paste raw punch text');
      const payload = { month: window.state.selectedMonth, apply, debounce_minutes: 3 };
      if (file) {
        payload.file_base64 = await fileToBase64(file);
        payload.filename = file.name;
      } else {
        payload.raw_text = raw;
        payload.filename = 'attlog.dat';
      }
      const r = await apiFetch('/api/biometric/import-excel', { method: 'POST', body: payload });
      if (r.data.ok) {
        v2State.bioExcelPreview = r.data;
        showToast(apply ? `Applied arranged attendance to ${r.data.applied_employees || 0} staff` : `Detected ${r.data.detected_layout} (${r.data.stats.matched_employees} matched staff)`);
        if (apply) await window.HRMS_LOAD_STORE();
        window.render();
      } else showToast(r.data.error || 'Biometric import failed');
    };
    const bioExPrev = document.getElementById('btn-bio-excel-preview');
    if (bioExPrev) bioExPrev.onclick = () => runBioExcel(false);
    const bioExApp = document.getElementById('btn-bio-excel-apply');
    if (bioExApp) bioExApp.onclick = () => runBioExcel(true);

    // Live Biometric Device Registration, Revocation & Simulator
    const dismissTok = document.getElementById('btn-dismiss-dev-token');
    if (dismissTok) dismissTok.onclick = () => { v2State.newDeviceToken = null; window.render(); };

    const scanBtn = document.getElementById('btn-scan-lan');
    if (scanBtn) {
      scanBtn.onclick = async () => {
        const subnet = (document.getElementById('lan-scan-subnet')?.value || '').trim();
        v2State.bioScanning = true;
        window.render();
        try {
          const r = await apiFetch('/api/biometric/scan-lan', { method: 'POST', body: { subnet } });
          if (!r.data.ok) showToast(r.data.error || 'LAN scan failed');
          else {
            v2State.bioScanResults = r.data;
            showToast(`LAN scan done: ${(r.data.devices || []).length} device(s) found`);
          }
        } catch (err) {
          showToast(err.message);
        } finally {
          v2State.bioScanning = false;
          window.render();
        }
      };
    }

    document.querySelectorAll('[data-prefill-lan]').forEach((btn) => {
      btn.onclick = () => {
        const item = (v2State.bioScanResults?.devices || [])[Number(btn.dataset.prefillLan)];
        if (!item) return;
        v2State.bioPrefill = {
          name: `Secureye ${item.ip.split('.').pop()}`,
          ip: item.ip,
          port: item.best_port || 8080,
          protocol: item.suggested_protocol || 'ebkn_fkweb',
          model: item.detected_family || 'Secureye / EBKN M61'
        };
        showToast(`Prefilled ${item.ip} — enter Serial Number & click Save Device Permanently`);
        window.render();
      };
    });

    document.querySelectorAll('[data-approve-pending]').forEach((btn) => {
      btn.onclick = async () => {
        const sn = btn.dataset.approvePending;
        const name = await window.uiPrompt(`Enter permanent name for device ${sn}:`, {
          title: 'Approve Biometric Device',
          defaultValue: `Secureye ${sn}`,
          confirmText: 'Approve Device',
          minLength: 2
        });
        if (!name) return;
        const r = await apiFetch(`/api/biometric/pending/${encodeURIComponent(sn)}/approve`, { method: 'POST', body: { name } });
        if (!r.data.ok) return showToast(r.data.error || 'Approve failed');
        v2State.newDeviceToken = { device_id: r.data.device.id, plain_token: r.data.plain_token };
        showToast(`Approved & permanently saved ${sn}`);
        await loadViewData('operations');
        window.render();
      };
    });

    document.querySelectorAll('[data-dismiss-pending]').forEach((btn) => {
      btn.onclick = async () => {
        const sn = btn.dataset.dismissPending;
        const r = await apiFetch(`/api/biometric/pending/${encodeURIComponent(sn)}`, { method: 'DELETE' });
        if (!r.data.ok) return showToast(r.data.error || 'Dismiss failed');
        showToast(`Dismissed ${sn}`);
        await loadViewData('operations');
        window.render();
      };
    });

    const pinMapBtn = document.getElementById('btn-open-pin-mapper');
    if (pinMapBtn) pinMapBtn.onclick = () => openPinMapperDrawer();

    const devForm = document.getElementById('bio-dev-form');
    if (devForm) {
      devForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const r = await apiFetch('/api/biometric/devices', {
          method: 'POST',
          body: {
            name: fd.get('name'),
            branch: fd.get('branch'),
            serial_number: fd.get('serial_number'),
            ip: fd.get('ip'),
            port: Number(fd.get('port') || 8080),
            protocol: fd.get('protocol'),
            model: fd.get('model')
          }
        });
        if (!r.data.ok) return showToast(r.data.error || 'Device registration failed');
        v2State.bioPrefill = null;
        v2State.newDeviceToken = { device_id: r.data.device.id, plain_token: r.data.plain_token };
        showToast(`Biometric device ${r.data.device.name} saved permanently`);
        await loadViewData('operations');
        window.render();
      };
    }

    document.querySelectorAll('[data-edit-biodev]').forEach((btn) => {
      btn.onclick = () => {
        const dev = (v2State.bioDevices || []).find((d) => d.id === btn.dataset.editBiodev);
        if (!dev) return;
        const branches = Array.from(new Set((window.state.store.employees || []).map((e) => e.branch).filter(Boolean))).sort();
        const isSuper = v2State.user?.role === 'super_admin';
        window.openDrawer(`Edit Biometric Device — ${dev.name}`, `
          <form id="bio-edit-dev-form" class="form-grid">
            <div class="field"><label>Device Name</label><input name="name" value="${esc(dev.name)}" required /></div>
            <div class="field"><label>Branch</label><select name="branch">${branches.map((b) => `<option value="${esc(b)}" ${b === dev.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
            <div class="field"><label>Serial Number (DeviceSN)</label><input name="serial_number" value="${esc(dev.serial_number || '')}" required /></div>
            <div class="field"><label>Model</label><input name="model" value="${esc(dev.model || '')}" /></div>
            <div class="field"><label>LAN IP Address</label><input name="ip" value="${esc(dev.ip || '')}" placeholder="192.168.1.201" /></div>
            <div class="field"><label>Port</label><input type="number" name="port" value="${esc(dev.port || 8080)}" /></div>
            <div class="field" style="grid-column:1 / -1">
              <label>Protocol</label>
              <select name="protocol">
                <option value="ebkn_fkweb" ${dev.protocol === 'ebkn_fkweb' ? 'selected' : ''}>Secureye / EBKN M61 — FkWeb HTTP JSON</option>
                <option value="ebkn_ws" ${dev.protocol === 'ebkn_ws' ? 'selected' : ''}>Secureye / EBKN M61 — WebSocket F500</option>
                <option value="ebkn_logclient" ${dev.protocol === 'ebkn_logclient' ? 'selected' : ''}>Secureye / EBKN M61 — LogClient TCP XML</option>
                <option value="zkteco_adms" ${dev.protocol === 'zkteco_adms' ? 'selected' : ''}>ZKTeco ADMS Push</option>
                <option value="essl_adms" ${dev.protocol === 'essl_adms' ? 'selected' : ''}>eSSL ADMS</option>
                <option value="generic_hmac" ${dev.protocol === 'generic_hmac' ? 'selected' : ''}>HMAC-SHA256 JSON</option>
              </select>
            </div>
            <div class="field"><label>Status</label><select name="active"><option value="true" ${dev.active ? 'selected' : ''}>Active</option><option value="false" ${!dev.active ? 'selected' : ''}>Paused</option></select></div>
            ${isSuper ? `<div class="field"><label>Remote Door Unlock (LockControl)</label><select name="allow_door_unlock"><option value="false" ${!dev.allow_door_unlock ? 'selected' : ''}>Disabled (Safe Default)</option><option value="true" ${dev.allow_door_unlock ? 'selected' : ''}>Enabled (Super Admin)</option></select></div>` : ''}
            <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
              <button type="button" class="btn btn-sm" id="btn-edit-biodev-cancel">Cancel</button>
              <button type="submit" class="btn btn-primary btn-sm">Update Device</button>
            </div>
          </form>
        `, true);
        document.getElementById('btn-edit-biodev-cancel').onclick = () => window.closeDrawer();
        document.getElementById('bio-edit-dev-form').onsubmit = async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          const payload = {
            name: fd.get('name'),
            branch: fd.get('branch'),
            serial_number: fd.get('serial_number'),
            model: fd.get('model'),
            ip: fd.get('ip'),
            port: Number(fd.get('port') || 8080),
            protocol: fd.get('protocol'),
            active: fd.get('active') === 'true'
          };
          if (isSuper) payload.allow_door_unlock = fd.get('allow_door_unlock') === 'true';
          const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(dev.id)}`, { method: 'PUT', body: payload });
          if (!r.data.ok) return showToast(r.data.error || 'Update failed');
          window.closeDrawer();
          showToast(`Updated ${r.data.device.name}`);
          await loadViewData('operations');
          window.render();
        };
      };
    });

    document.querySelectorAll('[data-pull-biodev]').forEach((btn) => {
      btn.onclick = async () => {
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Downloading...';
        try {
          const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(btn.dataset.pullBiodev)}/pull`, { method: 'POST', body: {} });
          if (!r.data.ok) {
            showToast(r.data.error || 'Download failed');
          } else {
            v2State.bioPullStatus = {
              title: r.data.imported > 0 ? `Downloaded ${r.data.imported} Punch(es)` : 'Device Sync Update',
              message: r.data.message || 'Completed',
              imported: r.data.imported || 0
            };
            if (r.data.live_board) v2State.liveBoard = r.data.live_board;
            if (Array.isArray(r.data.recent_punches)) v2State.bioRecentPunches = r.data.recent_punches;
            if (Array.isArray(r.data.unmapped_pins)) v2State.bioUnmappedPins = r.data.unmapped_pins;
            showToast(r.data.message || 'Device download completed');
          }
          await loadViewData('operations');
          window.render();
        } finally {
          btn.disabled = false;
          btn.textContent = origText;
        }
      };
    });

    const bioRefBtn = document.getElementById('btn-bio-refresh-now');
    if (bioRefBtn) {
      bioRefBtn.onclick = async () => {
        await loadViewData('operations');
        window.render();
        showToast('Live biometric feed refreshed');
      };
    }

    const bioMapBtn = document.getElementById('btn-map-unmapped-pins');
    if (bioMapBtn) {
      bioMapBtn.onclick = () => {
        document.getElementById('btn-open-pin-mapper')?.click();
      };
    }

    const bioAutoChk = document.getElementById('bio-auto-refresh-chk');
    if (bioAutoChk) {
      bioAutoChk.onchange = (e) => {
        v2State.bioAutoRefresh = Boolean(e.target.checked);
      };
    }

    if (!window.__simpleHrBioPollTimer) {
      window.__simpleHrBioPollTimer = setInterval(async () => {
        if (document.visibilityState !== 'visible') return;
        if (window.state?.view !== 'operations' || v2State.opsTab !== 'biometric_live') return;
        if (!v2State.bioAutoRefresh) return;
        try {
          const d = await apiFetch('/api/biometric/devices');
          if (d.data?.ok) {
            const prevCount = (v2State.bioRecentPunches || []).length;
            const prevTop = v2State.bioRecentPunches?.[0]?.timestamp || '';
            v2State.bioDevices = d.data.devices || [];
            v2State.bioPending = d.data.pending_devices || [];
            v2State.bioUnmappedPins = d.data.unmapped_pins || [];
            v2State.bioNetwork = d.data.network || null;
            v2State.liveBoard = d.data.live_board || null;
            v2State.bioRecentPunches = d.data.recent_punches || [];
            const newTop = v2State.bioRecentPunches?.[0]?.timestamp || '';
            if (v2State.bioRecentPunches.length !== prevCount || newTop !== prevTop) {
              window.render();
            }
          }
        } catch (err) {
          console.warn('[SimpleHR] Bio live poll warning:', err.message);
        }
      }, 5000);
    }

    document.querySelectorAll('[data-ping-biodev]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(btn.dataset.pingBiodev)}/ping`, { method: 'POST', body: {} });
        if (!r.data.ok) showToast(r.data.error || 'Ping failed');
        else showToast(r.data.reachable ? `Device ONLINE (${r.data.latency_ms} ms)` : 'Device OFFLINE / Unreachable');
        await loadViewData('operations');
        window.render();
      };
    });

    document.querySelectorAll('[data-toggle-biodev]').forEach((btn) => {
      btn.onclick = async () => {
        const nextActive = btn.dataset.active !== '1';
        const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(btn.dataset.toggleBiodev)}`, { method: 'PUT', body: { active: nextActive } });
        if (!r.data.ok) return showToast(r.data.error);
        showToast(nextActive ? 'Device resumed' : 'Device paused');
        await loadViewData('operations');
        window.render();
      };
    });

    document.querySelectorAll('[data-rotate-biodev]').forEach((btn) => {
      btn.onclick = async () => {
        if (!(await window.uiConfirm('Rotate secret key for this device? Old key will stop working immediately.', { title: 'Rotate Device Key', confirmText: 'Rotate Key', danger: true }))) return;
        const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(btn.dataset.rotateBiodev)}/rotate-token`, { method: 'POST', body: {} });
        if (!r.data.ok) return showToast(r.data.error);
        v2State.newDeviceToken = { device_id: r.data.device.id, plain_token: r.data.plain_token };
        showToast('Device secret key rotated');
        await loadViewData('operations');
        window.render();
      };
    });

    document.querySelectorAll('[data-del-biodev]').forEach((btn) => {
      btn.onclick = async () => {
        if (!(await window.uiConfirm(`Revoke biometric device ${btn.dataset.delBiodev}?`, { title: 'Revoke Biometric Device', confirmText: 'Revoke', danger: true }))) return;
        const r = await apiFetch(`/api/biometric/devices/${encodeURIComponent(btn.dataset.delBiodev)}`, { method: 'DELETE' });
        if (!r.data.ok) return showToast(r.data.error);
        showToast('Device revoked');
        await loadViewData('operations');
        window.render();
      };
    });

    const simForm = document.getElementById('bio-sim-form');
    if (simForm) {
      simForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const r = await apiFetch('/api/biometric/simulate-punch', {
          method: 'POST',
          body: {
            device_id: fd.get('device_id'),
            pin: fd.get('pin'),
            in_out_mode: Number(fd.get('in_out_mode') || 0),
            timestamp: fd.get('timestamp')
          }
        });
        if (!r.data.ok) return showToast(r.data.error || 'Punch simulation failed');
        v2State.liveBoard = r.data.live_board || v2State.liveBoard;
        showToast(r.data.debounced ? 'Punch debounced (within 3 min window)' : `Live punch recorded (${r.data.punch?.punctuality || 'ok'})`);
        await loadViewData('operations');
        window.render();
      };
    }

    // Arrears add/delete
    const addArr = document.getElementById('btn-add-arrear');
    if (addArr) {
      addArr.onclick = () => {
        const emps = window.state.store.employees || [];
        window.openDrawer('Add Arrear / Staff Loan Schedule', `
          <form id="arrear-form" class="form-grid">
            <div class="field" style="grid-column:1 / -1">
              <label>Employee</label>
              <select name="employee_id">${emps.map((e) => `<option value="${e.id}">${esc(e.name)} (${esc(e.code)})</option>`).join('')}</select>
            </div>
            <div class="field"><label>Entry Type</label><select name="type"><option value="arrear">Retro-Pay Arrear (+)</option><option value="loan">Staff Loan / Advance (-)</option><option value="bonus">Bonus / Incentive (+)</option></select></div>
            <div class="field"><label>Target Month</label><input name="target_month" value="${window.state.selectedMonth}" /></div>
            <div class="field"><label>Total Amount (₹)</label><input type="number" name="amount" value="2000" required /></div>
            <div class="field"><label>Monthly EMI (₹)</label><input type="number" name="emi_amount" value="1000" /></div>
            <div style="grid-column:1 / -1;display:flex;justify-content:flex-end"><button type="submit" class="btn btn-primary">Save Entry</button></div>
          </form>
        `);
        document.getElementById('arrear-form').onsubmit = (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.target);
          window.state.store.arrears_loans = window.state.store.arrears_loans || [];
          window.state.store.arrears_loans.unshift({
            id: `arr-${Date.now()}`,
            employee_id: fd.get('employee_id'),
            type: fd.get('type'),
            target_month: fd.get('target_month'),
            amount: Number(fd.get('amount')) || 0,
            emi_amount: Number(fd.get('emi_amount')) || 0,
            status: 'confirmed'
          });
          window.closeDrawer();
          window.render();
          window.scheduleAutosave('Arrear/Loan schedule saved');
        };
      };
    }
    document.querySelectorAll('[data-del-arrear]').forEach((b) => {
      b.onclick = () => {
        window.state.store.arrears_loans.splice(Number(b.dataset.delArrear), 1);
        window.render();
        window.scheduleAutosave('Arrear/Loan entry removed');
      };
    });

    // Bank Payout Matching
    const runRec = async (apply) => {
      const csv = document.getElementById('rec-csv-text')?.value || '';
      const r = await apiFetch(`/api/reconcile/bank/${window.state.selectedMonth}`, {
        method: 'POST',
        body: { csv_text: csv, apply }
      });
      if (r.data.ok) {
        v2State.reconcilePreview = r.data;
        showToast(apply ? `Stamped ${r.data.matched_count} UTRs & marked Paid` : `Matched ${r.data.matched_count} rows`);
        if (apply) await window.HRMS_LOAD_STORE();
        window.render();
      } else showToast(r.data.error);
    };
    const recPrev = document.getElementById('btn-rec-preview');
    if (recPrev) recPrev.onclick = () => runRec(false);
    const recApp = document.getElementById('btn-rec-apply');
    if (recApp) recApp.onclick = () => runRec(true);

    // Backups & Password change
    const mkBak = document.getElementById('btn-create-backup');
    if (mkBak) {
      mkBak.onclick = async () => {
        const r = await apiFetch('/api/backups/create', { method: 'POST', body: { label: 'manual' } });
        if (r.data.ok) {
          showToast(`Snapshot created: ${r.data.json_file}`);
          await loadViewData('qa');
          window.render();
        } else showToast(r.data.error);
      };
    }
    document.querySelectorAll('[data-restore-snap]').forEach((b) => {
      b.onclick = async () => {
        if (!(await window.uiConfirm(`Restore snapshot ${b.dataset.restoreSnap}? A safety snapshot will be taken first.`, { title: 'Restore Backup Snapshot', confirmText: 'Restore Snapshot', danger: true }))) return;
        const r = await apiFetch('/api/backups/restore', { method: 'POST', body: { filename: b.dataset.restoreSnap } });
        if (r.data.ok) {
          showToast(`Restored ${b.dataset.restoreSnap}`);
          await window.HRMS_LOAD_STORE();
          window.render();
        } else showToast(r.data.error);
      };
    });
    document.querySelectorAll('[data-chg-pass]').forEach((b) => {
      b.onclick = async () => {
        const np = await window.uiPrompt(`Enter new password (min 6 chars) for ${b.dataset.chgPass}:`, {
          title: 'Change User Password',
          inputType: 'password',
          placeholder: 'Minimum 6 characters',
          confirmText: 'Update Password',
          minLength: 6
        });
        if (!np || np.length < 6) return;
        const r = await apiFetch('/api/users/password', { method: 'POST', body: { username: b.dataset.chgPass, password: np } });
        if (r.data.ok) showToast(`Password updated for ${b.dataset.chgPass}`);
        else showToast(r.data.error);
      };
    });
  }

  // ---------- Upgraded Employee Biometric PIN Mapper (Simple, Robust, Clean, Sortable & Filterable) ----------
  function openPinMapperDrawer() {
    const allEmps = window.state.store?.employees || [];
    const origPins = new Map(allEmps.map((e) => [e.id, String(e.biometric_pin || '').trim()]));
    const draftPins = new Map(origPins);
    const branches = window.getActiveBranches ? window.getActiveBranches() : Array.from(new Set(allEmps.map((e) => e.branch).filter(Boolean))).sort();
    const depts = window.getActiveDepartments ? window.getActiveDepartments() : Array.from(new Set(allEmps.map((e) => e.department).filter(Boolean))).sort();
    const pm = {
      search: '',
      branch: 'ALL',
      dept: 'ALL',
      mapFilter: 'all', // all | unmapped | mapped | modified | conflicts
      empStatus: 'active', // active | all | left
      sortBy: 'code', // code | name | branch | department | pin | status
      sortDir: 'asc',
      showPaste: false,
      lastFocusedEmpId: null
    };
    const natCmp = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
    const normBranchKey = (b) => String(b || '').trim().toLowerCase();

    function analyzeDraft() {
      const pinOwners = new Map();
      const invalidMap = new Map();
      const modifiedSet = new Set();
      for (const e of allEmps) {
        const val = String(draftPins.get(e.id) || '').trim();
        const orig = origPins.get(e.id) || '';
        if (val !== orig) modifiedSet.add(e.id);
        if (val && !/^[A-Za-z0-9_-]{1,24}$/.test(val)) {
          invalidMap.set(e.id, 'Use 1–24 letters, digits, - or _ (no spaces)');
          continue;
        }
        if (val) {
          const k = `${normBranchKey(e.branch)}|${val.toUpperCase()}`;
          if (!pinOwners.has(k)) pinOwners.set(k, []);
          pinOwners.get(k).push(e);
        }
      }
      const conflictMap = new Map();
      for (const list of pinOwners.values()) {
        if (list.length > 1) {
          for (const e of list) {
            const others = list.filter((o) => o.id !== e.id).map((o) => `${o.code} (${o.name})`).join(', ');
            conflictMap.set(e.id, `Duplicate PIN in ${e.branch || 'branch'} with ${others}`);
          }
        }
      }
      const scoped = allEmps.filter((e) => pm.empStatus === 'all' || e.status === pm.empStatus);
      let mapped = 0;
      let unmapped = 0;
      for (const e of scoped) {
        if (String(draftPins.get(e.id) || '').trim()) mapped += 1;
        else unmapped += 1;
      }
      return { modifiedSet, invalidMap, conflictMap, mapped, unmapped, scopedTotal: scoped.length };
    }

    function getVisibleRows(analysis) {
      const q = pm.search.trim().toLowerCase();
      const filtered = allEmps.filter((e) => {
        if (pm.empStatus !== 'all' && e.status !== pm.empStatus) return false;
        if (pm.branch !== 'ALL' && e.branch !== pm.branch) return false;
        if (pm.dept !== 'ALL' && e.department !== pm.dept) return false;
        const pin = String(draftPins.get(e.id) || '').trim();
        if (pm.mapFilter === 'unmapped' && pin) return false;
        if (pm.mapFilter === 'mapped' && !pin) return false;
        if (pm.mapFilter === 'modified' && !analysis.modifiedSet.has(e.id)) return false;
        if (pm.mapFilter === 'conflicts' && !analysis.conflictMap.has(e.id) && !analysis.invalidMap.has(e.id)) return false;
        if (q) {
          const hay = `${e.code || ''} ${e.name || ''} ${e.branch || ''} ${e.department || ''} ${pin}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const dir = pm.sortDir === 'desc' ? -1 : 1;
      filtered.sort((a, b) => {
        const pa = String(draftPins.get(a.id) || '').trim();
        const pb = String(draftPins.get(b.id) || '').trim();
        let cmp = 0;
        if (pm.sortBy === 'code') cmp = natCmp(a.code, b.code);
        else if (pm.sortBy === 'name') cmp = natCmp(a.name, b.name);
        else if (pm.sortBy === 'branch') cmp = natCmp(a.branch, b.branch) || natCmp(a.code, b.code);
        else if (pm.sortBy === 'department') cmp = natCmp(a.department, b.department) || natCmp(a.name, b.name);
        else if (pm.sortBy === 'pin') {
          if (!pa && !pb) cmp = natCmp(a.code, b.code);
          else if (!pa) return 1;
          else if (!pb) return -1;
          else cmp = natCmp(pa, pb);
        } else if (pm.sortBy === 'status') {
          const sa = (analysis.conflictMap.has(a.id) || analysis.invalidMap.has(a.id)) ? 0 : (!pa ? 1 : (analysis.modifiedSet.has(a.id) ? 2 : 3));
          const sb = (analysis.conflictMap.has(b.id) || analysis.invalidMap.has(b.id)) ? 0 : (!pb ? 1 : (analysis.modifiedSet.has(b.id) ? 2 : 3));
          cmp = sa - sb || natCmp(a.code, b.code);
        }
        return cmp * dir;
      });
      return filtered;
    }

    window.openDrawer('Employee Biometric PIN Mapper', `
      <div id="pinmap-shell" style="display:grid;gap:12px">
        <div style="padding:8px 11px;background:var(--surface-2);border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:8px;font-size:12px;color:var(--ink-2)"><strong>Strict Branch Sync Active:</strong> Each branch biometric terminal only matches employees in that same branch. PINs are unique per branch (e.g., Branch A PIN 1 and Branch B PIN 1 do not conflict).</div>
        <div id="pinmap-kpis" class="pinmap-kpi-strip"></div>
        <div id="pinmap-unmapped-live"></div>
        <div class="pinmap-filters">
          <input type="text" id="pm-search" placeholder="Search name, code, PIN, dept…" autocomplete="off" />
          <select id="pm-branch"><option value="ALL">All Branches</option>${branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select>
          <select id="pm-dept"><option value="ALL">All Departments</option>${depts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select>
          <select id="pm-map-filter">
            <option value="all">All PIN Status</option>
            <option value="unmapped">Unmapped Only</option>
            <option value="mapped">Mapped Only</option>
            <option value="modified">Unsaved Changes</option>
            <option value="conflicts">Conflicts / Errors</option>
          </select>
          <select id="pm-emp-status">
            <option value="active" selected>Active Staff</option>
            <option value="all">All Staff</option>
            <option value="left">Left Staff</option>
          </select>
        </div>
        <div class="pinmap-actions">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn btn-sm" id="pm-autofill" title="Assign clean unique numeric PINs to visible unmapped staff">Auto-Fill Unmapped</button>
            <button type="button" class="btn btn-sm" id="pm-toggle-paste">Paste CSV / Excel</button>
            <button type="button" class="btn btn-sm" id="pm-export-csv">Export CSV</button>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <span id="pm-showing" style="font-size:12px;color:var(--muted)"></span>
            <button type="button" class="btn btn-sm" id="pm-reset" disabled>Reset</button>
          </div>
        </div>
        <div id="pm-paste-box" style="display:none;padding:10px 12px;background:var(--surface-2);border:1px solid var(--border);border-radius:8px">
          <div style="font-size:12px;color:var(--ink-2);margin-bottom:6px">Paste two columns from Excel or CSV (<code>EmpCode,PIN</code> or <code>EmpCode[TAB]PIN</code>, one per line):</div>
          <textarea id="pm-paste-text" rows="3" style="width:100%;font-family:monospace;font-size:12px" placeholder="CNT-001,101&#10;CNT-002,102"></textarea>
          <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:6px">
            <button type="button" class="btn btn-sm" id="pm-paste-close">Close</button>
            <button type="button" class="btn btn-primary btn-sm" id="pm-paste-apply">Apply to Draft</button>
          </div>
        </div>
        <div id="pm-error-banner"></div>
        <div class="table-wrap" style="max-height:430px;overflow-y:auto">
          <table>
            <thead id="pm-thead"></thead>
            <tbody id="pm-tbody"></tbody>
          </table>
        </div>
        <div class="pinmap-footer">
          <span style="font-size:11.5px;color:var(--muted)">Tip: Press <strong>Enter</strong> or <strong>↓</strong> to jump to the next employee PIN. Duplicate PINs are blocked automatically.</span>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-sm" id="btn-pinmap-cancel">Close</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-pinmap-save" disabled>Save Changes</button>
          </div>
        </div>
      </div>
    `, true);

    function sortInd(col) {
      if (pm.sortBy !== col) return '<span class="sort-ind">↕</span>';
      return `<span class="sort-ind">${pm.sortDir === 'asc' ? '↑' : '↓'}</span>`;
    }

    function renderLiveUnmappedBar() {
      const box = document.getElementById('pinmap-unmapped-live');
      if (!box) return;
      const mappedByBranchPin = new Set();
      for (const e of allEmps) {
        const val = String(draftPins.get(e.id) || '').trim().toUpperCase();
        if (val) mappedByBranchPin.add(`${normBranchKey(e.branch)}|${val}`);
      }
      const live = (v2State.bioUnmappedPins || []).filter((u) => {
        const pinKey = String(u.pin || '').trim().toUpperCase();
        if (!pinKey) return false;
        const brKey = normBranchKey(u.branch);
        if (brKey) return !mappedByBranchPin.has(`${brKey}|${pinKey}`);
        for (const val of draftPins.values()) { if (String(val || '').trim().toUpperCase() === pinKey) return false; }
        return true;
      });
      if (live.length === 0) { box.innerHTML = ''; return; }
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;background:var(--warn-bg);border:1px solid rgba(146,64,14,0.28);border-radius:8px;font-size:12px">
          <strong style="color:var(--warn-ink)">Unmapped Machine PINs Detected:</strong>
          ${live.slice(0, 12).map((u) => `<button type="button" class="saved-view-chip" data-pick-live-pin="${esc(u.pin)}" title="Click to assign to selected row or copy">${u.branch ? `${esc(u.branch)} · ` : ''}PIN ${esc(u.pin)} (${u.count}x)</button>`).join('')}
        </div>
      `;
      box.querySelectorAll('[data-pick-live-pin]').forEach((btn) => {
        btn.onclick = () => {
          const pinVal = btn.dataset.pickLivePin;
          if (pm.lastFocusedEmpId) {
            draftPins.set(pm.lastFocusedEmpId, pinVal);
            refreshTableAndChrome(pm.lastFocusedEmpId);
            showToast(`Assigned machine PIN ${pinVal}`);
          } else if (navigator.clipboard) {
            navigator.clipboard.writeText(pinVal).catch(() => {});
            showToast(`Copied PIN ${pinVal} — click any employee PIN box to paste`);
          }
        };
      });
    }

    function updateChromeOnly(analysis) {
      const kpiBox = document.getElementById('pinmap-kpis');
      const totalIssues = analysis.conflictMap.size + analysis.invalidMap.size;
      if (kpiBox) {
        kpiBox.innerHTML = `
          <button type="button" class="pinmap-kpi ${pm.mapFilter === 'mapped' ? 'active' : ''}" data-kpi-filter="mapped">
            <div class="pinmap-kpi-lbl">Mapped</div>
            <div class="pinmap-kpi-val ok">${analysis.mapped} / ${analysis.scopedTotal}</div>
          </button>
          <button type="button" class="pinmap-kpi ${pm.mapFilter === 'unmapped' ? 'active' : ''}" data-kpi-filter="unmapped">
            <div class="pinmap-kpi-lbl">Unmapped</div>
            <div class="pinmap-kpi-val ${analysis.unmapped > 0 ? 'warn' : 'ok'}">${analysis.unmapped}</div>
          </button>
          <button type="button" class="pinmap-kpi ${pm.mapFilter === 'modified' ? 'active' : ''}" data-kpi-filter="modified">
            <div class="pinmap-kpi-lbl">Unsaved Changes</div>
            <div class="pinmap-kpi-val info">${analysis.modifiedSet.size}</div>
          </button>
          <button type="button" class="pinmap-kpi ${pm.mapFilter === 'conflicts' ? 'active' : ''}" data-kpi-filter="conflicts">
            <div class="pinmap-kpi-lbl">Conflicts / Errors</div>
            <div class="pinmap-kpi-val ${totalIssues > 0 ? 'risk' : 'ok'}">${totalIssues}</div>
          </button>
        `;
        kpiBox.querySelectorAll('[data-kpi-filter]').forEach((b) => {
          b.onclick = () => {
            const next = b.dataset.kpiFilter;
            pm.mapFilter = pm.mapFilter === next ? 'all' : next;
            const sel = document.getElementById('pm-map-filter');
            if (sel) sel.value = pm.mapFilter;
            refreshTableAndChrome();
          };
        });
      }
      const errBanner = document.getElementById('pm-error-banner');
      if (errBanner) {
        errBanner.innerHTML = totalIssues > 0
          ? `<div class="alert-banner risk"><span><strong>${totalIssues} issue(s) must be fixed before saving:</strong> Duplicate or invalid PINs are highlighted in red below.</span><button type="button" class="btn btn-sm" id="pm-show-conflicts">Show Only Conflicts</button></div>`
          : '';
        const sc = document.getElementById('pm-show-conflicts');
        if (sc) sc.onclick = () => {
          pm.mapFilter = 'conflicts';
          const sel = document.getElementById('pm-map-filter');
          if (sel) sel.value = 'conflicts';
          refreshTableAndChrome();
        };
      }
      const resetBtn = document.getElementById('pm-reset');
      if (resetBtn) resetBtn.disabled = analysis.modifiedSet.size === 0;
      const saveBtn = document.getElementById('btn-pinmap-save');
      if (saveBtn) {
        saveBtn.disabled = analysis.modifiedSet.size === 0 || totalIssues > 0;
        saveBtn.textContent = analysis.modifiedSet.size > 0
          ? `Save ${analysis.modifiedSet.size} Change${analysis.modifiedSet.size > 1 ? 's' : ''}`
          : 'Save Changes';
      }
      renderLiveUnmappedBar();
    }

    function refreshTableAndChrome(refocusEmpId = null) {
      const analysis = analyzeDraft();
      updateChromeOnly(analysis);
      const rows = getVisibleRows(analysis);
      const showEl = document.getElementById('pm-showing');
      if (showEl) showEl.textContent = `Showing ${rows.length} of ${analysis.scopedTotal}`;

      const thead = document.getElementById('pm-thead');
      if (thead) {
        thead.innerHTML = `<tr>
          <th class="sort-th ${pm.sortBy === 'code' ? 'sort-active' : ''}" data-pm-sort="code">Emp Code${sortInd('code')}</th>
          <th class="sort-th ${pm.sortBy === 'name' ? 'sort-active' : ''}" data-pm-sort="name">Employee${sortInd('name')}</th>
          <th class="sort-th ${pm.sortBy === 'branch' ? 'sort-active' : ''}" data-pm-sort="branch">Branch${sortInd('branch')}</th>
          <th class="sort-th ${pm.sortBy === 'department' ? 'sort-active' : ''}" data-pm-sort="department">Department${sortInd('department')}</th>
          <th class="sort-th ${pm.sortBy === 'pin' ? 'sort-active' : ''}" data-pm-sort="pin">Biometric PIN${sortInd('pin')}</th>
          <th class="sort-th ${pm.sortBy === 'status' ? 'sort-active' : ''}" data-pm-sort="status">Status${sortInd('status')}</th>
        </tr>`;
        thead.querySelectorAll('[data-pm-sort]').forEach((th) => {
          th.onclick = () => {
            const col = th.dataset.pmSort;
            if (pm.sortBy === col) pm.sortDir = pm.sortDir === 'asc' ? 'desc' : 'asc';
            else { pm.sortBy = col; pm.sortDir = 'asc'; }
            refreshTableAndChrome();
          };
        });
      }

      const tbody = document.getElementById('pm-tbody');
      if (tbody) {
        if (rows.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:24px;color:var(--muted)">No employees match the current filters.</td></tr>';
        } else {
          tbody.innerHTML = rows.map((e, idx) => {
            const val = String(draftPins.get(e.id) || '');
            const errMsg = analysis.conflictMap.get(e.id) || analysis.invalidMap.get(e.id) || '';
            const isMod = analysis.modifiedSet.has(e.id);
            const rowCls = errMsg ? 'pinmap-row-conflict' : (isMod ? 'pinmap-row-modified' : '');
            const inpCls = `pinmap-input ${errMsg ? 'is-conflict' : (isMod ? 'is-modified' : '')}`;
            const badge = errMsg
              ? '<span class="badge badge-risk">Conflict</span>'
              : (val.trim()
                ? (isMod ? '<span class="badge badge-info">Modified</span>' : '<span class="badge badge-pass">Mapped</span>')
                : '<span class="badge badge-warn">Unmapped</span>');
            return `
              <tr class="${rowCls}" data-pm-row="${esc(e.id)}">
                <td class="mono"><strong>${esc(e.code)}</strong></td>
                <td>
                  <div class="emp-name">${esc(e.name)}</div>
                  ${e.status !== 'active' ? '<div class="emp-sub">Left / Inactive</div>' : ''}
                </td>
                <td>${esc(e.branch || '—')}</td>
                <td>${esc(e.department || '—')}</td>
                <td>
                  <div class="pinmap-input-wrap">
                    <input type="text" class="${inpCls}" data-pin-emp="${esc(e.id)}" data-row-idx="${idx}" value="${esc(val)}" placeholder="e.g. 101" autocomplete="off" />
                    <button type="button" class="pinmap-clear" data-clear-pin="${esc(e.id)}" title="Clear PIN" style="visibility:${val ? 'visible' : 'hidden'}">×</button>
                  </div>
                  <div class="pinmap-err-hint" data-err-emp="${esc(e.id)}">${esc(errMsg)}</div>
                </td>
                <td data-badge-emp="${esc(e.id)}">${badge}</td>
              </tr>
            `;
          }).join('');
        }

        const inputs = Array.from(tbody.querySelectorAll('[data-pin-emp]'));
        inputs.forEach((inp, idx) => {
          inp.onfocus = () => { pm.lastFocusedEmpId = inp.dataset.pinEmp; };
          inp.oninput = () => {
            const empId = inp.dataset.pinEmp;
            draftPins.set(empId, inp.value.trim());
            const nextA = analyzeDraft();
            updateChromeOnly(nextA);
            tbody.querySelectorAll('tr[data-pm-row]').forEach((tr) => {
              const id = tr.dataset.pmRow;
              const v = String(draftPins.get(id) || '').trim();
              const err = nextA.conflictMap.get(id) || nextA.invalidMap.get(id) || '';
              const mod = nextA.modifiedSet.has(id);
              tr.className = err ? 'pinmap-row-conflict' : (mod ? 'pinmap-row-modified' : '');
              const rowInp = tr.querySelector('[data-pin-emp]');
              if (rowInp) rowInp.className = `pinmap-input ${err ? 'is-conflict' : (mod ? 'is-modified' : '')}`;
              const clr = tr.querySelector('[data-clear-pin]');
              if (clr) clr.style.visibility = v ? 'visible' : 'hidden';
              const errEl = tr.querySelector('[data-err-emp]');
              if (errEl) errEl.textContent = err;
              const bEl = tr.querySelector('[data-badge-emp]');
              if (bEl) {
                bEl.innerHTML = err
                  ? '<span class="badge badge-risk">Conflict</span>'
                  : (v ? (mod ? '<span class="badge badge-info">Modified</span>' : '<span class="badge badge-pass">Mapped</span>') : '<span class="badge badge-warn">Unmapped</span>');
              }
            });
          };
          inp.onkeydown = (ev) => {
            if (ev.key === 'Enter' || ev.key === 'ArrowDown') {
              ev.preventDefault();
              const next = inputs[idx + 1];
              if (next) { next.focus(); next.select(); }
            } else if (ev.key === 'ArrowUp') {
              ev.preventDefault();
              const prev = inputs[idx - 1];
              if (prev) { prev.focus(); prev.select(); }
            }
          };
        });
        tbody.querySelectorAll('[data-clear-pin]').forEach((btn) => {
          btn.onclick = () => {
            draftPins.set(btn.dataset.clearPin, '');
            refreshTableAndChrome(btn.dataset.clearPin);
          };
        });
        if (refocusEmpId) {
          const target = tbody.querySelector(`[data-pin-emp="${CSS.escape(refocusEmpId)}"]`);
          if (target) target.focus();
        }
      }
    }

    document.getElementById('pm-search').oninput = (ev) => { pm.search = ev.target.value; refreshTableAndChrome(); };
    document.getElementById('pm-branch').onchange = (ev) => { pm.branch = ev.target.value; refreshTableAndChrome(); };
    document.getElementById('pm-dept').onchange = (ev) => { pm.dept = ev.target.value; refreshTableAndChrome(); };
    document.getElementById('pm-map-filter').onchange = (ev) => { pm.mapFilter = ev.target.value; refreshTableAndChrome(); };
    document.getElementById('pm-emp-status').onchange = (ev) => { pm.empStatus = ev.target.value; refreshTableAndChrome(); };

    document.getElementById('pm-autofill').onclick = () => {
      const analysis = analyzeDraft();
      const visibleUnmapped = getVisibleRows(analysis).filter((e) => !String(draftPins.get(e.id) || '').trim());
      if (visibleUnmapped.length === 0) return showToast('All visible employees already have PINs');
      const usedByBranch = new Set();
      for (const e of allEmps) {
        const v = String(draftPins.get(e.id) || '').trim().toUpperCase();
        if (v) usedByBranch.add(`${normBranchKey(e.branch)}|${v}`);
      }
      const seqByBranch = new Map();
      let filled = 0;
      for (const e of visibleUnmapped) {
        const bk = normBranchKey(e.branch);
        const digits = String(e.code || '').replace(/\D+/g, '').replace(/^0+/, '');
        let candidate = digits && !usedByBranch.has(`${bk}|${digits.toUpperCase()}`) ? digits : '';
        if (!candidate) {
          let seq = seqByBranch.get(bk) || 1;
          while (usedByBranch.has(`${bk}|${seq}`)) seq += 1;
          candidate = String(seq);
          seqByBranch.set(bk, seq + 1);
        }
        draftPins.set(e.id, candidate);
        usedByBranch.add(`${bk}|${candidate.toUpperCase()}`);
        filled += 1;
      }
      refreshTableAndChrome();
      showToast(`Auto-filled ${filled} unique PIN(s) in draft — review and click Save`);
    };

    document.getElementById('pm-toggle-paste').onclick = () => {
      pm.showPaste = !pm.showPaste;
      document.getElementById('pm-paste-box').style.display = pm.showPaste ? 'block' : 'none';
      if (pm.showPaste) document.getElementById('pm-paste-text').focus();
    };
    document.getElementById('pm-paste-close').onclick = () => {
      pm.showPaste = false;
      document.getElementById('pm-paste-box').style.display = 'none';
    };
    document.getElementById('pm-paste-apply').onclick = () => {
      const raw = document.getElementById('pm-paste-text').value || '';
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return showToast('Paste at least one EmpCode,PIN line');
      const byCode = new Map(allEmps.map((e) => [String(e.code || '').trim().toUpperCase(), e]));
      const byName = new Map(allEmps.map((e) => [String(e.name || '').trim().toUpperCase(), e]));
      let matched = 0;
      let skipped = 0;
      for (const line of lines) {
        const parts = line.split(/[\t,;]+/).map((s) => s.trim());
        if (parts.length < 2) { skipped += 1; continue; }
        const emp = byCode.get(parts[0].toUpperCase()) || byName.get(parts[0].toUpperCase());
        if (!emp) { skipped += 1; continue; }
        draftPins.set(emp.id, parts[1]);
        matched += 1;
      }
      pm.showPaste = false;
      document.getElementById('pm-paste-box').style.display = 'none';
      document.getElementById('pm-paste-text').value = '';
      refreshTableAndChrome();
      showToast(`Matched ${matched} row(s) into draft${skipped > 0 ? ` (${skipped} skipped)` : ''}`);
    };

    document.getElementById('pm-export-csv').onclick = () => {
      const analysis = analyzeDraft();
      const rows = getVisibleRows(analysis);
      const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = ['EmpCode,EmployeeName,Branch,Department,Status,BiometricPIN'];
      for (const e of rows) {
        lines.push([e.code, e.name, e.branch, e.department, e.status, draftPins.get(e.id) || ''].map(escCsv).join(','));
      }
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Biometric_PIN_Map_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast(`Exported ${rows.length} PIN mapping row(s) to CSV`);
    };

    document.getElementById('pm-reset').onclick = () => {
      for (const [id, orig] of origPins.entries()) draftPins.set(id, orig);
      refreshTableAndChrome();
      showToast('Reverted unsaved PIN changes');
    };

    document.getElementById('btn-pinmap-cancel').onclick = () => window.closeDrawer();
    document.getElementById('btn-pinmap-save').onclick = async () => {
      const analysis = analyzeDraft();
      if (analysis.conflictMap.size > 0 || analysis.invalidMap.size > 0) {
        return showToast('Fix highlighted PIN conflicts before saving');
      }
      const mappings = [];
      for (const id of analysis.modifiedSet) {
        mappings.push({ employee_id: id, biometric_pin: String(draftPins.get(id) || '').trim() });
      }
      if (mappings.length === 0) return;
      const saveBtn = document.getElementById('btn-pinmap-save');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const r = await apiFetch('/api/biometric/pin-map', { method: 'PUT', body: { mappings } });
        if (!r.data.ok) {
          showToast(r.data.error || 'Failed to save PIN map');
          refreshTableAndChrome();
          return;
        }
        if (Array.isArray(r.data.unmapped_pins)) v2State.bioUnmappedPins = r.data.unmapped_pins;
        window.closeDrawer();
        showToast(`Saved ${r.data.updated} biometric PIN(s) (${r.data.mapped_total} mapped)`);
        await window.HRMS_LOAD_STORE();
      } catch (err) {
        showToast(err.message || 'Save failed');
        refreshTableAndChrome();
      }
    };

    refreshTableAndChrome();
  }

  // ==========================================================================
  // COMPANY CREATION, LOGO UPLOAD, BRANCH MANAGER & UNIFIED DATA TRANSFER (v2.7)
  // ==========================================================================
  const DEFAULT_APP_ICON = '/favicon.png?v=41';

  async function handleUnifiedBundleFile(file, previewContainerId, opts = {}) {
    const box = document.getElementById(previewContainerId);
    if (!file || !box) return;
    box.innerHTML = '<div style="padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:12.5px;color:var(--muted)">Verifying SHA-256 checksums &amp; inspecting data bundle…</div>';
    try {
      const b64 = await fileToBase64(file);
      const r = await apiFetch('/api/data-bundle/preview', {
        method: 'POST',
        body: { file_base64: b64, filename: file.name }
      });
      if (!r.ok || !r.data.ok) {
        box.innerHTML = `<div class="auth-error" style="display:block">${esc(r.data.error || 'Could not inspect bundle')}</div>`;
        return;
      }
      const p = r.data.preview;
      const prefix = previewContainerId;
      const expDate = p.exported_at ? new Date(p.exported_at).toLocaleString('en-IN') : 'Unknown';
      box.innerHTML = `
        <div style="padding:12px 14px;border:1.5px solid #0f766e;background:var(--surface-2);border-radius:10px;display:grid;gap:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div>
              <div style="font-weight:800;font-size:14px">${esc(p.company_name)}</div>
              <div style="font-size:11.5px;color:var(--muted)">File: <code>${esc(file.name)}</code> · Exported: ${esc(expDate)} · Source OS: ${esc(p.source_platform || 'portable')}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <span class="badge badge-pass">${p.checksums_verified ? 'SHA-256 Verified ✓' : 'JSON Validated ✓'}</span>
              ${p.has_logo ? '<span class="badge badge-info">Logo ✓</span>' : ''}
              ${p.includes_pii_key ? '<span class="badge badge-info">PII Key ✓</span>' : ''}
              ${p.includes_auth ? '<span class="badge badge-info">Accounts ✓</span>' : ''}
            </div>
          </div>
          <div class="summary-strip" style="margin:0">
            <div><div class="summary-item-label">Companies</div><div class="summary-item-val">${p.companies_count}</div></div>
            <div><div class="summary-item-label">Branches</div><div class="summary-item-val">${p.branches_count}</div></div>
            <div><div class="summary-item-label">Employees</div><div class="summary-item-val accent">${p.employees_count}</div></div>
            <div><div class="summary-item-label">Payroll Months</div><div class="summary-item-val">${p.payroll_months_count}</div></div>
            <div><div class="summary-item-label">Increments</div><div class="summary-item-val">${p.increments_count}</div></div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-size:11.5px;color:var(--muted)">Importing replaces current data on this device (an automatic safety backup is saved in <code>data/backups/</code> first).</span>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-sm" id="${prefix}-cancel">Cancel</button>
              <button type="button" class="btn btn-primary btn-sm" id="${prefix}-confirm">Confirm &amp; Restore Everything Now</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById(`${prefix}-cancel`).onclick = () => { box.innerHTML = ''; };
      document.getElementById(`${prefix}-confirm`).onclick = async () => {
        const btn = document.getElementById(`${prefix}-confirm`);
        btn.disabled = true;
        btn.textContent = 'Restoring Full Setup…';
        try {
          const ir = await apiFetch('/api/data-bundle/import', {
            method: 'POST',
            body: { file_base64: b64, filename: file.name }
          });
          if (!ir.ok || !ir.data.ok) {
            showToast(ir.data.error || 'Import failed');
            btn.disabled = false;
            btn.textContent = 'Confirm & Restore Everything Now';
            return;
          }
          if (ir.data.csrfToken) v2State.csrfToken = ir.data.csrfToken;
          box.innerHTML = '';
          if (opts.isOnboarding) {
            const gate = document.getElementById('company-onboarding-gate');
            if (gate) { gate.style.display = 'none'; gate.innerHTML = ''; }
          }
          showToast(`Full setup restored for ${ir.data.summary?.company_name || 'your company'}!`);
          await window.HRMS_LOAD_STORE();
        } catch (err) {
          showToast(err.message || 'Import error');
          btn.disabled = false;
          btn.textContent = 'Confirm & Restore Everything Now';
        }
      };
    } catch (err) {
      box.innerHTML = `<div class="auth-error" style="display:block">${esc(err.message || 'Failed to read file')}</div>`;
    }
  }

  function readLogoFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file selected'));
      const okTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml'];
      if (!okTypes.includes((file.type || '').toLowerCase())) {
        return reject(new Error('Please select a PNG, JPG, WebP, or SVG image.'));
      }
      if (file.type === 'image/svg+xml') {
        if (file.size > 400000) return reject(new Error('SVG logo must be under 400 KB.'));
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ''));
        r.onerror = () => reject(new Error('Failed to read SVG file.'));
        r.readAsDataURL(file);
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.onload = () => {
        const raw = String(reader.result || '');
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const maxSide = 360;
          let w = img.naturalWidth || img.width || 256;
          let h = img.naturalHeight || img.height || 256;
          if (w > maxSide || h > maxSide || raw.length > 500000) {
            const scale = Math.min(maxSide / w, maxSide / h, 1);
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            const outType = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
            resolve(canvas.toDataURL(outType, 0.9));
          } else {
            resolve(raw);
          }
        };
        img.src = raw;
      };
      reader.readAsDataURL(file);
    });
  }

  async function loadPublicBranding() {
    try {
      const res = await fetch('/api/company/branding');
      const d = await res.json();
      if (!d || !d.ok) return;
      const authLogo = document.getElementById('auth-logo-img');
      const authTitle = document.getElementById('auth-title');
      const authSub = document.getElementById('auth-company-sub');
      if (authLogo) authLogo.src = d.logo_data_url || DEFAULT_APP_ICON;
      if (authTitle && d.setup_completed && d.company_name) authTitle.textContent = d.company_name;
      if (authSub) {
        authSub.textContent = d.setup_completed
          ? (d.tagline || 'Simple HR v3.7 Final Build · Portable ACID · 2026 India Compliance')
          : 'Simple HR v3.7 Final Build · Sign in to set up your company';
      }
    } catch (brandErr) {
      console.warn('[SimpleHR] Public branding fetch warning:', brandErr.message);
    }
  }

  async function switchActiveCompany(companyId) {
    if (!companyId) return;
    if (companyId === window.state?.store?.meta?.active_company_id) return;
    window.UI_LOADER?.start();
    try {
    const r = await apiFetch(`/api/companies/${encodeURIComponent(companyId)}/activate`, { method: 'POST', body: '{}' });
    if (!r.ok || !r.data.ok) {
      showToast(r.data.error || 'Could not switch company');
      const sel = document.getElementById('global-company-switcher');
      if (sel) sel.value = window.state?.store?.meta?.active_company_id || '';
      return;
    }
    window.resetCompanyTransientState?.();
    v2State.exportSummary = null;
    v2State.checklist = null;
    v2State.bioDevices = [];
    v2State.liveBoard = null;
    v2State.repCatalog = null;
    v2State.repPreview = null;
    v2State.repFilters.month = '';
    v2State.selectedOrgCompanyId = companyId;
    showToast(`Switched to ${r.data.company.name} — workspace loaded`);
    await window.HRMS_LOAD_STORE();
    } finally {
      window.UI_LOADER?.done();
    }
  }

  const GLOBAL_MONTH_NAMES = [
    ['01', 'Jan'], ['02', 'Feb'], ['03', 'Mar'], ['04', 'Apr'],
    ['05', 'May'], ['06', 'Jun'], ['07', 'Jul'], ['08', 'Aug'],
    ['09', 'Sep'], ['10', 'Oct'], ['11', 'Nov'], ['12', 'Dec']
  ];

  function syncGlobalPeriodSwitcher(store) {
    const box = document.getElementById('global-period-switcher-box');
    const mSel = document.getElementById('global-period-month');
    const ySel = document.getElementById('global-period-year');
    const nowBtn = document.getElementById('btn-global-current-month');
    const statusEl = document.getElementById('global-period-status');
    if (!box || !mSel || !ySel) return;
    box.style.display = 'block';

    const now = new Date();
    const realYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const activeYm = (window.state?.selectedMonth && /^\d{4}-\d{2}$/.test(window.state.selectedMonth))
      ? window.state.selectedMonth
      : realYm;
    const [activeY, activeM] = activeYm.split('-');

    const months = Object.keys(store?.payroll_months || {}).sort();
    const yearSet = new Set();
    for (let dy = -3; dy <= 2; dy++) yearSet.add(String(now.getFullYear() + dy));
    months.forEach((ym) => yearSet.add(ym.slice(0, 4)));
    yearSet.add(activeY);
    const years = [...yearSet].sort();

    mSel.innerHTML = GLOBAL_MONTH_NAMES.map(([mm, label]) => {
      const hasRun = Boolean(store?.payroll_months?.[`${activeY}-${mm}`]);
      return `<option value="${mm}" ${mm === activeM ? 'selected' : ''}>${label}${hasRun ? ' ●' : ''}</option>`;
    }).join('');
    ySel.innerHTML = years.map((yy) => `<option value="${yy}" ${yy === activeY ? 'selected' : ''}>${yy}</option>`).join('');

    const triggerChange = () => {
      const nextYm = `${ySel.value}-${mSel.value}`;
      window.setGlobalActiveMonth?.(nextYm);
    };
    mSel.onchange = triggerChange;
    ySel.onchange = triggerChange;
    if (nowBtn) {
      nowBtn.classList.toggle('is-current', activeYm === realYm);
      nowBtn.onclick = () => window.setGlobalActiveMonth?.(realYm);
    }
    if (statusEl) {
      const mobj = store?.payroll_months?.[activeYm];
      if (mobj) {
        const cnt = (mobj.records || []).length;
        statusEl.innerHTML = `<span class="rail-period-dot ok"></span><span>Run Ready · ${cnt} staff</span>`;
      } else {
        statusEl.innerHTML = `<span class="rail-period-dot warn"></span><span>Not initialized</span><button type="button" class="rail-period-init" id="btn-global-init-month">+ Init</button>`;
        const initBtn = document.getElementById('btn-global-init-month');
        if (initBtn) initBtn.onclick = () => window.createNewMonth?.(activeYm);
      }
    }
  }

  async function onGlobalPeriodChanged(ym) {
    v2State.repFilters.month = ym;
    const view = window.state?.view;
    if (view === 'compliance') {
      await loadViewData('compliance');
    } else if (view === 'reports') {
      if (!v2State.repCatalog) {
        await loadReportsCatalogAndPreview();
      } else {
        await fetchReportPreview(false);
      }
    }
  }

  function applyCompanyBranding(store) {
    const meta = store?.meta || {};
    const companies = store?.companies || [];
    const active = companies.find((c) => c.id === meta.active_company_id) || companies[0] || null;
    const logoSrc = active?.logo_data_url || meta.company_logo || DEFAULT_APP_ICON;
    const cmpName = active?.name || (meta.company_name && meta.company_name !== 'HRMS & Payroll Enterprise' ? meta.company_name : 'Simple HR');
    const railLogo = document.getElementById('rail-logo-img');
    const railTitle = document.getElementById('rail-company-title');
    const railSub = document.getElementById('rail-company-sub');
    if (railLogo) railLogo.src = logoSrc;
    if (railTitle) railTitle.textContent = cmpName;
    if (railSub) railSub.textContent = active ? `Simple HR v3.7 Final · ${(active.branches || []).length} Branch${(active.branches || []).length === 1 ? '' : 'es'}` : 'v3.7 Final Build · Portable SSD';
    const authLogo = document.getElementById('auth-logo-img');
    const authTitle = document.getElementById('auth-title');
    if (authLogo) authLogo.src = logoSrc;
    if (authTitle && active) authTitle.textContent = cmpName;

    // Populate Global Sidebar Company Switcher
    const swBox = document.getElementById('global-company-switcher-box');
    const swSel = document.getElementById('global-company-switcher');
    const swAdd = document.getElementById('btn-global-new-company');
    if (swBox) swBox.style.display = companies.length > 0 ? 'block' : 'none';
    if (swSel) {
      swSel.innerHTML = companies.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} (${(c.branches || []).length} br)</option>`).join('');
      if (active) swSel.value = active.id;
      swSel.onchange = (e) => switchActiveCompany(e.target.value);
    }
    if (swAdd) swAdd.onclick = () => openCreateCompanyDrawer();
  }

  function checkFirstTimeCompanySetup(store) {
    const gate = document.getElementById('company-onboarding-gate');
    if (!gate) return;
    const needsSetup = !store?.meta?.setup_completed || !(store?.companies || []).length;
    if (!needsSetup) {
      gate.style.display = 'none';
      gate.innerHTML = '';
      return;
    }
    let draftLogo = '';
    const extraBranches = [];
    gate.style.display = 'flex';
    gate.innerHTML = `
      <div class="onboarding-card">
        <div class="auth-brand" style="margin-bottom:14px">
          <div class="brand-mark brand-mark-icon"><img id="onb-logo-preview" src="${DEFAULT_APP_ICON}" alt="Company Logo" class="brand-mark-img" style="width:48px;height:48px" /></div>
          <div>
            <span class="badge badge-info" style="margin-bottom:4px">First-Time Setup · Simple HR v3.7 Final Build</span>
            <h1 id="onboard-title" style="margin:0;font-size:20px;font-weight:800">Create Your Company Profile</h1>
            <div style="font-size:12.5px;color:var(--muted)">Set up your company name, optional logo, and first branch — or import a Full Data Bundle (<code>.zip</code>) from another device.</div>
          </div>
        </div>
        <div style="padding:11px 13px;border:1px solid var(--border-strong);border-left:4px solid #0f766e;background:var(--surface-2);border-radius:10px;margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div>
              <strong style="font-size:13px">Moving from another device? Restore everything in 1 click</strong>
              <div style="font-size:11.5px;color:var(--muted)">Upload your exported <code>SimpleHR-FullData-*.zip</code> file to set up company, logo, branches, employees, payroll &amp; accounts automatically.</div>
            </div>
            <label class="btn btn-primary btn-sm" style="cursor:pointer">Import Full Data File (.zip)<input id="onb-import-file" type="file" accept=".zip,.json" style="display:none" /></label>
          </div>
          <div id="onb-import-preview" style="margin-top:8px"></div>
        </div>
        <form id="onb-company-form" style="display:grid;gap:14px">
          <div class="logo-upload-row">
            <div class="company-logo-box"><img id="onb-logo-box-img" src="${DEFAULT_APP_ICON}" alt="Logo Preview" /></div>
            <div style="flex:1;min-width:180px">
              <div style="font-weight:700;font-size:13px">Company Logo (Optional)</div>
              <div style="font-size:11.5px;color:var(--muted)">Shown in sidebar, login screen &amp; A4 printable payslips (PNG, JPG, WebP, SVG).</div>
              <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                <label class="btn btn-sm" style="cursor:pointer">Upload Logo<input id="onb-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style="display:none" /></label>
                <button type="button" class="btn btn-sm" id="onb-logo-clear" style="display:none">Remove</button>
              </div>
            </div>
          </div>
          <div class="company-form-grid-2">
            <div class="field"><label for="onb-name">Company Name *</label><input id="onb-name" required placeholder="e.g., Acme Industries Pvt. Ltd." /></div>
            <div class="field"><label for="onb-legal">Legal / Trade Name</label><input id="onb-legal" placeholder="Same as company name if blank" /></div>
            <div class="field"><label for="onb-branch">Primary Branch / Head Office *</label><input id="onb-branch" required value="Head Office" placeholder="e.g., Head Office / Branch A" /></div>
            <div class="field"><label for="onb-branch-code">Branch Code</label><input id="onb-branch-code" value="HQ" placeholder="HQ" /></div>
            <div class="field"><label for="onb-city">City</label><input id="onb-city" placeholder="e.g., Kolkata" /></div>
            <div class="field"><label for="onb-state">State</label><input id="onb-state" value="West Bengal" /></div>
            <div class="field"><label for="onb-phone">Phone</label><input id="onb-phone" placeholder="+91 ..." /></div>
            <div class="field"><label for="onb-email">Company Email</label><input id="onb-email" type="email" placeholder="hr@company.com" /></div>
          </div>
          <div class="field"><label for="onb-address">Registered Address</label><input id="onb-address" placeholder="Street, Area, PIN Code" /></div>
          <div class="company-form-grid">
            <div class="field"><label for="onb-gstin">GSTIN (Optional)</label><input id="onb-gstin" placeholder="19AAAAA0000A1Z5" /></div>
            <div class="field"><label for="onb-pf">EPFO / PF Code (Optional)</label><input id="onb-pf" placeholder="WB/CAL/0000000" /></div>
            <div class="field"><label for="onb-esic">ESIC Code (Optional)</label><input id="onb-esic" placeholder="41000000000000000" /></div>
          </div>
          <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:var(--radius-sm);padding:10px 12px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <strong style="font-size:12.5px">Additional Branches (Optional)</strong>
              <div style="display:flex;gap:6px">
                <input id="onb-extra-branch" placeholder="Add branch name (e.g., Branch A)" style="height:30px;padding:0 10px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--ink);font-size:12.5px" />
                <button type="button" class="btn btn-sm" id="onb-add-branch-btn">+ Add Branch</button>
              </div>
            </div>
            <div id="onb-extra-branches-list" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;font-size:12px;color:var(--muted)">You can also add or edit branches anytime under Company &amp; Branches.</div>
          </div>
          <div class="field">
            <label for="onb-departments">Departments (comma-separated)</label>
            <input id="onb-departments" value="Sales, Service, Back Office" placeholder="e.g., Sales, Service, Back Office, Accounts, HR" />
          </div>
          <div id="onb-error" class="auth-error" style="display:none"></div>
          <div style="display:flex;justify-content:flex-end;gap:10px">
            <button type="submit" class="btn btn-primary" id="onb-submit-btn" style="height:40px;padding:0 22px;font-weight:700">Create Company &amp; Launch Simple HR</button>
          </div>
        </form>
      </div>
    `;

    const renderExtraChips = () => {
      const box = document.getElementById('onb-extra-branches-list');
      if (!box) return;
      if (!extraBranches.length) {
        box.innerHTML = 'You can also add or edit branches anytime under Company &amp; Branches.';
        return;
      }
      box.innerHTML = extraBranches.map((bn, idx) => `
        <span class="badge badge-info" style="display:inline-flex;align-items:center;gap:6px">
          ${esc(bn)}
          <button type="button" data-onb-rm-br="${idx}" style="border:none;background:none;color:inherit;cursor:pointer;font-weight:800;padding:0">×</button>
        </span>
      `).join('');
      box.querySelectorAll('[data-onb-rm-br]').forEach((btn) => {
        btn.onclick = () => { extraBranches.splice(Number(btn.dataset.onbRmBr), 1); renderExtraChips(); };
      });
    };

    const onbImp = document.getElementById('onb-import-file');
    if (onbImp) {
      onbImp.onchange = (e) => {
        const f = e.target.files?.[0];
        if (f) handleUnifiedBundleFile(f, 'onb-import-preview', { isOnboarding: true });
        e.target.value = '';
      };
    }

    document.getElementById('onb-add-branch-btn').onclick = () => {
      const inp = document.getElementById('onb-extra-branch');
      const val = (inp.value || '').trim();
      if (!val) return;
      if (!extraBranches.some((b) => b.toLowerCase() === val.toLowerCase())) extraBranches.push(val);
      inp.value = '';
      renderExtraChips();
    };

    document.getElementById('onb-logo-file').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        draftLogo = await readLogoFileAsDataUrl(f);
        document.getElementById('onb-logo-box-img').src = draftLogo;
        document.getElementById('onb-logo-preview').src = draftLogo;
        document.getElementById('onb-logo-clear').style.display = 'inline-flex';
      } catch (err) {
        showToast(err.message || 'Logo upload failed');
      }
    };
    document.getElementById('onb-logo-clear').onclick = () => {
      draftLogo = '';
      document.getElementById('onb-logo-box-img').src = DEFAULT_APP_ICON;
      document.getElementById('onb-logo-preview').src = DEFAULT_APP_ICON;
      document.getElementById('onb-logo-clear').style.display = 'none';
      document.getElementById('onb-logo-file').value = '';
    };

    document.getElementById('onb-company-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('onb-error');
      const submitBtn = document.getElementById('onb-submit-btn');
      errEl.style.display = 'none';
      const primaryBranch = (document.getElementById('onb-branch').value || '').trim() || 'Head Office';
      const primaryCode = (document.getElementById('onb-branch-code').value || '').trim() || 'HQ';
      const stateVal = (document.getElementById('onb-state').value || '').trim() || 'West Bengal';
      const cityVal = (document.getElementById('onb-city').value || '').trim();
      const branches = [
        { name: primaryBranch, code: primaryCode, city: cityVal, state: stateVal, is_hq: true, sales_time: '09:45', service_time: '10:00', extra_work_cap: 2 },
        ...extraBranches.filter((b) => b.toLowerCase() !== primaryBranch.toLowerCase()).map((b) => ({ name: b, state: stateVal, is_hq: false, sales_time: '09:45', service_time: '10:00', extra_work_cap: 2 }))
      ];
      const deptNames = (document.getElementById('onb-departments')?.value || 'Sales, Service, Back Office')
        .split(',').map((s) => s.trim()).filter(Boolean);
      const departments = (deptNames.length ? deptNames : ['Sales', 'Service', 'Back Office']).map((name) => ({ name }));
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating Company…';
      try {
        const r = await apiFetch('/api/companies', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('onb-name').value.trim(),
            legal_name: document.getElementById('onb-legal').value.trim(),
            logo_data_url: draftLogo,
            address: document.getElementById('onb-address').value.trim(),
            city: cityVal,
            state: stateVal,
            phone: document.getElementById('onb-phone').value.trim(),
            email: document.getElementById('onb-email').value.trim(),
            gstin: document.getElementById('onb-gstin').value.trim(),
            pf_code: document.getElementById('onb-pf').value.trim(),
            esic_code: document.getElementById('onb-esic').value.trim(),
            branches,
            departments
          })
        });
        if (!r.ok || !r.data.ok) {
          errEl.textContent = r.data.error || 'Could not create company';
          errEl.style.display = 'block';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Create Company & Launch Simple HR';
          return;
        }
        gate.style.display = 'none';
        gate.innerHTML = '';
        showToast(`Welcome! ${r.data.company.name} is ready.`);
        await window.HRMS_LOAD_STORE();
      } catch (err) {
        errEl.textContent = err.message || 'Network error';
        errEl.style.display = 'block';
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create Company & Launch Simple HR';
      }
    };
  }

  function getActiveCompanyClient() {
    const st = window.state?.store || {};
    const list = st.companies || [];
    return list.find((c) => c.id === st.meta?.active_company_id) || list[0] || null;
  }

  function renderCompanyView() {
    const st = window.state?.store || {};
    const companies = st.companies || [];
    const active = getActiveCompanyClient();
    const emps = st.employees || [];
    const statsMap = st.meta?.company_stats || {};

    if (!active) {
      return `
        <div class="view">
          <div class="empty-state-card">
            <h3>No Company Created Yet</h3>
            <p>Create your first company profile, upload your logo, and add branches to start managing payroll.</p>
            <div class="empty-state-actions">
              <button type="button" class="btn btn-primary" id="btn-cmp-create-new">+ Create First Company</button>
            </div>
          </div>
        </div>
      `;
    }

    const selected = companies.find((c) => c.id === v2State.selectedOrgCompanyId) || active;
    const isSelectedActive = selected.id === active.id;
    const selectedBranches = selected.branches || [];
    const selectedDepts = selected.departments || [];
    const activeBranches = active.branches || [];
    const activeDepts = active.departments || [];
    const activeMonths = Object.keys(st.payroll_months || {}).length;
    const activeLogo = active.logo_data_url || DEFAULT_APP_ICON;
    const selectedLogo = selected.logo_data_url || DEFAULT_APP_ICON;
    const empCountByBranch = {};
    const empCountByDept = {};
    if (isSelectedActive) {
      emps.forEach((e) => {
        const b = e.branch || ''; empCountByBranch[b] = (empCountByBranch[b] || 0) + 1;
        const d = e.department || ''; empCountByDept[d] = (empCountByDept[d] || 0) + 1;
      });
    }
    const tab = v2State.cmpTab || 'org';

    return `
      <div class="view">
        <div class="company-banner" style="margin-bottom:14px">
          <div class="company-banner-left">
            <div class="company-logo-box"><img id="cmp-banner-logo" src="${esc(activeLogo)}" alt="${esc(active.name)}" /></div>
            <div style="min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:18px">${esc(active.name)}</h2>
                <span class="badge badge-pass">Active Workspace</span>
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:3px">
                ${emps.length} staff · ${activeBranches.length} branch${activeBranches.length === 1 ? '' : 'es'} · ${activeDepts.length} dept${activeDepts.length === 1 ? '' : 's'} · ${activeMonths} payroll month${activeMonths === 1 ? '' : 's'}${active.gstin ? ` · GSTIN ${esc(active.gstin)}` : ''}
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" id="btn-cmp-create-new">+ New Company</button>
          </div>
        </div>

        <div class="card" style="padding:10px 14px;margin-bottom:14px">
          <div class="tab-bar" role="tablist">
            <button type="button" class="tab-btn ${tab === 'org' ? 'active' : ''}" data-cmp-tab="org">Companies &amp; Branches (${companies.length})</button>
            <button type="button" class="tab-btn ${tab === 'profile' ? 'active' : ''}" data-cmp-tab="profile">Company Profile &amp; Logo</button>
            <button type="button" class="tab-btn ${tab === 'transfer' ? 'active' : ''}" data-cmp-tab="transfer">Data Export &amp; Import</button>
          </div>
        </div>

        ${tab === 'org' ? `
          <div class="org-master-detail">
            <div class="card" style="padding:14px">
              <div class="toolbar" style="margin-bottom:10px">
                <div>
                  <h3 style="margin:0;font-size:14.5px">Companies (${companies.length})</h3>
                  <p class="sub" style="margin:2px 0 0;font-size:11.5px">Select a company to manage its branches, or switch active workspace.</p>
                </div>
              </div>
              <div class="org-company-list">
                ${companies.map((c) => {
                  const stInfo = statsMap[c.id] || {
                    employees_count: c.id === active.id ? emps.length : 0,
                    branches_count: (c.branches || []).length,
                    payroll_months_count: c.id === active.id ? activeMonths : 0
                  };
                  const isAct = c.id === active.id;
                  const isSel = c.id === selected.id;
                  return `
                    <div class="org-company-item ${isSel ? 'selected' : ''} ${isAct ? 'is-active-ws' : ''}" data-org-select="${esc(c.id)}">
                      <div class="company-logo-box" style="width:40px;height:40px;border-radius:9px;flex-shrink:0"><img src="${esc(c.logo_data_url || DEFAULT_APP_ICON)}" alt="${esc(c.name)}" /></div>
                      <div class="org-company-meta">
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <strong style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.name)}</strong>
                          ${isAct ? '<span class="badge badge-pass" style="font-size:10px">Active</span>' : ''}
                        </div>
                        <div style="font-size:11.5px;color:var(--muted);margin-top:2px">
                          ${stInfo.employees_count ?? 0} staff · ${stInfo.branches_count ?? (c.branches || []).length} br · ${stInfo.payroll_months_count ?? 0} mo
                        </div>
                      </div>
                      <div style="display:flex;gap:5px;flex-shrink:0">
                        ${!isAct ? `<button type="button" class="btn btn-primary btn-sm" data-cmp-activate="${esc(c.id)}" title="Switch entire software to this company">Switch</button>` : ''}
                        ${companies.length > 1 ? `<button type="button" class="btn btn-sm" data-cmp-delete="${esc(c.id)}" data-cmp-name="${esc(c.name)}" style="color:var(--risk-ink)" title="Delete company">×</button>` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>

            <div class="card" style="padding:16px">
              <div class="org-detail-head">
                <div style="display:flex;align-items:center;gap:12px;min-width:0">
                  <div class="company-logo-box" style="width:46px;height:46px;border-radius:10px;flex-shrink:0"><img src="${esc(selectedLogo)}" alt="${esc(selected.name)}" /></div>
                  <div style="min-width:0">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <h3 style="margin:0;font-size:16px">${esc(selected.name)}</h3>
                      ${isSelectedActive
                        ? '<span class="badge badge-pass">Active Workspace</span>'
                        : '<span class="badge badge-info">Inactive Workspace</span>'}
                    </div>
                    <div style="font-size:12px;color:var(--muted);margin-top:2px">
                      ${esc([selected.city, selected.state].filter(Boolean).join(', ') || 'India')} · ${selectedBranches.length} Branch${selectedBranches.length === 1 ? '' : 'es'} · ${selectedDepts.length} Department${selectedDepts.length === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  ${!isSelectedActive ? `<button type="button" class="btn btn-sm" data-cmp-activate="${esc(selected.id)}">Switch to This Company</button>` : ''}
                  <button type="button" class="btn btn-primary btn-sm" id="btn-br-add-selected">+ Add Branch</button>
                </div>
              </div>

              <div class="table-wrap" style="margin-top:12px">
                <table class="responsive-table">
                  <thead>
                    <tr>
                      <th>Branch</th>
                      <th>Code</th>
                      <th>Location</th>
                      <th>Shifts (S / Svc)</th>
                      <th class="num">Cap</th>
                      <th class="num">Staff</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${selectedBranches.map((b) => `
                      <tr>
                        <td data-label="Branch">
                          <strong>${esc(b.name)}</strong>
                          ${b.is_hq ? '<span class="badge badge-pass" style="margin-left:6px;font-size:10px">HQ</span>' : ''}
                        </td>
                        <td data-label="Code" class="mono">${esc(b.code || '—')}</td>
                        <td data-label="Location">${esc([b.city, b.state].filter(Boolean).join(', ') || '—')}</td>
                        <td data-label="Shifts" class="mono">${esc(b.sales_time || '09:45')} / ${esc(b.service_time || '10:00')}</td>
                        <td data-label="Cap" class="num">${b.cap_enabled !== false ? `${esc(String(b.extra_work_cap ?? 2))}d` : 'Off'}</td>
                        <td data-label="Staff" class="num">${isSelectedActive ? `<strong>${empCountByBranch[b.name] || 0}</strong>` : '<span class="muted">—</span>'}</td>
                        <td data-label="Actions">
                          <div style="display:flex;gap:6px">
                            <button type="button" class="btn btn-sm" data-br-edit="${esc(b.id)}">Edit</button>
                            ${selectedBranches.length > 1 ? `<button type="button" class="btn btn-sm" data-br-del="${esc(b.id)}" data-br-name="${esc(b.name)}" style="color:var(--risk-ink)">Delete</button>` : ''}
                          </div>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>

              <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
                <div class="toolbar" style="margin-bottom:10px">
                  <div>
                    <h4 style="margin:0;font-size:14.5px">Departments (${selectedDepts.length})</h4>
                    <p class="sub" style="margin:2px 0 0;font-size:11.5px">Linked automatically across Employees, Attendance, Payroll, Increments PIN Mapper &amp; Reports.</p>
                  </div>
                  <button type="button" class="btn btn-primary btn-sm" id="btn-dept-add-selected">+ Add Department</button>
                </div>
                <div class="table-wrap">
                  <table class="responsive-table">
                    <thead>
                      <tr>
                        <th>Department</th>
                        <th>Code</th>
                        <th class="num">Staff</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${selectedDepts.map((d) => `
                        <tr>
                          <td data-label="Department"><strong>${esc(d.name)}</strong></td>
                          <td data-label="Code" class="mono">${esc(d.code || '—')}</td>
                          <td data-label="Staff" class="num">${isSelectedActive ? `<strong>${empCountByDept[d.name] || 0}</strong>` : '<span class="muted">—</span>'}</td>
                          <td data-label="Actions">
                            <div style="display:flex;gap:6px">
                              <button type="button" class="btn btn-sm" data-dept-edit="${esc(d.id)}">Edit</button>
                              ${selectedDepts.length > 1 ? `<button type="button" class="btn btn-sm" data-dept-del="${esc(d.id)}" data-dept-name="${esc(d.name)}" style="color:var(--risk-ink)">Delete</button>` : ''}
                            </div>
                          </td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ` : tab === 'profile' ? `
          <div class="card">
            <div class="toolbar" style="margin-bottom:14px">
              <div>
                <h3 style="margin:0">Profile, Logo &amp; Statutory Details — ${esc(active.name)}</h3>
                <p class="sub" style="margin:2px 0 0">Applied automatically to the sidebar, login gate, and A4 printable payslips for this workspace.</p>
              </div>
              <button type="button" class="btn btn-primary btn-sm" id="btn-cmp-save-profile">Save Company Profile</button>
            </div>

            <div class="logo-upload-row" style="margin-bottom:16px">
              <div class="company-logo-box"><img id="cmp-edit-logo-preview" src="${esc(activeLogo)}" alt="Company Logo" /></div>
              <div style="flex:1;min-width:200px">
                <div style="font-weight:700;font-size:13px">Company Logo</div>
                <div style="font-size:12px;color:var(--muted)">PNG, JPG, WebP, or SVG. Stored cleanly inside <code>data/</code>.</div>
                <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                  <label class="btn btn-sm" style="cursor:pointer">Upload / Change Logo<input id="cmp-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style="display:none" /></label>
                  ${active.logo_data_url ? '<button type="button" class="btn btn-sm" id="btn-cmp-remove-logo">Remove Logo</button>' : ''}
                </div>
              </div>
            </div>

            <h4 style="margin:0 0 10px;font-size:12.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)">Identity &amp; Contact</h4>
            <div class="company-form-grid" style="margin-bottom:18px">
              <div class="field"><label for="cmp-name">Company Name *</label><input id="cmp-name" value="${esc(active.name || '')}" /></div>
              <div class="field"><label for="cmp-legal">Legal / Registered Name</label><input id="cmp-legal" value="${esc(active.legal_name || '')}" /></div>
              <div class="field"><label for="cmp-tagline">Tagline / Subtitle</label><input id="cmp-tagline" value="${esc(active.tagline || '')}" placeholder="Optional company tagline" /></div>
              <div class="field"><label for="cmp-address">Street Address</label><input id="cmp-address" value="${esc(active.address || '')}" placeholder="Building, Street, Area" /></div>
              <div class="field"><label for="cmp-city">City</label><input id="cmp-city" value="${esc(active.city || '')}" /></div>
              <div class="field"><label for="cmp-state">State</label><input id="cmp-state" value="${esc(active.state || 'West Bengal')}" /></div>
              <div class="field"><label for="cmp-pincode">PIN Code</label><input id="cmp-pincode" value="${esc(active.pincode || '')}" /></div>
              <div class="field"><label for="cmp-phone">Phone</label><input id="cmp-phone" value="${esc(active.phone || '')}" /></div>
              <div class="field"><label for="cmp-email">Email</label><input id="cmp-email" type="email" value="${esc(active.email || '')}" /></div>
              <div class="field"><label for="cmp-website">Website</label><input id="cmp-website" value="${esc(active.website || '')}" placeholder="https://..." /></div>
            </div>

            <h4 style="margin:0 0 10px;font-size:12.5px;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)">Statutory Registrations</h4>
            <div class="company-form-grid">
              <div class="field"><label for="cmp-gstin">GSTIN</label><input id="cmp-gstin" value="${esc(active.gstin || '')}" /></div>
              <div class="field"><label for="cmp-pan">Company PAN</label><input id="cmp-pan" value="${esc(active.pan || '')}" /></div>
              <div class="field"><label for="cmp-tan">TAN (TDS)</label><input id="cmp-tan" value="${esc(active.tan || '')}" /></div>
              <div class="field"><label for="cmp-pf">EPFO Establishment Code</label><input id="cmp-pf" value="${esc(active.pf_code || '')}" /></div>
              <div class="field"><label for="cmp-esic">ESIC Employer Code</label><input id="cmp-esic" value="${esc(active.esic_code || '')}" /></div>
              <div class="field"><label for="cmp-pt">Professional Tax Reg. No.</label><input id="cmp-pt" value="${esc(active.pt_reg_no || '')}" /></div>
            </div>
          </div>
        ` : `
          <div class="card" style="border-left:4px solid #0f766e">
            <div class="toolbar" style="margin-bottom:12px">
              <div>
                <h3 style="margin:0">Unified Full Data Export &amp; Import (Device-to-Device Migration)</h3>
                <p class="sub" style="margin:2px 0 0">Packages all companies, isolated workspaces, logos, branches, employees, payroll months, encrypted PII key &amp; accounts into one SHA-256 verified <code>.zip</code> file.</p>
              </div>
              <span class="badge badge-pass">SHA-256 Verified · Cross-OS</span>
            </div>
            <div class="grid-2" style="gap:12px">
              <div style="padding:14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);display:flex;flex-direction:column;justify-content:space-between;gap:12px">
                <div>
                  <strong style="font-size:13.5px">1. Export Full Data Bundle (1 File)</strong>
                  <div style="font-size:12px;color:var(--muted);margin-top:4px">Exports all ${companies.length} company workspace(s), ${activeBranches.length} active branch(es), ${emps.length} active staff, ${activeMonths} payroll month(s), encryption key &amp; user accounts.</div>
                </div>
                <div>
                  <a class="btn btn-primary btn-sm" id="btn-unified-export" href="/api/data-bundle/export" download>Export Full Data Bundle (.zip)</a>
                </div>
              </div>
              <div style="padding:14px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);display:flex;flex-direction:column;justify-content:space-between;gap:12px">
                <div>
                  <strong style="font-size:13.5px">2. Import Full Data Bundle (Restore Setup)</strong>
                  <div style="font-size:12px;color:var(--muted);margin-top:4px">Upload a <code>SimpleHR-FullData-*.zip</code> (or <code>hrms_store.json</code>) from another device. Verifies SHA-256 checksums and creates an automatic safety backup before restoring.</div>
                </div>
                <div>
                  <label class="btn btn-sm" style="cursor:pointer">Choose Data File (.zip / .json)<input id="unified-import-file" type="file" accept=".zip,.json" style="display:none" /></label>
                </div>
              </div>
            </div>
            <div id="unified-import-preview" style="margin-top:10px"></div>
          </div>
        `}
      </div>
    `;
  }

  function openCreateCompanyDrawer() {
    let newLogo = '';
    const body = `
      <form id="drawer-create-cmp-form" style="display:grid;gap:12px;margin-top:12px">
        <div class="logo-upload-row">
          <div class="company-logo-box" style="width:54px;height:54px"><img id="dcmp-logo-img" src="${DEFAULT_APP_ICON}" alt="Logo" /></div>
          <div style="flex:1">
            <div style="font-weight:700;font-size:13px">Company Logo (Optional)</div>
            <div style="display:flex;gap:8px;margin-top:6px">
              <label class="btn btn-sm" style="cursor:pointer">Upload Logo<input id="dcmp-logo-file" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style="display:none" /></label>
              <button type="button" class="btn btn-sm" id="dcmp-logo-clear" style="display:none">Remove</button>
            </div>
          </div>
        </div>
        <div class="company-form-grid-2">
          <div class="field"><label>Company Name *</label><input id="dcmp-name" required placeholder="e.g., Acme Industries Pvt. Ltd." /></div>
          <div class="field"><label>Legal Name</label><input id="dcmp-legal" placeholder="Optional legal entity name" /></div>
          <div class="field"><label>Primary Branch Name *</label><input id="dcmp-branch" required value="Head Office" /></div>
          <div class="field"><label>Branch Code</label><input id="dcmp-bcode" value="HQ" /></div>
          <div class="field"><label>City</label><input id="dcmp-city" placeholder="Kolkata" /></div>
          <div class="field"><label>State</label><input id="dcmp-state" value="West Bengal" /></div>
          <div class="field"><label>Phone</label><input id="dcmp-phone" /></div>
          <div class="field"><label>Email</label><input id="dcmp-email" type="email" /></div>
          <div class="field"><label>GSTIN</label><input id="dcmp-gstin" /></div>
          <div class="field"><label>PF Code</label><input id="dcmp-pf" /></div>
        </div>
        <div class="field"><label>Address</label><input id="dcmp-address" placeholder="Registered Office Address" /></div>
        <div class="field"><label>Departments (comma-separated)</label><input id="dcmp-depts" value="Sales, Service, Back Office" placeholder="Sales, Service, Back Office, Accounts" /></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
          <button type="button" class="btn btn-sm" data-close-drawer="1">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Create Company</button>
        </div>
      </form>
    `;
    window.openDrawer('Create New Company', body, true);
    document.getElementById('dcmp-logo-file').onchange = async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        newLogo = await readLogoFileAsDataUrl(f);
        document.getElementById('dcmp-logo-img').src = newLogo;
        document.getElementById('dcmp-logo-clear').style.display = 'inline-flex';
      } catch (err) { showToast(err.message || 'Logo error'); }
    };
    document.getElementById('dcmp-logo-clear').onclick = () => {
      newLogo = '';
      document.getElementById('dcmp-logo-img').src = DEFAULT_APP_ICON;
      document.getElementById('dcmp-logo-clear').style.display = 'none';
      document.getElementById('dcmp-logo-file').value = '';
    };
    document.getElementById('drawer-create-cmp-form').onsubmit = async (e) => {
      e.preventDefault();
      const deptNames = (document.getElementById('dcmp-depts')?.value || 'Sales, Service, Back Office')
        .split(',').map((s) => s.trim()).filter(Boolean);
      const departments = (deptNames.length ? deptNames : ['Sales', 'Service', 'Back Office']).map((name) => ({ name }));
      const r = await apiFetch('/api/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('dcmp-name').value.trim(),
          legal_name: document.getElementById('dcmp-legal').value.trim(),
          primary_branch_name: document.getElementById('dcmp-branch').value.trim() || 'Head Office',
          primary_branch_code: document.getElementById('dcmp-bcode').value.trim() || 'HQ',
          city: document.getElementById('dcmp-city').value.trim(),
          state: document.getElementById('dcmp-state').value.trim() || 'West Bengal',
          phone: document.getElementById('dcmp-phone').value.trim(),
          email: document.getElementById('dcmp-email').value.trim(),
          gstin: document.getElementById('dcmp-gstin').value.trim(),
          pf_code: document.getElementById('dcmp-pf').value.trim(),
          address: document.getElementById('dcmp-address').value.trim(),
          logo_data_url: newLogo,
          departments
        })
      });
      if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Failed to create company'); return; }
      window.resetCompanyTransientState?.();
      v2State.selectedOrgCompanyId = r.data.company.id;
      window.closeDrawer();
      showToast(`Created & activated ${r.data.company.name} (fresh isolated workspace)`);
      await window.HRMS_LOAD_STORE();
    };
  }

  function openBranchDrawer(company, existingBranch = null) {
    const isEdit = Boolean(existingBranch);
    const b = existingBranch || { name: '', code: '', city: company.city || '', state: company.state || 'West Bengal', address: '', phone: '', sales_time: '09:45', service_time: '10:00', extra_work_cap: 2, cap_enabled: true, is_hq: false };
    const body = `
      <form id="drawer-branch-form" style="display:grid;gap:12px;margin-top:12px">
        <div class="company-form-grid-2">
          <div class="field"><label>Branch Name *</label><input id="dbr-name" required value="${esc(b.name || '')}" placeholder="e.g., Branch A / North Office" /></div>
          <div class="field"><label>Branch Code</label><input id="dbr-code" value="${esc(b.code || '')}" placeholder="e.g., HLD" /></div>
          <div class="field"><label>City</label><input id="dbr-city" value="${esc(b.city || '')}" /></div>
          <div class="field"><label>State</label><input id="dbr-state" value="${esc(b.state || 'West Bengal')}" /></div>
          <div class="field"><label>Sales Shift Start</label><input id="dbr-sales" value="${esc(b.sales_time || '09:45')}" placeholder="09:45" /></div>
          <div class="field"><label>Service Shift Start</label><input id="dbr-service" value="${esc(b.service_time || '10:00')}" placeholder="10:00" /></div>
          <div class="field"><label>Extra Work Cap (Days)</label><input id="dbr-cap" type="number" min="0" step="1" value="${Number(b.extra_work_cap ?? 2)}" /></div>
          <div class="field"><label>Phone</label><input id="dbr-phone" value="${esc(b.phone || '')}" /></div>
        </div>
        <div class="field"><label>Branch Address</label><input id="dbr-address" value="${esc(b.address || '')}" /></div>
        <div style="display:flex;gap:18px;flex-wrap:wrap">
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px"><input id="dbr-hq" type="checkbox" ${b.is_hq ? 'checked' : ''} /> Set as Head Office (HQ)</label>
          <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px"><input id="dbr-cap-en" type="checkbox" ${b.cap_enabled !== false ? 'checked' : ''} /> Enforce Extra Work Cap</label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
          <button type="button" class="btn btn-sm" data-close-drawer="1">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'Save Branch' : 'Add Branch'}</button>
        </div>
      </form>
    `;
    window.openDrawer(isEdit ? `Edit Branch — ${b.name}` : `Add Branch to ${company.name}`, body, false);
    document.getElementById('drawer-branch-form').onsubmit = async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById('dbr-name').value.trim(),
        code: document.getElementById('dbr-code').value.trim(),
        city: document.getElementById('dbr-city').value.trim(),
        state: document.getElementById('dbr-state').value.trim(),
        sales_time: document.getElementById('dbr-sales').value.trim() || '09:45',
        service_time: document.getElementById('dbr-service').value.trim() || '10:00',
        extra_work_cap: Number(document.getElementById('dbr-cap').value || 0),
        cap_enabled: document.getElementById('dbr-cap-en').checked,
        phone: document.getElementById('dbr-phone').value.trim(),
        address: document.getElementById('dbr-address').value.trim(),
        is_hq: document.getElementById('dbr-hq').checked
      };
      const url = isEdit
        ? `/api/companies/${encodeURIComponent(company.id)}/branches/${encodeURIComponent(b.id)}`
        : `/api/companies/${encodeURIComponent(company.id)}/branches`;
      const r = await apiFetch(url, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Branch save failed'); return; }
      window.closeDrawer();
      showToast(isEdit ? `Updated branch ${r.data.branch.name}` : `Added branch ${r.data.branch.name}`);
      await window.HRMS_LOAD_STORE();
    };
  }

  function openDepartmentDrawer(company, existingDept = null) {
    const isEdit = Boolean(existingDept);
    const d = existingDept || { name: '', code: '' };
    const body = `
      <form id="drawer-dept-form" style="display:grid;gap:12px;margin-top:12px">
        <div class="company-form-grid-2">
          <div class="field"><label>Department Name *</label><input id="ddept-name" required value="${esc(d.name || '')}" placeholder="e.g., Accounts / Operations / HR" /></div>
          <div class="field"><label>Department Code</label><input id="ddept-code" value="${esc(d.code || '')}" placeholder="e.g., ACC" /></div>
        </div>
        <p class="sub" style="margin:0;font-size:12px">Renaming a department automatically updates all linked employees in the active company.</p>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">
          <button type="button" class="btn btn-sm" data-close-drawer="1">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'Save Department' : 'Add Department'}</button>
        </div>
      </form>
    `;
    window.openDrawer(isEdit ? `Edit Department — ${d.name}` : `Add Department to ${company.name}`, body, false);
    document.getElementById('drawer-dept-form').onsubmit = async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById('ddept-name').value.trim(),
        code: document.getElementById('ddept-code').value.trim()
      };
      const url = isEdit
        ? `/api/companies/${encodeURIComponent(company.id)}/departments/${encodeURIComponent(d.id)}`
        : `/api/companies/${encodeURIComponent(company.id)}/departments`;
      const r = await apiFetch(url, { method: isEdit ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Department save failed'); return; }
      window.closeDrawer();
      showToast(isEdit ? `Updated department ${r.data.department.name}` : `Added department ${r.data.department.name}`);
      await window.HRMS_LOAD_STORE();
    };
  }

  function bindCompanyEvents() {
    const st = window.state?.store || {};
    const companies = st.companies || [];
    const active = getActiveCompanyClient();
    const selected = companies.find((c) => c.id === v2State.selectedOrgCompanyId) || active;

    document.querySelectorAll('[data-cmp-tab]').forEach((btn) => {
      btn.onclick = () => {
        v2State.cmpTab = btn.dataset.cmpTab;
        window.render();
      };
    });

    document.querySelectorAll('[data-org-select]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest('button')) return;
        v2State.selectedOrgCompanyId = el.dataset.orgSelect;
        window.render();
      };
    });

    const uniImp = document.getElementById('unified-import-file');
    if (uniImp) {
      uniImp.onchange = (e) => {
        const f = e.target.files?.[0];
        if (f) handleUnifiedBundleFile(f, 'unified-import-preview', { isOnboarding: false });
        e.target.value = '';
      };
    }

    const createBtn = document.getElementById('btn-cmp-create-new');
    if (createBtn) createBtn.onclick = () => openCreateCompanyDrawer();

    const addBrSel = document.getElementById('btn-br-add-selected');
    if (addBrSel && selected) addBrSel.onclick = () => openBranchDrawer(selected, null);

    const addDeptSel = document.getElementById('btn-dept-add-selected');
    if (addDeptSel && selected) addDeptSel.onclick = () => openDepartmentDrawer(selected, null);

    const logoFile = document.getElementById('cmp-logo-file');
    if (logoFile && active) {
      logoFile.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          const dataUrl = await readLogoFileAsDataUrl(f);
          const r = await apiFetch(`/api/companies/${encodeURIComponent(active.id)}`, {
            method: 'PUT',
            body: JSON.stringify({ logo_data_url: dataUrl })
          });
          if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Logo save failed'); return; }
          showToast('Company logo updated!');
          await window.HRMS_LOAD_STORE();
        } catch (err) { showToast(err.message || 'Logo upload failed'); }
      };
    }

    const rmLogoBtn = document.getElementById('btn-cmp-remove-logo');
    if (rmLogoBtn && active) {
      rmLogoBtn.onclick = async () => {
        const r = await apiFetch(`/api/companies/${encodeURIComponent(active.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ logo_data_url: '' })
        });
        if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Failed to remove logo'); return; }
        showToast('Company logo removed');
        await window.HRMS_LOAD_STORE();
      };
    }

    const saveProfBtn = document.getElementById('btn-cmp-save-profile');
    if (saveProfBtn && active) {
      saveProfBtn.onclick = async () => {
        const r = await apiFetch(`/api/companies/${encodeURIComponent(active.id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: document.getElementById('cmp-name').value.trim(),
            legal_name: document.getElementById('cmp-legal').value.trim(),
            tagline: document.getElementById('cmp-tagline').value.trim(),
            address: document.getElementById('cmp-address').value.trim(),
            city: document.getElementById('cmp-city').value.trim(),
            state: document.getElementById('cmp-state').value.trim(),
            pincode: document.getElementById('cmp-pincode').value.trim(),
            phone: document.getElementById('cmp-phone').value.trim(),
            email: document.getElementById('cmp-email').value.trim(),
            website: document.getElementById('cmp-website').value.trim(),
            gstin: document.getElementById('cmp-gstin').value.trim(),
            pan: document.getElementById('cmp-pan').value.trim(),
            tan: document.getElementById('cmp-tan').value.trim(),
            pf_code: document.getElementById('cmp-pf').value.trim(),
            esic_code: document.getElementById('cmp-esic').value.trim(),
            pt_reg_no: document.getElementById('cmp-pt').value.trim()
          })
        });
        if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Failed to save company profile'); return; }
        showToast(`Saved ${r.data.company.name} profile`);
        await window.HRMS_LOAD_STORE();
      };
    }

    document.querySelectorAll('[data-br-edit]').forEach((btn) => {
      btn.onclick = () => {
        if (!selected) return;
        const br = (selected.branches || []).find((x) => x.id === btn.dataset.brEdit);
        if (br) openBranchDrawer(selected, br);
      };
    });

    document.querySelectorAll('[data-br-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (!selected) return;
        if (!(await window.uiConfirm(`Delete branch "${btn.dataset.brName}" from ${selected.name}?`, { title: 'Delete Branch', confirmText: 'Delete Branch', danger: true }))) return;
        const r = await apiFetch(`/api/companies/${encodeURIComponent(selected.id)}/branches/${encodeURIComponent(btn.dataset.brDel)}`, { method: 'DELETE' });
        if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Could not delete branch'); return; }
        showToast(`Deleted branch ${btn.dataset.brName}`);
        await window.HRMS_LOAD_STORE();
      };
    });

    document.querySelectorAll('[data-dept-edit]').forEach((btn) => {
      btn.onclick = () => {
        if (!selected) return;
        const dept = (selected.departments || []).find((x) => x.id === btn.dataset.deptEdit);
        if (dept) openDepartmentDrawer(selected, dept);
      };
    });

    document.querySelectorAll('[data-dept-del]').forEach((btn) => {
      btn.onclick = async () => {
        if (!selected) return;
        if (!(await window.uiConfirm(`Delete department "${btn.dataset.deptName}" from ${selected.name}?`, { title: 'Delete Department', confirmText: 'Delete Department', danger: true }))) return;
        const r = await apiFetch(`/api/companies/${encodeURIComponent(selected.id)}/departments/${encodeURIComponent(btn.dataset.deptDel)}`, { method: 'DELETE' });
        if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Could not delete department'); return; }
        showToast(`Deleted department ${btn.dataset.deptName}`);
        await window.HRMS_LOAD_STORE();
      };
    });

    document.querySelectorAll('[data-cmp-activate]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        switchActiveCompany(btn.dataset.cmpActivate);
      };
    });

    document.querySelectorAll('[data-cmp-delete]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        if (!(await window.uiConfirm(`Delete company "${btn.dataset.cmpName}" and its isolated workspace?`, { title: 'Delete Company Workspace', confirmText: 'Delete Company', danger: true }))) return;
        const delId = btn.dataset.cmpDelete;
        const r = await apiFetch(`/api/companies/${encodeURIComponent(delId)}`, { method: 'DELETE' });
        if (!r.ok || !r.data.ok) { showToast(r.data.error || 'Delete failed'); return; }
        if (v2State.selectedOrgCompanyId === delId) v2State.selectedOrgCompanyId = null;
        window.resetCompanyTransientState?.();
        showToast(`Deleted company ${btn.dataset.cmpName}`);
        await window.HRMS_LOAD_STORE();
      };
    });
  }

  // =========================================================================
  // v2.12 REPORTS STUDIO — 8 Reports, Custom Column Picker, Excel/PDF/CSV/JSON
  // =========================================================================
  const REP_STORAGE_KEY = 'simplehr_rep_cols_v1';
  const REP_ICONS = {
    payroll_register: '₹',
    bank_payout: '🏦',
    employee_master: '👥',
    statutory_register: '⚖️',
    attendance_monthly: '📅',
    leave_register: '🌿',
    increments_yoy: '📈',
    branch_cost_summary: '🏢'
  };

  const REP_ORIG_CTC_MIGRATED_KEY = 'simplehr_rep_cols_orig_ctc_v1';

  function loadSavedRepColumns() {
    try {
      const raw = localStorage.getItem(REP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.payroll_register) && !parsed.payroll_register.includes('original_ctc') && !localStorage.getItem(REP_ORIG_CTC_MIGRATED_KEY)) {
            const cols = [...parsed.payroll_register];
            const idx = cols.indexOf('earned_gross');
            if (idx >= 0) cols.splice(idx, 0, 'original_ctc');
            else cols.push('original_ctc');
            parsed.payroll_register = cols;
            localStorage.setItem(REP_STORAGE_KEY, JSON.stringify(parsed));
            localStorage.setItem(REP_ORIG_CTC_MIGRATED_KEY, '1');
          }
          return parsed;
        }
      }
    } catch (colErr) {
      console.warn('[SimpleHR] Unable to read saved report columns:', colErr.message);
    }
    return {};
  }

  function persistRepColumns(reportId, cols) {
    v2State.repColumns[reportId] = [...cols];
    try {
      const all = loadSavedRepColumns();
      all[reportId] = [...cols];
      localStorage.setItem(REP_STORAGE_KEY, JSON.stringify(all));
    } catch (colErr) {
      console.warn('[SimpleHR] Unable to persist report columns:', colErr.message);
    }
  }

  function getActiveReportDef() {
    const reports = v2State.repCatalog?.reports || [];
    return reports.find((r) => r.id === v2State.repSelectedId) || reports[0] || null;
  }

  function getSelectedColumnsFor(rep) {
    if (!rep) return [];
    const validKeys = new Set(rep.columns.map((c) => c.key));
    const saved = v2State.repColumns[rep.id];
    if (Array.isArray(saved) && saved.length) {
      const cleaned = saved.filter((k) => validKeys.has(k));
      if (cleaned.length) return cleaned;
    }
    const defaults = rep.columns.filter((c) => c.default).map((c) => c.key);
    return defaults.length ? defaults : rep.columns.slice(0, 6).map((c) => c.key);
  }

  async function loadReportsCatalogAndPreview() {
    v2State.repLoading = true;
    const savedMap = loadSavedRepColumns();
    v2State.repColumns = { ...savedMap, ...v2State.repColumns };
    const r = await apiFetch('/api/reports/catalog');
    if (r.ok && r.data.ok) {
      v2State.repCatalog = r.data;
      v2State.repCanUnmask = Boolean(r.data.can_unmask_pii);
      v2State.repFilters.month = (window.state?.selectedMonth && /^\d{4}-\d{2}$/.test(window.state.selectedMonth))
        ? window.state.selectedMonth
        : (r.data.latest_month || '');
      if (!v2State.repFilters.fromMonth) v2State.repFilters.fromMonth = r.data.months?.[0] || v2State.repFilters.month || '';
      if (!v2State.repFilters.toMonth) v2State.repFilters.toMonth = v2State.repFilters.month || r.data.latest_month || '';
      if (v2State.repFilters.fy === 'ALL' && r.data.latest_fy) {
        v2State.repFilters.fy = r.data.latest_fy;
      }
      const rep = getActiveReportDef();
      if (rep && !v2State.repColumns[rep.id]) {
        v2State.repColumns[rep.id] = getSelectedColumnsFor(rep);
      }
    }
    await fetchReportPreview(false);
  }

  async function fetchReportPreview(rerender = true) {
    const rep = getActiveReportDef();
    if (!rep) {
      v2State.repLoading = false;
      if (rerender) window.render();
      return;
    }
    v2State.repLoading = true;
    if (rerender) window.render();
    const cols = getSelectedColumnsFor(rep);
    const f = v2State.repFilters;
    const activeMonth = (window.state?.selectedMonth && /^\d{4}-\d{2}$/.test(window.state.selectedMonth)) ? window.state.selectedMonth : f.month;
    f.month = activeMonth;
    const payload = {
      report_id: rep.id,
      columns: cols,
      filters: {
        period_mode: f.periodMode || 'active_month',
        month: activeMonth,
        from_month: f.fromMonth,
        to_month: f.toMonth,
        fy: f.fy,
        branch: f.branch,
        department: f.department,
        status: f.status,
        search: f.search
      },
      sort_by: f.sortBy,
      sort_dir: f.sortDir,
      unmask_pii: f.unmaskPii,
      limit: 120
    };
    const r = await apiFetch('/api/reports/preview', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    v2State.repLoading = false;
    if (r.ok && r.data.ok) {
      v2State.repPreview = r.data;
    } else {
      showToast(r.data?.error || 'Could not load report preview');
    }
    if (rerender) window.render();
  }

  async function downloadCustomReport(format) {
    const rep = getActiveReportDef();
    if (!rep) return;
    const cols = getSelectedColumnsFor(rep);
    if (!cols.length) {
      showToast('Select at least 1 column to export');
      return;
    }
    v2State.repExporting = format;
    window.UI_LOADER?.start();
    window.render();
    try {
      const f = v2State.repFilters;
      const activeMonth = (window.state?.selectedMonth && /^\d{4}-\d{2}$/.test(window.state.selectedMonth)) ? window.state.selectedMonth : f.month;
      const res = await fetch('/api/reports/export', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': v2State.csrfToken || ''
        },
        body: JSON.stringify({
          report_id: rep.id,
          format,
          columns: cols,
          filters: {
            period_mode: f.periodMode || 'active_month',
            month: activeMonth,
            from_month: f.fromMonth,
            to_month: f.toMonth,
            fy: f.fy,
            branch: f.branch,
            department: f.department,
            status: f.status,
            search: f.search
          },
          sort_by: f.sortBy,
          sort_dir: f.sortDir,
          include_totals: f.includeTotals,
          unmask_pii: f.unmaskPii
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Export failed' }));
        showToast(err.error || 'Export failed');
      } else {
        const blob = await res.blob();
        const cd = res.headers.get('Content-Disposition') || '';
        const m = cd.match(/filename="([^"]+)"/);
        const filename = m ? m[1] : `SimpleHR_${rep.id}.${format}`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast(`Downloaded ${filename} (${cols.length} columns)`);
      }
    } catch (e) {
      showToast('Export failed: ' + (e.message || 'Network error'));
    } finally {
      v2State.repExporting = '';
      window.UI_LOADER?.done();
      window.render();
    }
  }

  function formatRepCell(val, col) {
    if (val === null || val === undefined || val === '') return '<span class="muted">—</span>';
    if (col.type === 'money') return fmtINR(Number(val) || 0);
    if (col.type === 'number') {
      const n = Number(val);
      if (!Number.isFinite(n)) return esc(String(val));
      return Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toFixed(1);
    }
    if (col.type === 'badge' || col.key === 'status' || col.key === 'payment_status' || col.key === 'pf_enabled' || col.key === 'esi_enabled') {
      const s = String(val);
      const cls = /active|paid|yes|valid|approved/i.test(s) ? 'rep-pill-ok' : /pending|notice|check/i.test(s) ? 'rep-pill-warn' : 'rep-pill-muted';
      return `<span class="rep-pill ${cls}">${esc(s)}</span>`;
    }
    return esc(String(val));
  }

  function renderReportsView() {
    const cat = v2State.repCatalog;
    if (!cat) {
      return window.UI_LOADER?.renderSkeleton
        ? window.UI_LOADER.renderSkeleton('Preparing Reports Studio…', 'Loading all 8 customizable report templates and live company data.')
        : '<div class="card" style="padding:28px;text-align:center">Preparing Reports Studio…</div>';
    }
    const reports = cat.reports || [];
    const rep = getActiveReportDef();
    const selCols = getSelectedColumnsFor(rep);
    const selSet = new Set(selCols);
    const f = v2State.repFilters;
    const prev = v2State.repPreview;
    const accent = rep?.color || 'emerald';

    const groups = [];
    const groupMap = new Map();
    for (const c of (rep?.columns || [])) {
      const g = c.group || 'General';
      if (!groupMap.has(g)) {
        groupMap.set(g, []);
        groups.push(g);
      }
      groupMap.get(g).push(c);
    }
    const colByKey = new Map((rep?.columns || []).map((c) => [c.key, c]));
    const expBusy = v2State.repExporting;

    return `
      <div class="rep-shell">
        <div class="rep-hero rep-accent-${esc(accent)}">
          <div class="rep-hero-top">
            <div>
              <div class="rep-hero-eyebrow">
                <span class="rep-eyebrow-pill">Reports Studio · v3.7 Final</span>
                <span class="rep-eyebrow-company">${esc(cat.company_name || 'Active Company')}</span>
                ${prev?.period_label ? `<span class="rep-eyebrow-period">${esc(prev.period_label)}</span>` : ''}
                ${rep?.id !== 'employee_master' ? `<span class="rep-period-badge">${f.periodMode === 'active_month' ? 'Synced to Sidebar' : `${(prev?.months_included || []).length} mo matched`}</span>` : ''}
              </div>
              <h2 class="rep-hero-title">Custom Reports &amp; Instant Export Center</h2>
              <p class="rep-hero-sub">Pick any report below, toggle &amp; reorder the exact columns you want, preview live numbers, and download in Excel, PDF, CSV, or JSON.</p>
            </div>
            <div class="rep-hero-exports">
              <button type="button" class="rep-exp-btn rep-exp-xlsx" data-rep-export="xlsx" ${expBusy ? 'disabled' : ''}>${expBusy === 'xlsx' ? 'Exporting…' : '⬇ Excel (.xlsx)'}</button>
              <button type="button" class="rep-exp-btn rep-exp-pdf" data-rep-export="pdf" ${expBusy ? 'disabled' : ''}>${expBusy === 'pdf' ? 'Building PDF…' : '⬇ PDF Report'}</button>
              <button type="button" class="rep-exp-btn rep-exp-csv" data-rep-export="csv" ${expBusy ? 'disabled' : ''}>${expBusy === 'csv' ? 'Exporting…' : '⬇ CSV'}</button>
              <button type="button" class="rep-exp-btn rep-exp-json" data-rep-export="json" ${expBusy ? 'disabled' : ''}>${expBusy === 'json' ? 'Exporting…' : '⬇ JSON'}</button>
            </div>
          </div>
          <div class="rep-steps-strip">
            <div class="rep-step"><span class="rep-step-num">1</span><span>Choose Report Type (8 ready templates)</span></div>
            <div class="rep-step"><span class="rep-step-num">2</span><span>Pick &amp; Reorder Columns + Filter Data</span></div>
            <div class="rep-step"><span class="rep-step-num">3</span><span>Verify Live Preview &amp; Export in 1 Click</span></div>
          </div>
        </div>

        <div class="rep-section-head">
          <div>
            <div class="rep-section-title">1. Choose a Report</div>
            <div class="rep-section-sub">Click any card to switch reports — your custom column picks are remembered automatically for each report.</div>
          </div>
          <span class="badge badge-info">${reports.length} Enterprise Templates</span>
        </div>
        <div class="rep-gallery">
          ${reports.map((r) => {
            const active = r.id === rep?.id;
            const pickedCount = getSelectedColumnsFor(r).length;
            return `
              <button type="button" class="rep-card rep-card-${esc(r.color || 'emerald')} ${active ? 'active' : ''}" data-rep-select="${esc(r.id)}">
                <div class="rep-card-top">
                  <span class="rep-card-icon">${REP_ICONS[r.id] || '📊'}</span>
                  <span class="rep-card-cat">${esc(r.category)}</span>
                  ${active ? '<span class="rep-card-active-dot">Active</span>' : ''}
                </div>
                <div class="rep-card-title">${esc(r.title)}</div>
                <div class="rep-card-desc">${esc(r.description)}</div>
                <div class="rep-card-meta">
                  <span>${pickedCount}/${r.columns.length} cols selected</span>
                  ${r.has_pii ? '<span class="rep-pii-tag">PII Protected</span>' : ''}
                </div>
              </button>
            `;
          }).join('')}
        </div>

        <div class="rep-builder-card">
          <div class="rep-builder-head">
            <div>
              <div class="rep-section-title">2. Filter &amp; Customize Columns — ${esc(rep?.title || '')}</div>
              <div class="rep-section-sub">Only the checked columns below will be included in your Preview, Excel, PDF, CSV, and JSON downloads.</div>
            </div>
            <div class="rep-col-presets">
              <span class="rep-col-counter"><strong>${selCols.length}</strong> / ${rep?.columns?.length || 0} columns selected</span>
              <button type="button" class="btn btn-sm" id="rep-preset-rec">Recommended</button>
              <button type="button" class="btn btn-sm" id="rep-preset-all">Select All</button>
              <button type="button" class="btn btn-sm" id="rep-preset-key">Key 6 Only</button>
            </div>
          </div>

          <div class="rep-filters-bar">
            ${rep?.id !== 'employee_master' ? `
              <label class="rep-filter-field">
                <span>Report Period Scope</span>
                <select id="rep-f-period-mode">
                  ${(cat.period_modes || [
                    { id: 'active_month', label: 'Active Month (Synced)' },
                    { id: 'fy', label: 'Full Financial Year (Apr–Mar)' },
                    { id: 'last_1y', label: 'Bulk 1 Year (12 Months)' },
                    { id: 'last_2y', label: 'Bulk 2 Years (24 Months)' },
                    { id: 'last_3y', label: 'Bulk 3 Years (36 Months)' },
                    { id: 'last_4y', label: 'Bulk 4 Years (48 Months)' },
                    { id: 'last_5y', label: 'Bulk 5 Years (60 Months)' },
                    { id: 'all_time', label: 'All-Time History' },
                    { id: 'custom_range', label: 'Custom Month Range' }
                  ]).map((pm) => `<option value="${esc(pm.id)}" ${(f.periodMode || 'active_month') === pm.id ? 'selected' : ''}>${esc(pm.label)}</option>`).join('')}
                </select>
              </label>
            ` : ''}
            ${rep?.id !== 'employee_master' && (f.periodMode || 'active_month') === 'active_month' ? `
              <label class="rep-filter-field">
                <span>Active Month</span>
                <select id="rep-f-month">
                  ${(() => {
                    const opts = [...new Set([...(cat.months || []), f.month].filter(Boolean))].sort();
                    return opts.length ? opts.map((m) => `<option value="${esc(m)}" ${m === f.month ? 'selected' : ''}>${esc(m)}${(cat.months || []).includes(m) ? '' : ' (Not init)'}</option>`).join('') : '<option value="">No runs yet</option>';
                  })()}
                </select>
              </label>
            ` : ''}
            ${rep?.id !== 'employee_master' && f.periodMode === 'fy' ? `
              <label class="rep-filter-field">
                <span>Financial Year</span>
                <select id="rep-f-fy">
                  <option value="ALL" ${f.fy === 'ALL' ? 'selected' : ''}>All Financial Years</option>
                  ${(cat.fys || []).map((fy) => `<option value="${esc(fy)}" ${fy === f.fy ? 'selected' : ''}>${esc(fy)}</option>`).join('')}
                </select>
              </label>
            ` : ''}
            ${rep?.id !== 'employee_master' && f.periodMode === 'custom_range' ? `
              <label class="rep-filter-field rep-filter-sm">
                <span>From Month</span>
                <input type="month" id="rep-f-from" value="${esc(f.fromMonth || '')}" />
              </label>
              <label class="rep-filter-field rep-filter-sm">
                <span>To Month</span>
                <input type="month" id="rep-f-to" value="${esc(f.toMonth || '')}" />
              </label>
            ` : ''}
            <label class="rep-filter-field">
              <span>Branch</span>
              <select id="rep-f-branch">
                <option value="ALL" ${f.branch === 'ALL' ? 'selected' : ''}>All Branches</option>
                ${(cat.branches || []).map((b) => `<option value="${esc(b)}" ${b === f.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
              </select>
            </label>
            <label class="rep-filter-field">
              <span>Department</span>
              <select id="rep-f-dept">
                <option value="ALL" ${f.department === 'ALL' ? 'selected' : ''}>All Departments</option>
                ${(cat.departments || []).map((d) => `<option value="${esc(d)}" ${d === f.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </label>
            ${rep?.id === 'employee_master' ? `
              <label class="rep-filter-field">
                <span>Staff Status</span>
                <select id="rep-f-status">
                  <option value="ALL" ${f.status === 'ALL' ? 'selected' : ''}>All Statuses</option>
                  <option value="active" ${f.status === 'active' ? 'selected' : ''}>Active Only</option>
                  <option value="notice" ${f.status === 'notice' ? 'selected' : ''}>On Notice</option>
                  <option value="exited" ${f.status === 'exited' ? 'selected' : ''}>Exited</option>
                </select>
              </label>
            ` : (rep?.id === 'payroll_register' || rep?.id === 'bank_payout') ? `
              <label class="rep-filter-field">
                <span>Pay Status</span>
                <select id="rep-f-status">
                  <option value="ALL" ${f.status === 'ALL' ? 'selected' : ''}>All Pay Statuses</option>
                  <option value="paid" ${f.status === 'paid' ? 'selected' : ''}>Paid Only</option>
                  <option value="pending" ${f.status === 'pending' ? 'selected' : ''}>Pending Only</option>
                  <option value="hold" ${f.status === 'hold' ? 'selected' : ''}>On Hold</option>
                </select>
              </label>
            ` : ''}
            <label class="rep-filter-field">
              <span>Sort By</span>
              <select id="rep-f-sort">
                <option value="" ${!f.sortBy ? 'selected' : ''}>Default Order</option>
                ${selCols.map((k) => {
                  const c = colByKey.get(k);
                  return c ? `<option value="${esc(c.key)}" ${f.sortBy === c.key ? 'selected' : ''}>${esc(c.label)}</option>` : '';
                }).join('')}
              </select>
            </label>
            <label class="rep-filter-field rep-filter-sm">
              <span>Direction</span>
              <select id="rep-f-dir">
                <option value="asc" ${f.sortDir === 'asc' ? 'selected' : ''}>A → Z / Low→High</option>
                <option value="desc" ${f.sortDir === 'desc' ? 'selected' : ''}>Z → A / High→Low</option>
              </select>
            </label>
            <label class="rep-filter-field rep-filter-search">
              <span>Quick Search</span>
              <input type="text" id="rep-f-search" value="${esc(f.search || '')}" placeholder="Filter by name, ID, branch, bank…" />
            </label>
          </div>

          <div class="rep-options-row">
            <label class="rep-toggle-check">
              <input type="checkbox" id="rep-opt-totals" ${f.includeTotals ? 'checked' : ''} />
              <span>Include Totals Summary Row in Preview, Excel, PDF &amp; CSV</span>
            </label>
            ${rep?.has_pii ? `
              <label class="rep-toggle-check ${v2State.repCanUnmask ? '' : 'rep-disabled-opt'}">
                <input type="checkbox" id="rep-opt-pii" ${f.unmaskPii && v2State.repCanUnmask ? 'checked' : ''} ${v2State.repCanUnmask ? '' : 'disabled'} />
                <span>${v2State.repCanUnmask ? 'Show Unmasked Bank Account / PAN / Aadhaar (Admin)' : 'PII Masked Automatically (Admin role required to unmask)'}</span>
              </label>
            ` : ''}
            <button type="button" class="btn btn-sm" id="rep-btn-reset-filters" style="margin-left:auto">Reset Filters</button>
          </div>

          <div class="rep-order-box">
            <div class="rep-order-label">Selected Column Order (drag &amp; drop to reorder · left → right in your downloaded file):</div>
            <div class="rep-selected-chips" id="rep-selected-chips">
              ${selCols.map((k, idx) => {
                const c = colByKey.get(k);
                if (!c) return '';
                return `
                  <span class="rep-chip" draggable="true" data-rep-col-key="${esc(k)}" title="Drag to reorder column">
                    <span class="rep-chip-grip" aria-hidden="true">⋮⋮</span>
                    <span class="rep-chip-idx">${idx + 1}</span>
                    <span class="rep-chip-name">${esc(c.label)}</span>
                    <button type="button" class="rep-chip-btn" draggable="false" data-rep-move="${esc(k)}" data-dir="-1" title="Move Left" ${idx === 0 ? 'disabled' : ''}>←</button>
                    <button type="button" class="rep-chip-btn" draggable="false" data-rep-move="${esc(k)}" data-dir="1" title="Move Right" ${idx === selCols.length - 1 ? 'disabled' : ''}>→</button>
                    <button type="button" class="rep-chip-btn rep-chip-rm" draggable="false" data-rep-toggle="${esc(k)}" title="Remove Column" ${selCols.length <= 1 ? 'disabled' : ''}>×</button>
                  </span>
                `;
              }).join('')}
            </div>
          </div>

          <div class="rep-col-groups">
            ${groups.map((g) => {
              const gCols = groupMap.get(g) || [];
              const gSelected = gCols.filter((c) => selSet.has(c.key)).length;
              return `
                <div class="rep-col-group">
                  <div class="rep-col-group-head">
                    <span class="rep-col-group-name">${esc(g)}</span>
                    <span class="rep-col-group-count">${gSelected}/${gCols.length}</span>
                  </div>
                  <div class="rep-col-pills">
                    ${gCols.map((c) => {
                      const on = selSet.has(c.key);
                      return `
                        <button type="button" class="rep-col-pill ${on ? 'selected' : ''}" data-rep-toggle="${esc(c.key)}">
                          <span class="rep-col-check">${on ? '✓' : '+'}</span>
                          <span>${esc(c.label)}</span>
                          ${c.pii ? '<span class="rep-col-pii">PII</span>' : ''}
                        </button>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div class="rep-preview-card">
          <div class="rep-preview-head">
            <div>
              <div class="rep-section-title">3. Live Report Preview</div>
              <div class="rep-section-sub">
                ${prev ? `Showing <strong>${prev.preview_count}</strong> of <strong>${prev.row_count}</strong> matching row${prev.row_count === 1 ? '' : 's'} · <strong>${(prev.columns || []).length}</strong> custom columns · Exports always include 100% of matching rows.` : 'Loading live data…'}
              </div>
            </div>
            <div class="rep-preview-actions">
              <button type="button" class="rep-exp-btn rep-exp-xlsx" data-rep-export="xlsx" ${expBusy ? 'disabled' : ''}>⬇ Excel (.xlsx)</button>
              <button type="button" class="rep-exp-btn rep-exp-pdf" data-rep-export="pdf" ${expBusy ? 'disabled' : ''}>⬇ PDF</button>
              <button type="button" class="rep-exp-btn rep-exp-csv" data-rep-export="csv" ${expBusy ? 'disabled' : ''}>⬇ CSV</button>
              <button type="button" class="rep-exp-btn rep-exp-json" data-rep-export="json" ${expBusy ? 'disabled' : ''}>⬇ JSON</button>
            </div>
          </div>

          ${(prev?.kpis || []).length ? `
            <div class="rep-kpi-grid">
              ${prev.kpis.map((k, i) => `
                <div class="rep-kpi-card rep-kpi-tone-${i % 4}">
                  <div class="rep-kpi-label">${esc(k.label)}</div>
                  <div class="rep-kpi-val">${k.type === 'money' ? fmtINR(k.value) : Number(k.value || 0).toLocaleString('en-IN')}</div>
                </div>
              `).join('')}
            </div>
          ` : ''}

          <div class="rep-table-wrap ${v2State.repLoading ? 'rep-loading' : ''}">
            ${!prev || !(prev.rows || []).length ? `
              <div class="rep-empty">
                <div class="rep-empty-icon">📭</div>
                <div class="rep-empty-title">No matching rows for the selected filters</div>
                <div class="rep-empty-sub">Try choosing a different month, branch, department, or clearing the search box.</div>
              </div>
            ` : `
              <table class="rep-table">
                <thead>
                  <tr>
                    ${prev.columns.map((c) => `<th class="${c.type === 'money' || c.type === 'number' ? 'num' : ''}">${esc(c.label)}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
                  ${prev.rows.map((row) => `
                    <tr>
                      ${prev.columns.map((c) => `<td class="${c.type === 'money' || c.type === 'number' ? 'num' : ''}">${formatRepCell(row[c.key], c)}</td>`).join('')}
                    </tr>
                  `).join('')}
                </tbody>
                ${f.includeTotals && Object.keys(prev.totals || {}).length ? `
                  <tfoot>
                    <tr class="rep-totals-row">
                      ${prev.columns.map((c, idx) => {
                        if (idx === 0) return `<td>TOTAL (${prev.row_count} rows)</td>`;
                        if (prev.totals[c.key] !== undefined) return `<td class="num">${formatRepCell(prev.totals[c.key], c)}</td>`;
                        return '<td></td>';
                      }).join('')}
                    </tr>
                  </tfoot>
                ` : ''}
              </table>
            `}
          </div>
        </div>
      </div>
    `;
  }

  let repSearchTimer = null;
  function bindReportsEvents() {
    if (window.state?.view !== 'reports') return;
    const rep = getActiveReportDef();

    document.querySelectorAll('[data-rep-select]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.repSelect;
        if (id === v2State.repSelectedId) return;
        v2State.repSelectedId = id;
        v2State.repFilters.sortBy = '';
        fetchReportPreview(true);
      };
    });

    document.querySelectorAll('[data-rep-toggle]').forEach((btn) => {
      btn.onclick = () => {
        if (!rep) return;
        const key = btn.dataset.repToggle;
        const cols = getSelectedColumnsFor(rep);
        const idx = cols.indexOf(key);
        if (idx >= 0) {
          if (cols.length <= 1) {
            showToast('Keep at least 1 column selected');
            return;
          }
          cols.splice(idx, 1);
        } else {
          cols.push(key);
        }
        persistRepColumns(rep.id, cols);
        fetchReportPreview(true);
      };
    });

    document.querySelectorAll('[data-rep-move]').forEach((btn) => {
      btn.onclick = () => {
        if (!rep) return;
        const key = btn.dataset.repMove;
        const dir = Number(btn.dataset.dir) || 0;
        const cols = getSelectedColumnsFor(rep);
        const idx = cols.indexOf(key);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= cols.length) return;
        const [item] = cols.splice(idx, 1);
        cols.splice(target, 0, item);
        persistRepColumns(rep.id, cols);
        fetchReportPreview(true);
      };
    });

    const chipsWrap = document.getElementById('rep-selected-chips');
    if (chipsWrap && rep) {
      let draggedKey = null;
      let dropSide = 'before';
      const clearDropHints = () => {
        chipsWrap.querySelectorAll('.rep-chip.drag-over-before, .rep-chip.drag-over-after').forEach((el) => {
          el.classList.remove('drag-over-before', 'drag-over-after');
        });
      };
      chipsWrap.querySelectorAll('.rep-chip[data-rep-col-key]').forEach((chip) => {
        chip.addEventListener('dragstart', (ev) => {
          if (ev.target && ev.target.closest('button')) {
            ev.preventDefault();
            return;
          }
          draggedKey = chip.dataset.repColKey;
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', draggedKey);
          }
          chip.classList.add('dragging');
          chipsWrap.classList.add('rep-dragging-active');
        });
        chip.addEventListener('dragover', (ev) => {
          if (!draggedKey) return;
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
          const targetKey = chip.dataset.repColKey;
          if (!targetKey || targetKey === draggedKey) {
            clearDropHints();
            return;
          }
          const rect = chip.getBoundingClientRect();
          dropSide = (ev.clientX - rect.left) < rect.width / 2 ? 'before' : 'after';
          clearDropHints();
          chip.classList.add(dropSide === 'before' ? 'drag-over-before' : 'drag-over-after');
        });
        chip.addEventListener('dragleave', () => {
          chip.classList.remove('drag-over-before', 'drag-over-after');
        });
        chip.addEventListener('drop', (ev) => {
          ev.preventDefault();
          const srcKey = draggedKey || (ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '');
          const targetKey = chip.dataset.repColKey;
          clearDropHints();
          chipsWrap.classList.remove('rep-dragging-active');
          if (!srcKey || !targetKey || srcKey === targetKey) return;
          const cols = getSelectedColumnsFor(rep);
          const fromIdx = cols.indexOf(srcKey);
          const rawToIdx = cols.indexOf(targetKey);
          if (fromIdx < 0 || rawToIdx < 0) return;
          const [moved] = cols.splice(fromIdx, 1);
          let insertIdx = cols.indexOf(targetKey);
          if (dropSide === 'after') insertIdx += 1;
          cols.splice(insertIdx, 0, moved);
          persistRepColumns(rep.id, cols);
          fetchReportPreview(true);
        });
        chip.addEventListener('dragend', () => {
          draggedKey = null;
          chip.classList.remove('dragging');
          clearDropHints();
          chipsWrap.classList.remove('rep-dragging-active');
        });
      });
    }

    const pRec = document.getElementById('rep-preset-rec');
    if (pRec) pRec.onclick = () => {
      if (!rep) return;
      const defs = rep.columns.filter((c) => c.default).map((c) => c.key);
      persistRepColumns(rep.id, defs.length ? defs : rep.columns.slice(0, 6).map((c) => c.key));
      fetchReportPreview(true);
    };
    const pAll = document.getElementById('rep-preset-all');
    if (pAll) pAll.onclick = () => {
      if (!rep) return;
      persistRepColumns(rep.id, rep.columns.map((c) => c.key));
      fetchReportPreview(true);
    };
    const pKey = document.getElementById('rep-preset-key');
    if (pKey) pKey.onclick = () => {
      if (!rep) return;
      persistRepColumns(rep.id, rep.columns.slice(0, 6).map((c) => c.key));
      fetchReportPreview(true);
    };

    const bindSel = (id, key) => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => { v2State.repFilters[key] = el.value; fetchReportPreview(true); };
    };
    bindSel('rep-f-period-mode', 'periodMode');
    const repM = document.getElementById('rep-f-month');
    if (repM) repM.onchange = () => { v2State.repFilters.month = repM.value; window.setGlobalActiveMonth?.(repM.value, { quiet: true }); };
    bindSel('rep-f-from', 'fromMonth');
    bindSel('rep-f-to', 'toMonth');
    bindSel('rep-f-fy', 'fy');
    bindSel('rep-f-branch', 'branch');
    bindSel('rep-f-dept', 'department');
    bindSel('rep-f-status', 'status');
    bindSel('rep-f-sort', 'sortBy');
    bindSel('rep-f-dir', 'sortDir');

    const srch = document.getElementById('rep-f-search');
    if (srch) srch.oninput = () => {
      v2State.repFilters.search = srch.value;
      clearTimeout(repSearchTimer);
      repSearchTimer = setTimeout(() => fetchReportPreview(true), 240);
    };

    const optTot = document.getElementById('rep-opt-totals');
    if (optTot) optTot.onchange = () => { v2State.repFilters.includeTotals = optTot.checked; window.render(); };
    const optPii = document.getElementById('rep-opt-pii');
    if (optPii) optPii.onchange = () => { v2State.repFilters.unmaskPii = optPii.checked; fetchReportPreview(true); };

    const rst = document.getElementById('rep-btn-reset-filters');
    if (rst) rst.onclick = () => {
      v2State.repFilters.branch = 'ALL';
      v2State.repFilters.department = 'ALL';
      v2State.repFilters.status = 'ALL';
      v2State.repFilters.search = '';
      v2State.repFilters.sortBy = '';
      v2State.repFilters.sortDir = 'asc';
      v2State.repFilters.unmaskPii = false;
      fetchReportPreview(true);
    };

    document.querySelectorAll('[data-rep-export]').forEach((btn) => {
      btn.onclick = () => downloadCustomReport(btn.dataset.repExport);
    });
  }

  return {
    state: v2State,
    apiFetch,
    initTheme,
    wireAuthUI,
    initCmdK,
    showAuthGate,
    hideAuthGate,
    applyUserChrome,
    loadPublicBranding,
    applyCompanyBranding,
    syncGlobalPeriodSwitcher,
    onGlobalPeriodChanged,
    checkFirstTimeCompanySetup,
    renderCompanyView,
    openCreateCompanyDrawer,
    switchActiveCompany,
    openEmployee360,
    clear360Timers,
    openEmployeeBulkHub,
    openEmployeeBulkEditDrawer,
    openPayrollWizard,
    renderComplianceView,
    renderOperationsView,
    renderGovernanceView,
    renderReportsView,
    loadViewData,
    bindExtraEvents
  };
})();
