'use strict';

// ============================================================================
// Simple HR — Smart Assistant (Gemini API + Constant Rules + Excel Analyzer)
// & On-Device AI Sentinel Notification Center (CSP-safe, Zero Inline Handlers)
// ============================================================================
(function initAiSentinelUI() {
  const uiState = {
    lastResult: null,
    activeTab: 'all',
    panelOpen: false,
    poppedIds: new Set(),
    pollTimer: null,
    scanning: false
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function notifyToast(msg, isError = false) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, isError);
      return;
    }
    const t = document.getElementById('toast');
    if (t) {
      t.textContent = msg;
      t.className = 'toast show' + (isError ? ' toast-err' : '');
      setTimeout(() => { t.className = 'toast'; }, 3500);
    }
  }

  async function askConfirm(title, message, confirmLabel = 'Confirm') {
    if (typeof window.uiConfirm === 'function') {
      return window.uiConfirm({ title, message, confirmLabel, danger: true });
    }
    return true;
  }

  async function sentinelFetch(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const csrf = window.HRMS_V2?.state?.csrfToken || '';
    if (csrf && opts.method && opts.method !== 'GET') headers['x-csrf-token'] = csrf;
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({ ok: false }));
    return { ok: res.ok, status: res.status, data };
  }

  function jumpToModule(viewName) {
    if (!viewName) return;
    closePanel();
    const btn = document.querySelector(`.nav-btn[data-view="${viewName}"]`);
    if (btn) btn.click();
  }

  function updateHeaderBell(res) {
    const bellBtn = document.getElementById('ai-sentinel-bell-btn');
    const badge = document.getElementById('ai-sentinel-badge');
    const pulse = document.getElementById('ai-sentinel-pulse');
    if (!bellBtn || !badge) return;

    const counts = res?.counts || { error: 0, warning: 0, unread: 0 };
    const totalAlerts = counts.error + counts.warning;
    const displayNum = counts.unread > 0 ? counts.unread : totalAlerts;

    badge.textContent = displayNum > 99 ? '99+' : String(displayNum);
    badge.style.display = displayNum > 0 ? 'inline-flex' : 'none';
    badge.className = 'ai-bell-badge ' + (counts.error > 0 ? 'ai-badge-err' : (counts.warning > 0 ? 'ai-badge-warn' : 'ai-badge-ok'));

    if (pulse) {
      pulse.className = 'ai-bell-pulse ' + (counts.error > 0 ? 'pulse-err' : (counts.warning > 0 ? 'pulse-warn' : 'pulse-ok'));
    }
    bellBtn.title = `Smart Assistant · Health ${res?.health_score ?? 100}/100 · ${counts.error} error(s), ${counts.warning} warning(s)`;
  }

  // Non-blocking corner pop-up card for newly discovered live errors/warnings
  function showNonBlockingPopup(item) {
    const stack = document.getElementById('ai-sentinel-popups');
    if (!stack || !item || uiState.poppedIds.has(item.id)) return;
    uiState.poppedIds.add(item.id);

    while (stack.children.length >= 3) {
      stack.removeChild(stack.firstElementChild);
    }

    const card = document.createElement('div');
    card.className = `ai-popup-card ai-popup-${item.severity}`;
    card.setAttribute('role', 'status');
    card.innerHTML = `
      <div class="ai-popup-head">
        <span class="ai-sev-pill ai-sev-${esc(item.severity)}">${item.severity === 'error' ? 'AI Error Alert' : 'AI Suggestion'}</span>
        <span class="ai-conf-tag">${esc(item.confidence)}% conf</span>
        <button type="button" class="ai-popup-close" aria-label="Close alert">&times;</button>
      </div>
      <div class="ai-popup-title">${esc(item.title)}</div>
      <div class="ai-popup-msg">${esc(item.message)}</div>
      <div class="ai-popup-tip"><strong>Improve:</strong> ${esc(item.suggestion)}</div>
      <div class="ai-popup-actions">
        <button type="button" class="btn btn-primary btn-xs" data-pop-jump="${esc(item.target_view)}">Jump &amp; Fix</button>
        <button type="button" class="btn btn-xs" data-pop-dismiss="${esc(item.id)}" data-pop-code="${esc(item.code)}">Dismiss (Teach AI)</button>
      </div>
      <div class="ai-popup-progress"></div>
    `;

    let timer = null;
    const removeCard = () => {
      if (timer) clearTimeout(timer);
      card.classList.add('ai-popup-exit');
      setTimeout(() => card.remove(), 220);
    };

    const startTimer = () => {
      timer = setTimeout(removeCard, 9000);
    };
    card.addEventListener('mouseenter', () => { if (timer) clearTimeout(timer); });
    card.addEventListener('mouseleave', startTimer);

    card.querySelector('.ai-popup-close').onclick = removeCard;
    card.querySelector('[data-pop-jump]').onclick = () => {
      sendFeedback({ id: item.id, code: item.code, action: 'read' });
      removeCard();
      jumpToModule(item.target_view);
    };
    card.querySelector('[data-pop-dismiss]').onclick = async () => {
      await sendFeedback({ id: item.id, code: item.code, action: 'dismiss' });
      removeCard();
      await runScan({ triggerPopups: false, recordLearning: false });
    };

    stack.appendChild(card);
    startTimer();
  }

  function renderPanel() {
    const panel = document.getElementById('ai-sentinel-panel');
    if (!panel) return;
    const res = uiState.lastResult;
    if (!res) {
      panel.innerHTML = `<div class="ai-panel-empty">Scanning your live database…</div>`;
      return;
    }

    const brain = res.brain_summary || {};
    const counts = res.counts || { error: 0, warning: 0, insight: 0, unread: 0 };
    const allItems = [...(res.findings || []), ...(res.insights || [])];
    const filtered = uiState.activeTab === 'all'
      ? allItems
      : allItems.filter((x) => x.severity === uiState.activeTab);

    let bodyHtml = '';
    if (uiState.activeTab === 'brain') {
      const hist = (brain.daily_history || []).slice(-7).reverse();
      bodyHtml = `
        <div class="ai-brain-grid">
          <div class="ai-brain-stat"><span>Learning Days</span><strong>${esc(brain.learning_days || 1)}</strong></div>
          <div class="ai-brain-stat"><span>Live Scans</span><strong>${esc(brain.scans_completed || 0)}</strong></div>
          <div class="ai-brain-stat"><span>Patterns Learned</span><strong>${esc(brain.patterns_learned || 0)}</strong></div>
          <div class="ai-brain-stat"><span>AI Precision</span><strong>${esc(brain.accuracy_pct || 90)}%</strong></div>
        </div>
        <div class="ai-brain-note">
          <strong>Adaptive Local Sentinel:</strong> Tracks rolling statistical baselines for your payroll and adjusts alert confidence from your feedback.
        </div>
        ${hist.length ? `
          <div class="ai-brain-hist-title">Recent Daily Health Snapshots</div>
          <div class="ai-brain-hist">
            ${hist.map((d) => `
              <div class="ai-brain-hist-row">
                <span>${esc(d.date)}</span>
                <span>Score <strong>${esc(d.score)}/100</strong></span>
                <span>${esc(d.errors)} err · ${esc(d.warnings)} warn</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div style="margin-top:12px;display:flex;justify-content:flex-end">
          <button type="button" class="btn btn-sm" id="btn-ai-restore-dismissed">Restore Dismissed Alerts (${esc(brain.dismissed_count || 0)})</button>
        </div>
      `;
    } else if (!filtered.length) {
      bodyHtml = `
        <div class="ai-panel-empty">
          <div style="font-size:22px;margin-bottom:4px">&#10003;</div>
          <strong>All Clear in This View</strong>
          <div style="font-size:12px;color:var(--muted);margin-top:4px">Scanned your live database in ${esc(res.scan_ms)}ms.</div>
        </div>
      `;
    } else {
      bodyHtml = filtered.map((it) => `
        <div class="ai-item ai-item-${esc(it.severity)} ${it.is_read ? '' : 'ai-item-unread'}">
          <div class="ai-item-top">
            <span class="ai-sev-pill ai-sev-${esc(it.severity)}">${it.severity === 'error' ? 'Error' : (it.severity === 'warning' ? 'Warning' : 'Insight')}</span>
            <span class="ai-conf-tag">${esc(it.confidence)}%</span>
          </div>
          <div class="ai-item-title">${esc(it.title)}</div>
          <div class="ai-item-msg">${esc(it.message)}</div>
          <div class="ai-item-tip"><strong>Suggested Improvement:</strong> ${esc(it.suggestion)}</div>
          <div class="ai-item-actions">
            <button type="button" class="btn btn-primary btn-xs" data-ai-jump="${esc(it.target_view)}" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Open Module</button>
            ${it.severity !== 'insight' ? `
              <button type="button" class="btn btn-xs" data-ai-act="fixed" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Mark Fixed</button>
              <button type="button" class="btn btn-xs" data-ai-act="dismiss" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Dismiss</button>
              <button type="button" class="btn btn-xs" data-ai-act="helpful" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Helpful</button>
            ` : ''}
          </div>
        </div>
      `).join('');
    }

    panel.innerHTML = `
      <div class="ai-panel-head">
        <div>
          <div class="ai-panel-title">Smart Assistant <span class="ai-level-pill">${esc(brain.intelligence_level || 'Adaptive')}</span></div>
          <div class="ai-panel-sub">Health <strong>${esc(res.health_score)}/100</strong> · ${esc(res.scan_ms)}ms</div>
        </div>
        <div class="ai-panel-head-btns">
          <button type="button" class="btn btn-xs" id="btn-ai-rescan" title="Run live scan now">Scan Now</button>
          <button type="button" class="btn btn-xs" id="btn-ai-read-all" title="Mark all notifications read">Read All</button>
        </div>
      </div>
      <div class="ai-panel-tabs" role="tablist">
        <button type="button" class="ai-tab ${uiState.activeTab === 'all' ? 'active' : ''}" data-ai-tab="all">All (${allItems.length})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'error' ? 'active' : ''}" data-ai-tab="error">Errors (${counts.error})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'warning' ? 'active' : ''}" data-ai-tab="warning">Warnings (${counts.warning})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'insight' ? 'active' : ''}" data-ai-tab="insight">Insights (${counts.insight})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'brain' ? 'active' : ''}" data-ai-tab="brain">AI Brain</button>
      </div>
      <div class="ai-panel-body">${bodyHtml}</div>
    `;

    panel.querySelectorAll('[data-ai-tab]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); uiState.activeTab = b.dataset.aiTab; renderPanel(); };
    });
    const rescanBtn = panel.querySelector('#btn-ai-rescan');
    if (rescanBtn) rescanBtn.onclick = (e) => { e.stopPropagation(); runScan({ triggerPopups: false, recordLearning: true }); };

    const readAllBtn = panel.querySelector('#btn-ai-read-all');
    if (readAllBtn) {
      readAllBtn.onclick = async (e) => {
        e.stopPropagation();
        const ids = (res.findings || []).map((f) => f.id);
        await sendFeedback({ action: 'read_all', ids });
        await runScan({ triggerPopups: false, recordLearning: false });
      };
    }

    const restoreBtn = panel.querySelector('#btn-ai-restore-dismissed');
    if (restoreBtn) {
      restoreBtn.onclick = async (e) => {
        e.stopPropagation();
        await sendFeedback({ action: 'restore_all' });
        uiState.poppedIds.clear();
        await runScan({ triggerPopups: false, recordLearning: false });
      };
    }

    panel.querySelectorAll('[data-ai-jump]').forEach((b) => {
      b.onclick = () => {
        sendFeedback({ id: b.dataset.aiId, code: b.dataset.aiCode, action: 'read' });
        jumpToModule(b.dataset.aiJump);
      };
    });

    panel.querySelectorAll('[data-ai-act]').forEach((b) => {
      b.onclick = async (e) => {
        e.stopPropagation();
        await sendFeedback({ id: b.dataset.aiId, code: b.dataset.aiCode, action: b.dataset.aiAct });
        await runScan({ triggerPopups: false, recordLearning: false });
      };
    });
  }

  async function sendFeedback(payload) {
    try {
      await sentinelFetch('/api/ai/sentinel/feedback', { method: 'POST', body: payload });
    } catch (err) {
      console.warn('[AI Sentinel] Feedback error:', err.message);
    }
  }

  function openPanel() {
    const panel = document.getElementById('ai-sentinel-panel');
    const btn = document.getElementById('ai-sentinel-bell-btn');
    if (!panel) return;
    uiState.panelOpen = true;
    panel.classList.add('open');
    if (btn) btn.setAttribute('aria-expanded', 'true');
    renderPanel();
  }

  function closePanel() {
    const panel = document.getElementById('ai-sentinel-panel');
    const btn = document.getElementById('ai-sentinel-bell-btn');
    if (!panel) return;
    uiState.panelOpen = false;
    panel.classList.remove('open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  async function runScan({ triggerPopups = true, recordLearning = true, month = '' } = {}) {
    if (uiState.scanning) return uiState.lastResult;
    uiState.scanning = true;
    try {
      const m = month || window.HRMS_ACTIVE_MONTH?.() || '';
      const q = new URLSearchParams();
      if (m) q.set('month', m);
      q.set('record', recordLearning ? '1' : '0');
      const r = await sentinelFetch(`/api/ai/sentinel/scan?${q.toString()}`);
      if (!r.ok || !r.data?.ok) return null;
      uiState.lastResult = r.data;
      updateHeaderBell(r.data);
      if (uiState.panelOpen) renderPanel();

      if (triggerPopups && Array.isArray(r.data.findings)) {
        const urgent = r.data.findings.filter((f) => !f.is_read && !f.is_dismissed && (f.severity === 'error' || (f.severity === 'warning' && f.confidence >= 92)));
        urgent.slice(0, 2).forEach((item) => showNonBlockingPopup(item));
      }
      return r.data;
    } catch (err) {
      console.warn('[AI Sentinel] Scan warning:', err.message);
      return null;
    } finally {
      uiState.scanning = false;
    }
  }

  function start() {
    const bellBtn = document.getElementById('ai-sentinel-bell-btn');
    const wrap = document.getElementById('ai-sentinel-wrap');
    if (bellBtn && !bellBtn.dataset.wired) {
      bellBtn.dataset.wired = '1';
      bellBtn.onclick = (e) => {
        e.stopPropagation();
        if (uiState.panelOpen) closePanel();
        else {
          openPanel();
          runScan({ triggerPopups: false, recordLearning: false });
        }
      };
      const panelEl = document.getElementById('ai-sentinel-panel');
      if (panelEl) {
        panelEl.addEventListener('click', (e) => e.stopPropagation());
      }
      document.addEventListener('click', (e) => {
        if (!uiState.panelOpen || !wrap) return;
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
        if (!wrap.contains(e.target) && !path.includes(wrap)) closePanel();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && uiState.panelOpen) closePanel();
      });
    }

    runScan({ triggerPopups: true, recordLearning: true });
    if (uiState.pollTimer) clearInterval(uiState.pollTimer);
    uiState.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        const wrapEl = document.getElementById('ai-sentinel-wrap');
        if (wrapEl && wrapEl.style.display === 'none') return;
        runScan({ triggerPopups: true, recordLearning: false });
      }
    }, 45000);
  }

  // ============================================================================
  // Dedicated Full-Page Smart Assistant (data-view="ai")
  // Tabs: ask (Chat & Excel Analyzer) | rules (Constant AI Rules) | findings | brain | local (Gemini Setup & Engines)
  // ============================================================================
  const hubState = {
    tab: 'ask',
    filter: 'all',
    brainDetail: null,
    localProviders: null,
    geminiConfig: null,
    rulesData: { rules: [], active_count: 0, total_count: 0, categories: [] },
    departments: [],
    reports: [],
    qaHistory: [],
    pendingFile: null, // { name, base64, size }
    selectedReportId: '',
    chatBusy: false,
    editingRuleId: null,
    ruleDraft: { title: '', scope: 'global', department: '', category: 'attendance', instruction: '', is_active: true },
    testBanner: null
  };

  async function loadHubData() {
    await runScan({ triggerPopups: false, recordLearning: true });
    const [bRes, lRes, mRes] = await Promise.all([
      sentinelFetch('/api/ai/sentinel/brain'),
      sentinelFetch('/api/ai/local/status'),
      sentinelFetch('/api/ai/gemini/meta')
    ]);
    if (bRes.ok && bRes.data?.ok) hubState.brainDetail = bRes.data;
    if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
    if (mRes.ok && mRes.data?.ok) {
      hubState.geminiConfig = mRes.data.gemini || null;
      hubState.rulesData = mRes.data.rules || { rules: [], active_count: 0, total_count: 0, categories: [] };
      hubState.departments = mRes.data.departments || [];
      hubState.reports = mRes.data.reports || [];
    }
  }

  function renderChatAndExcelTab() {
    const g = hubState.geminiConfig || {};
    const activeRules = (hubState.rulesData.rules || []).filter((r) => r.is_active !== false);
    const activeMonth = window.HRMS_ACTIVE_MONTH?.() || '';
    const quickPrompts = [
      'Analyze uploaded Excel file, rearrange attendance, and calculate late marks department-wise',
      'Check all employees for missing data or department errors and suggest fixes',
      'Summarize payroll cost, top salaries, and anomalies for this month',
      'Review attached report and highlight key action items'
    ];

    return `
      <div class="card ai-ask-box">
        <div class="ai-chat-header-row">
          <div>
            <h3 style="margin:0 0 4px">Gemini Chat &amp; Attendance Excel Analyzer</h3>
            <p style="margin:0;font-size:12.5px;color:var(--muted)">Upload any biometric/attendance Excel (<code>.xls</code>, <code>.xlsx</code>, <code>.csv</code>, <code>.dat</code>), attach a report, or ask to fix app issues. Your active constant rules run automatically every time.</p>
          </div>
          <div class="ai-chat-badges">
            <span class="badge ${g.enabled ? 'badge-pass' : 'badge-warn'}">${g.enabled ? `Gemini Connected · ${esc(g.model)}` : 'Gemini Key Not Set (Local Mode)'}</span>
            <button type="button" class="btn btn-xs" id="btn-jump-rules-tab">Constant Rules Active: <strong>${activeRules.length}</strong></button>
            ${!g.enabled ? `<button type="button" class="btn btn-xs btn-primary" id="btn-jump-gemini-setup">Connect Gemini API</button>` : ''}
          </div>
        </div>

        <form id="ai-hub-ask-form" class="ai-chat-composer">
          <div class="ai-composer-tools">
            <label class="btn btn-sm ai-file-btn" for="ai-excel-upload">
              &#128206; Upload Attendance Excel / CSV
            </label>
            <input type="file" id="ai-excel-upload" accept=".xlsx,.xls,.csv,.tsv,.dat,.txt" style="display:none" />
            <select id="ai-report-attach" class="ai-report-select" aria-label="Attach a report to analyze">
              <option value="">Attach Report (Optional)</option>
              ${(hubState.reports || []).map((r) => `<option value="${esc(r.id)}" ${hubState.selectedReportId === r.id ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}
            </select>
            ${hubState.pendingFile ? `
              <span class="ai-file-pill">
                &#128196; ${esc(hubState.pendingFile.name)}
                <button type="button" class="ai-file-clear" id="btn-clear-ai-file" aria-label="Remove attached file">&times;</button>
              </span>
            ` : ''}
          </div>
          <div class="ai-ask-form">
            <input type="text" id="ai-hub-ask-input" placeholder="Type a command, e.g. 'Rearrange this Excel sheet and apply Sales &amp; Service late-mark rules'…" autocomplete="off" ${hubState.chatBusy ? 'disabled' : ''} />
            <button type="submit" class="btn btn-primary btn-sm" ${hubState.chatBusy ? 'disabled' : ''}>${hubState.chatBusy ? 'Analyzing…' : 'Send to Assistant'}</button>
          </div>
        </form>

        <div class="ai-ask-chips">
          ${quickPrompts.map((p) => `<button type="button" class="btn btn-xs ai-chip-btn" data-ai-chip="${esc(p)}">${esc(p)}</button>`).join('')}
        </div>
      </div>

      <div class="ai-ask-thread">
        ${hubState.qaHistory.length ? hubState.qaHistory.map((a, idx) => `
          <div class="card ai-ask-answer">
            <div class="ai-item-top">
              <span class="ai-sev-pill ai-sev-insight">Command: ${esc(a.question)}</span>
              <span class="ai-conf-tag">${a.engine === 'gemini-api' ? `Gemini · ${esc(a.model)}` : 'On-Device Fallback'} · ${esc(a.latency_ms)}ms</span>
            </div>
            ${a.file_info ? `<div class="ai-meta-strip">File analyzed: <strong>${esc(a.file_info.filename)}</strong> (${esc(a.file_info.total_rows)} rows · Sheets: ${esc((a.file_info.sheet_names || []).join(', '))})</div>` : ''}
            ${a.rules_applied && a.rules_applied.length ? `
              <div class="ai-rules-applied-bar">
                <span>Constant Rules Applied:</span>
                ${a.rules_applied.map((r) => `<span class="badge badge-info">${r.scope === 'department' ? `${esc(r.department)}: ` : 'Global: '}${esc(r.title)}</span>`).join('')}
              </div>
            ` : ''}
            <h4 style="margin:8px 0 4px">${esc(a.title)}</h4>
            <p style="margin:0 0 8px;font-size:13px;line-height:1.5">${esc(a.summary)}</p>
            ${a.bullets && a.bullets.length ? `<ul class="ai-ask-bullets">${a.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}

            ${a.department_summary && a.department_summary.length ? `
              <div class="ai-dept-summary-grid">
                ${a.department_summary.map((d) => `
                  <div class="ai-brain-stat">
                    <span>${esc(d.department)} (${esc(d.employees)} staff)</span>
                    <strong>${esc(d.total_late_marks ?? 0)} late · ${esc(d.avg_payable_days ?? '-')} avg days</strong>
                    <span style="font-size:11px;color:var(--muted)">${esc(d.rule_applied || '')}</span>
                  </div>
                `).join('')}
              </div>
            ` : ''}

            ${a.rearranged_attendance && a.rearranged_attendance.length ? `
              <div class="ai-preview-section">
                <div class="ai-preview-head">
                  <strong>Rearranged Attendance Preview (${a.rearranged_attendance.length} staff · Month ${esc(a.active_month || activeMonth)})</strong>
                  <button type="button" class="btn btn-primary btn-xs" data-apply-att-idx="${idx}">Apply to Monthly Attendance &amp; Payroll</button>
                </div>
                <div class="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Code</th><th>Employee</th><th>Department</th><th>Present</th><th>Absent</th><th>Late Marks</th><th>Late Ded.</th><th>Paid Leave</th><th>Payable Days</th><th>Match</th><th>Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${a.rearranged_attendance.map((row) => `
                        <tr>
                          <td><code>${esc(row.employee_code || '-')}</code></td>
                          <td><strong>${esc(row.employee_name)}</strong></td>
                          <td>${esc(row.department)}</td>
                          <td>${esc(row.present_days)}</td>
                          <td>${esc(row.absent_days)}</td>
                          <td>${esc(row.late_marks)}</td>
                          <td>${esc(row.late_deduction_days)}</td>
                          <td>${esc(row.paid_leaves)}</td>
                          <td><strong>${esc(row.payable_days)}</strong></td>
                          <td><span class="badge ${row.matched ? 'badge-pass' : 'badge-warn'}">${row.matched ? 'Matched' : 'Unmatched'}</span></td>
                          <td style="font-size:11.5px;color:var(--muted)">${esc(row.notes)}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            ` : ''}

            ${a.proposed_fixes && a.proposed_fixes.length ? `
              <div class="ai-preview-section">
                <div class="ai-preview-head">
                  <strong>Proposed App Fixes (${a.proposed_fixes.length})</strong>
                  <button type="button" class="btn btn-primary btn-xs" data-apply-fix-idx="${idx}">Apply All Fixes</button>
                </div>
                <div class="ai-fix-list">
                  ${a.proposed_fixes.map((f) => `
                    <div class="ai-fix-row">
                      <div>
                        <strong>${esc(f.label)}</strong>
                        <div style="font-size:12px;color:var(--muted)">Set <code>${esc(f.field)}</code> = <strong>${esc(f.new_value)}</strong> — ${esc(f.reason)}</div>
                      </div>
                      <span class="badge badge-info">${esc(f.type === 'update_employee' ? 'Employee' : 'Attendance')}</span>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            ${a.target_view && a.target_view !== 'ai' ? `<div style="margin-top:10px"><button type="button" class="btn btn-xs" data-hub-jump="${esc(a.target_view)}">Open Related Module</button></div>` : ''}
          </div>
        `).join('') : `
          <div class="card" style="text-align:center;padding:28px;color:var(--muted);font-size:13px">
            Upload a biometric/attendance Excel file or type a command above. All active rules from the <strong>AI Rules (Constant)</strong> tab are applied automatically.
          </div>
        `}
      </div>
    `;
  }

  function renderConstantRulesTab() {
    const rules = hubState.rulesData.rules || [];
    const cats = hubState.rulesData.categories || [
      { id: 'attendance', label: 'Attendance & Late Marks' },
      { id: 'payroll', label: 'Payroll & Deductions' },
      { id: 'excel', label: 'Excel Cleanup & Mapping' },
      { id: 'reports', label: 'Reports & Summaries' },
      { id: 'general', label: 'General AI Behavior' }
    ];
    const d = hubState.ruleDraft;
    const isEdit = Boolean(hubState.editingRuleId);

    const templates = [
      {
        label: '+ Dept Late-Mark Rule',
        title: 'Department Late Mark & Grace Rule',
        scope: 'department',
        department: hubState.departments[0] || 'Sales',
        category: 'attendance',
        instruction: 'Shift starts at 10:00 AM with 15 minutes grace time (up to 10:15 AM). Arrivals after 10:15 AM count as 1 late mark. Every 3 late marks deducts 0.5 day salary; 6 late marks deducts 1 full day.'
      },
      {
        label: '+ Excel Cleanup Rule',
        title: 'Rearrange Messy Attendance Excel',
        scope: 'global',
        department: '',
        category: 'excel',
        instruction: 'Always match employees by code first, then closest name. Ignore blank/header rows, treat Sunday as weekly off, and output clean department-wise attendance totals with clear notes on every deduction.'
      },
      {
        label: '+ Report Summary Rule',
        title: 'Executive Report Formatting',
        scope: 'global',
        department: '',
        category: 'reports',
        instruction: 'When reviewing any payroll or attendance report, highlight department-wise totals, flag any employee with more than 3 late marks or sudden net-pay change over 15%, and use simple plain English.'
      }
    ];

    return `
      <div class="card ai-rule-editor-card">
        <div class="ai-chat-header-row" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0 0 4px">${isEdit ? 'Edit Constant AI Rule' : 'Add Constant AI Behavior Rule'}</h3>
            <p style="margin:0;font-size:12.5px;color:var(--muted)">Rules saved here stay <strong>constant by default</strong> and run automatically on every chat command, Excel attendance upload, and report analysis until you edit, pause, or delete them.</p>
          </div>
          <div class="ai-ask-chips" style="margin:0">
            ${templates.map((t, i) => `<button type="button" class="btn btn-xs" data-rule-tpl="${i}">${esc(t.label)}</button>`).join('')}
          </div>
        </div>

        <form id="ai-rule-form" class="ai-rule-form">
          <div class="ai-rule-grid">
            <div class="field">
              <label for="rule-title">Rule Title</label>
              <input type="text" id="rule-title" value="${esc(d.title)}" placeholder="e.g. Sales Dept Late Mark Formula" required />
            </div>
            <div class="field">
              <label for="rule-scope">Applies To</label>
              <select id="rule-scope">
                <option value="global" ${d.scope !== 'department' ? 'selected' : ''}>All Departments (Global Constant)</option>
                <option value="department" ${d.scope === 'department' ? 'selected' : ''}>Specific Department</option>
              </select>
            </div>
            <div class="field" id="rule-dept-wrap" style="${d.scope === 'department' ? '' : 'display:none'}">
              <label for="rule-dept">Department Name</label>
              <input type="text" id="rule-dept" list="ai-dept-datalist" value="${esc(d.department)}" placeholder="e.g. Sales, Service, Back Office" />
              <datalist id="ai-dept-datalist">
                ${(hubState.departments || []).map((dep) => `<option value="${esc(dep)}"></option>`).join('')}
              </datalist>
            </div>
            <div class="field">
              <label for="rule-category">Category</label>
              <select id="rule-category">
                ${cats.map((c) => `<option value="${esc(c.id)}" ${d.category === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="field" style="margin-top:10px">
            <label for="rule-instruction">Instruction Text (Plain English — Executed Every Time)</label>
            <textarea id="rule-instruction" rows="3" placeholder="Write exact instructions for attendance, shift timing, grace period, late-mark deductions, Excel rearrangement, or report checks…" required>${esc(d.instruction)}</textarea>
          </div>

          <div class="ai-rule-form-actions">
            <label class="ai-check-label">
              <input type="checkbox" id="rule-active" ${d.is_active !== false ? 'checked' : ''} />
              <span>Active by default (keep constant across every Excel &amp; report)</span>
            </label>
            <div style="display:flex;gap:8px">
              ${isEdit ? `<button type="button" class="btn btn-sm" id="btn-rule-cancel">Cancel Edit</button>` : ''}
              <button type="submit" class="btn btn-primary btn-sm">${isEdit ? 'Update Constant Rule' : 'Save Constant Rule'}</button>
            </div>
          </div>
        </form>
      </div>

      <div class="card" style="margin-top:14px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h3 style="margin:0">Saved Constant Rules (${rules.filter((r) => r.is_active !== false).length} Active / ${rules.length} Total)</h3>
          <span class="badge badge-pass">Persisted in data/ai_behavior_rules.json</span>
        </div>
        ${rules.length ? `
          <div class="ai-rules-list">
            ${rules.map((r) => `
              <div class="ai-rule-card ${r.is_active === false ? 'ai-rule-paused' : ''}">
                <div class="ai-item-top">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    <span class="badge ${r.scope === 'department' ? 'badge-info' : 'badge-pass'}">${r.scope === 'department' ? `Dept: ${esc(r.department)}` : 'Global Constant'}</span>
                    <span class="badge">${esc(r.category)}</span>
                    <span class="badge ${r.is_active !== false ? 'badge-pass' : 'badge-warn'}">${r.is_active !== false ? 'Active Default' : 'Paused'}</span>
                  </div>
                  <div style="display:flex;gap:6px">
                    <button type="button" class="btn btn-xs" data-rule-toggle="${esc(r.id)}" data-rule-active="${r.is_active !== false ? '1' : '0'}">${r.is_active !== false ? 'Pause' : 'Activate'}</button>
                    <button type="button" class="btn btn-xs" data-rule-edit="${esc(r.id)}">Edit</button>
                    <button type="button" class="btn btn-xs" data-rule-del="${esc(r.id)}">Delete</button>
                  </div>
                </div>
                <div class="ai-item-title" style="margin-top:6px">${esc(r.title)}</div>
                <div class="ai-item-msg" style="white-space:pre-wrap">${esc(r.instruction)}</div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div style="text-align:center;padding:24px;color:var(--muted);font-size:13px">
            No constant rules added yet. Use a starter template above or write your own department-wise attendance and late-mark instructions.
          </div>
        `}
      </div>
    `;
  }

  function renderGeminiSetupTab() {
    const g = hubState.geminiConfig || {
      enabled: false,
      model: 'gemini-3.5-flash-lite',
      has_api_key: false,
      masked_api_key: '',
      auto_apply_rules: true,
      supported_models: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast & Recommended)' },
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Smart & Complex Excel)' },
        { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Legacy Compatible)' }
      ]
    };
    const statusBadgeClass = g.last_test_status === 'ok' && g.enabled ? 'badge-pass' : ((g.last_test_status === 'error' || g.key_looks_invalid) ? 'badge-err' : 'badge-warn');
    const statusBadgeText = g.key_looks_invalid
      ? 'Invalid Key (File Path)'
      : (g.last_test_status === 'ok' && g.enabled
        ? 'Connected & Active'
        : (g.last_test_status === 'error'
          ? 'Connection Failed'
          : (g.enabled ? 'Key Saved (Click Test)' : (g.has_api_key ? 'Saved (Paused)' : 'Not Configured'))));
    const providers = hubState.localProviders?.providers || [];

    return `
      <div class="card" style="margin-bottom:14px">
        <div class="ai-chat-header-row" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0 0 4px">Gemini API Backend Setup</h3>
            <p style="margin:0;font-size:12.5px;color:var(--muted)">Your API key is encrypted with AES-256-GCM inside your portable <code>data/</code> folder and used only by the local backend. Sensitive employee PII (PAN, Aadhaar, Bank Account, UAN) is never sent to Gemini. Get a key from Google AI Studio (aistudio.google.com).</p>
          </div>
          <span class="badge ${statusBadgeClass}">${statusBadgeText}</span>
        </div>

        <form id="ai-gemini-config-form" class="ai-rule-form">
          <div class="ai-rule-grid">
            <div class="field">
              <label for="gemini-api-key">Gemini API Key ${g.has_api_key ? `(Saved: ${esc(g.masked_api_key)})` : ''}</label>
              <input type="password" id="gemini-api-key" placeholder="${g.has_api_key ? 'Leave blank to keep saved key, or paste new key' : 'Paste your Gemini API key (AIza…)'}" autocomplete="off" />
            </div>
            <div class="field">
              <label for="gemini-model">Gemini Model</label>
              <select id="gemini-model">
                ${(g.supported_models || []).map((m) => `<option value="${esc(m.id)}" ${g.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="ai-rule-form-actions" style="margin-top:12px">
            <div style="display:flex;gap:16px;flex-wrap:wrap">
              <label class="ai-check-label">
                <input type="checkbox" id="gemini-enabled" ${g.enabled || !g.has_api_key ? 'checked' : ''} />
                <span>Enable Gemini API in Smart Assistant</span>
              </label>
              <label class="ai-check-label">
                <input type="checkbox" id="gemini-auto-rules" ${g.auto_apply_rules !== false ? 'checked' : ''} />
                <span>Auto-apply Constant AI Rules on every request</span>
              </label>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="submit" class="btn btn-primary btn-sm">Save Gemini Settings</button>
              <button type="button" class="btn btn-sm" id="btn-gemini-test">Test Connection</button>
              ${g.has_api_key ? `<button type="button" class="btn btn-sm" id="btn-gemini-clear">Remove Key</button>` : ''}
            </div>
          </div>
        </form>

        ${hubState.testBanner ? `
          <div class="ai-test-banner ${hubState.testBanner.ok ? 'ok' : 'err'}">
            <strong>${hubState.testBanner.ok ? 'Success:' : 'Connection Issue:'}</strong> ${esc(hubState.testBanner.message)}
          </div>
        ` : (g.last_test_message ? `
          <div class="ai-test-banner ${g.last_test_status === 'ok' ? 'ok' : 'err'}">
            <strong>Last Check:</strong> ${esc(g.last_test_message)}
          </div>
        ` : '')}
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <div>
            <h3 style="margin:0">Optional Local AI Engines (Offline)</h3>
            <p style="margin:4px 0 0;font-size:12.5px;color:var(--muted)">Built-in AI Sentinel works 100% offline. Local Ollama / oMLX / LM Studio on 127.0.0.1 is optional for bulk spreadsheet auto-fixing.</p>
          </div>
          <button type="button" class="btn btn-sm" id="btn-hub-check-llm">Re-check Local Engines</button>
        </div>
        <div class="ai-llm-grid">
          ${providers.length ? providers.map((p) => `
            <div class="ai-brain-stat">
              <span>${esc(p.name || p.id)} (${esc(p.endpoint || '127.0.0.1')})</span>
              <strong style="font-size:14px;color:${p.online ? '#059669' : 'var(--muted)'}">${p.online ? 'Online' : 'Not Running'}</strong>
              <span style="font-size:11px">${p.online && p.models?.length ? `Models: ${esc(p.models.slice(0, 3).join(', '))}` : 'Optional · Local Loopback'}</span>
            </div>
          `).join('') : `<div style="color:var(--muted);font-size:13px">Click "Re-check Local Engines" to probe 127.0.0.1 loopback providers.</div>`}
        </div>
      </div>
    `;
  }

  function renderHubView() {
    const res = uiState.lastResult || {
      health_score: 100,
      scan_ms: 1,
      active_month: window.HRMS_ACTIVE_MONTH?.() || '',
      counts: { error: 0, warning: 0, insight: 0, unread: 0 },
      findings: [],
      insights: [],
      brain_summary: { learning_days: 1, scans_completed: 0, patterns_learned: 0, accuracy_pct: 90, intelligence_level: 'Calibrating', dismissed_count: 0, daily_history: [] }
    };
    const brain = res.brain_summary || {};
    const counts = res.counts || { error: 0, warning: 0, insight: 0 };
    const allItems = [...(res.findings || []), ...(res.insights || [])];
    const filtered = hubState.filter === 'all' ? allItems : allItems.filter((x) => x.severity === hubState.filter);
    const g = hubState.geminiConfig || {};
    const activeRuleCount = (hubState.rulesData.rules || []).filter((r) => r.is_active !== false).length;

    let tabHtml = '';
    if (hubState.tab === 'ask') {
      tabHtml = renderChatAndExcelTab();
    } else if (hubState.tab === 'rules') {
      tabHtml = renderConstantRulesTab();
    } else if (hubState.tab === 'findings') {
      tabHtml = `
        <div class="ai-hub-toolbar">
          <div class="ai-hub-filters">
            <button type="button" class="btn btn-xs ${hubState.filter === 'all' ? 'btn-primary' : ''}" data-hub-filter="all">All (${allItems.length})</button>
            <button type="button" class="btn btn-xs ${hubState.filter === 'error' ? 'btn-primary' : ''}" data-hub-filter="error">Critical Errors (${counts.error})</button>
            <button type="button" class="btn btn-xs ${hubState.filter === 'warning' ? 'btn-primary' : ''}" data-hub-filter="warning">Warnings (${counts.warning})</button>
            <button type="button" class="btn btn-xs ${hubState.filter === 'insight' ? 'btn-primary' : ''}" data-hub-filter="insight">Real-Time Insights (${counts.insight})</button>
          </div>
          <button type="button" class="btn btn-sm" id="btn-hub-read-all">Mark All Read</button>
        </div>
        ${filtered.length ? `
          <div class="ai-hub-list">
            ${filtered.map((it) => `
              <div class="ai-item ai-item-${esc(it.severity)} ai-hub-card">
                <div class="ai-item-top">
                  <span class="ai-sev-pill ai-sev-${esc(it.severity)}">${it.severity === 'error' ? 'Critical Error' : (it.severity === 'warning' ? 'Smart Warning' : 'Live Insight')}</span>
                  <span class="ai-conf-tag">${esc(it.confidence)}% AI confidence · Rule: ${esc(it.code)}</span>
                </div>
                <div class="ai-item-title">${esc(it.title)}</div>
                <div class="ai-item-msg">${esc(it.message)}</div>
                <div class="ai-item-tip"><strong>Suggested Improvement:</strong> ${esc(it.suggestion)}</div>
                <div class="ai-item-actions">
                  <button type="button" class="btn btn-primary btn-xs" data-hub-jump="${esc(it.target_view)}" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Jump &amp; Fix</button>
                  ${it.severity !== 'insight' ? `
                    <button type="button" class="btn btn-xs" data-hub-act="fixed" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Mark Fixed</button>
                    <button type="button" class="btn btn-xs" data-hub-act="dismiss" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Dismiss (Teach AI)</button>
                    <button type="button" class="btn btn-xs" data-hub-act="helpful" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Helpful</button>
                  ` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="card" style="text-align:center;padding:34px">
            <div style="font-size:28px;margin-bottom:6px">&#10003;</div>
            <h3 style="margin:0 0 6px">Zero Issues in This Filter</h3>
            <p style="margin:0;color:var(--muted);font-size:13px">On-device AI scanned your entire database in ${esc(res.scan_ms)}ms.</p>
          </div>
        `}
      `;
    } else if (hubState.tab === 'brain') {
      const hist = (brain.daily_history || []).slice(-14).reverse();
      const ruleStats = hubState.brainDetail?.rule_stats || {};
      const ruleRows = Object.entries(ruleStats);
      tabHtml = `
        <div class="ai-brain-note" style="margin-bottom:14px">
          <strong>How Simple HR AI Improves Day by Day:</strong> Every scan updates Welford rolling statistical baselines per company and employee inside <code>data/ai_sentinel_brain.json</code>.
        </div>
        <div class="card" style="margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <h3 style="margin:0">Daily Health &amp; Learning History</h3>
            <button type="button" class="btn btn-sm" id="btn-hub-restore-dismissed">Restore Dismissed (${esc(brain.dismissed_count || 0)})</button>
          </div>
          ${hist.length ? `
            <div class="ai-brain-hist">
              ${hist.map((d) => `
                <div class="ai-brain-hist-row">
                  <strong>${esc(d.date)}</strong>
                  <div class="ai-trend-bar"><span style="width:${Math.max(8, Math.min(100, Number(d.score || 0)))}%"></span></div>
                  <span><strong>${esc(d.score)}/100</strong> · ${esc(d.errors)} err · ${esc(d.warnings)} warn · ${esc(d.employees)} staff</span>
                </div>
              `).join('')}
            </div>
          ` : `<div style="color:var(--muted);font-size:13px">Run your first scan to start building daily history.</div>`}
        </div>
        <div class="card">
          <h3 style="margin:0 0 10px">Assistant Accuracy Rules</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Rule Code</th><th>Triggered</th><th>Fixed</th><th>Helpful</th><th>Dismissed</th><th>Adaptive Weight</th></tr></thead>
              <tbody>
                ${ruleRows.length ? ruleRows.map(([code, st]) => `
                  <tr>
                    <td><code>${esc(code)}</code></td>
                    <td>${esc(st.triggered || 0)}</td>
                    <td>${esc(st.fixed || 0)}</td>
                    <td>${esc(st.helpful || 0)}</td>
                    <td>${esc(st.dismissed || 0)}</td>
                    <td><strong>${esc(Number(st.weight || 1).toFixed(2))}×</strong></td>
                  </tr>
                `).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--muted)">No rule triggers recorded yet — your ledger is clean.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      tabHtml = renderGeminiSetupTab();
    }

    return `
      <section class="mod-hero mod-hero-indigo">
        <div class="mod-hero-main">
          <div class="mod-hero-eyebrow">${g.enabled ? `Gemini API Active (${esc(g.model)})` : 'On-Device Sentinel'} · ${activeRuleCount} Constant Rule(s)</div>
          <h2 class="mod-hero-title">Smart Assistant</h2>
          <p class="mod-hero-sub">Chat with Gemini API, upload biometric/attendance Excel files to rearrange &amp; calculate department-wise late marks automatically, and keep constant AI behavior rules saved by default.</p>
        </div>
        <div class="mod-hero-actions">
          <span class="badge ${g.enabled ? 'badge-pass' : 'badge-info'}">${g.enabled ? 'Gemini Ready' : 'Local Mode'}</span>
          <button type="button" class="btn btn-primary btn-sm" id="btn-hub-rescan">Run Live Scan</button>
          <button type="button" class="btn btn-sm" id="btn-hub-export-json">Export AI Report</button>
        </div>
      </section>

      <div class="ai-hub-kpis">
        <div class="kpi-card"><span>System Health</span><strong style="color:${res.health_score >= 90 ? '#059669' : (res.health_score >= 70 ? '#d97706' : '#dc2626')}">${esc(res.health_score)} / 100</strong></div>
        <div class="kpi-card"><span>Gemini API</span><strong style="color:${g.enabled ? '#059669' : 'var(--muted)'}">${g.enabled ? 'Connected' : 'Not Set'}</strong></div>
        <div class="kpi-card"><span>Constant Rules</span><strong>${activeRuleCount} Active</strong></div>
        <div class="kpi-card"><span>Critical Errors</span><strong style="color:${counts.error > 0 ? '#dc2626' : '#059669'}">${esc(counts.error)}</strong></div>
        <div class="kpi-card"><span>Smart Warnings</span><strong style="color:${counts.warning > 0 ? '#d97706' : '#059669'}">${esc(counts.warning)}</strong></div>
      </div>

      <div class="ai-hub-tabs" role="tablist">
        <button type="button" class="ai-tab ${hubState.tab === 'ask' ? 'active' : ''}" data-hub-tab="ask">Chat &amp; Excel Analyzer</button>
        <button type="button" class="ai-tab ${hubState.tab === 'rules' ? 'active' : ''}" data-hub-tab="rules">AI Rules (Constant · ${activeRuleCount})</button>
        <button type="button" class="ai-tab ${hubState.tab === 'findings' ? 'active' : ''}" data-hub-tab="findings">Alerts &amp; Fixes (${allItems.length})</button>
        <button type="button" class="ai-tab ${hubState.tab === 'brain' ? 'active' : ''}" data-hub-tab="brain">Health Trends</button>
        <button type="button" class="ai-tab ${hubState.tab === 'local' ? 'active' : ''}" data-hub-tab="local">Gemini API &amp; Engines</button>
      </div>

      <div class="ai-hub-body">${tabHtml}</div>
    `;
  }

  function refreshHubInPlace() {
    const root = document.getElementById('app-root');
    if (root && document.querySelector('.nav-btn.active')?.dataset.view === 'ai') {
      root.innerHTML = renderHubView();
      wireHubView();
    }
  }

  function wireHubView() {
    const root = document.getElementById('app-root');
    if (!root) return;

    root.querySelectorAll('[data-hub-tab]').forEach((b) => {
      b.onclick = async () => {
        hubState.tab = b.dataset.hubTab;
        if (hubState.tab === 'brain' && !hubState.brainDetail) {
          const bRes = await sentinelFetch('/api/ai/sentinel/brain');
          if (bRes.ok && bRes.data?.ok) hubState.brainDetail = bRes.data;
        }
        if (hubState.tab === 'local' && !hubState.localProviders) {
          const lRes = await sentinelFetch('/api/ai/local/status');
          if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
        }
        if ((hubState.tab === 'rules' || hubState.tab === 'local' || hubState.tab === 'ask') && !hubState.geminiConfig) {
          const mRes = await sentinelFetch('/api/ai/gemini/meta');
          if (mRes.ok && mRes.data?.ok) {
            hubState.geminiConfig = mRes.data.gemini;
            hubState.rulesData = mRes.data.rules;
            hubState.departments = mRes.data.departments || [];
            hubState.reports = mRes.data.reports || [];
          }
        }
        refreshHubInPlace();
      };
    });

    const jumpRulesBtn = root.querySelector('#btn-jump-rules-tab');
    if (jumpRulesBtn) jumpRulesBtn.onclick = () => { hubState.tab = 'rules'; refreshHubInPlace(); };

    const jumpGeminiBtn = root.querySelector('#btn-jump-gemini-setup');
    if (jumpGeminiBtn) jumpGeminiBtn.onclick = () => { hubState.tab = 'local'; refreshHubInPlace(); };

    root.querySelectorAll('[data-hub-filter]').forEach((b) => {
      b.onclick = () => { hubState.filter = b.dataset.hubFilter; refreshHubInPlace(); };
    });

    const rescan = root.querySelector('#btn-hub-rescan');
    if (rescan) {
      rescan.onclick = async () => {
        await loadHubData();
        refreshHubInPlace();
      };
    }

    const expBtn = root.querySelector('#btn-hub-export-json');
    if (expBtn) {
      expBtn.onclick = () => {
        const blob = new Blob([JSON.stringify(uiState.lastResult || {}, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SimpleHR_AI_Health_Report_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    }

    const readAll = root.querySelector('#btn-hub-read-all');
    if (readAll) {
      readAll.onclick = async () => {
        const ids = (uiState.lastResult?.findings || []).map((f) => f.id);
        await sendFeedback({ action: 'read_all', ids });
        await runScan({ triggerPopups: false, recordLearning: false });
        refreshHubInPlace();
      };
    }

    const restore = root.querySelector('#btn-hub-restore-dismissed');
    if (restore) {
      restore.onclick = async () => {
        await sendFeedback({ action: 'restore_all' });
        uiState.poppedIds.clear();
        await loadHubData();
        refreshHubInPlace();
      };
    }

    const chkLlm = root.querySelector('#btn-hub-check-llm');
    if (chkLlm) {
      chkLlm.onclick = async () => {
        const lRes = await sentinelFetch('/api/ai/local/status');
        if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
        refreshHubInPlace();
      };
    }

    root.querySelectorAll('[data-hub-jump]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.hubId) sendFeedback({ id: b.dataset.hubId, code: b.dataset.hubCode, action: 'read' });
        jumpToModule(b.dataset.hubJump);
      };
    });

    root.querySelectorAll('[data-hub-act]').forEach((b) => {
      b.onclick = async () => {
        await sendFeedback({ id: b.dataset.hubId, code: b.dataset.hubCode, action: b.dataset.hubAct });
        await loadHubData();
        refreshHubInPlace();
      };
    });

    // ---- Chat & Excel Analyzer Wiring ----
    const fileInput = root.querySelector('#ai-excel-upload');
    if (fileInput) {
      fileInput.onchange = () => {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const resultStr = String(reader.result || '');
          const base64 = resultStr.includes(',') ? resultStr.split(',')[1] : resultStr;
          hubState.pendingFile = { name: f.name, base64, size: f.size };
          notifyToast(`Attached "${f.name}" — send your command to analyze with Gemini.`);
          refreshHubInPlace();
        };
        reader.readAsDataURL(f);
      };
    }

    const clearFileBtn = root.querySelector('#btn-clear-ai-file');
    if (clearFileBtn) {
      clearFileBtn.onclick = () => { hubState.pendingFile = null; refreshHubInPlace(); };
    }

    const reportSel = root.querySelector('#ai-report-attach');
    if (reportSel) {
      reportSel.onchange = () => { hubState.selectedReportId = reportSel.value || ''; };
    }

    const askForm = root.querySelector('#ai-hub-ask-form');
    const askInput = root.querySelector('#ai-hub-ask-input');
    async function submitAsk(qText) {
      const q = String(qText || '').trim();
      if (!q && !hubState.pendingFile) {
        notifyToast('Type a command or attach an Excel attendance file first.', true);
        return;
      }
      hubState.chatBusy = true;
      refreshHubInPlace();
      try {
        const r = await sentinelFetch('/api/ai/gemini/chat', {
          method: 'POST',
          body: {
            message: q,
            month: window.HRMS_ACTIVE_MONTH?.() || '',
            file_base64: hubState.pendingFile ? hubState.pendingFile.base64 : '',
            filename: hubState.pendingFile ? hubState.pendingFile.name : '',
            report_id: hubState.selectedReportId || ''
          }
        });
        if (r.ok && r.data?.ok) {
          hubState.qaHistory.unshift(r.data);
          if (hubState.qaHistory.length > 10) hubState.qaHistory.pop();
          hubState.pendingFile = null;
        } else {
          notifyToast(r.data?.error || 'Assistant request failed', true);
        }
      } catch (err) {
        notifyToast(`Assistant error: ${err.message}`, true);
      } finally {
        hubState.chatBusy = false;
        refreshHubInPlace();
      }
    }
    if (askForm && askInput) {
      askForm.onsubmit = (e) => { e.preventDefault(); submitAsk(askInput.value); };
    }
    root.querySelectorAll('[data-ai-chip]').forEach((chip) => {
      chip.onclick = () => submitAsk(chip.dataset.aiChip);
    });

    root.querySelectorAll('[data-apply-att-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = hubState.qaHistory[Number(btn.dataset.applyAttIdx)];
        if (!item || !item.rearranged_attendance?.length) return;
        const ok = await askConfirm(
          'Apply Rearranged Attendance?',
          `Update monthly attendance & recalculate payroll for ${item.active_month} (${item.rearranged_attendance.length} rows)?`,
          'Apply to Payroll'
        );
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/apply-attendance', {
          method: 'POST',
          body: { month: item.active_month, rows: item.rearranged_attendance }
        });
        if (r.ok && r.data?.ok) {
          notifyToast(`Attendance applied for ${r.data.month}: ${r.data.updated_count} updated, ${r.data.created_count} added.`);
          if (typeof window.HRMS_V2?.reloadStore === 'function') await window.HRMS_V2.reloadStore();
          await runScan({ triggerPopups: false, recordLearning: true });
          refreshHubInPlace();
        } else {
          notifyToast(r.data?.error || 'Could not apply attendance', true);
        }
      };
    });

    root.querySelectorAll('[data-apply-fix-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const item = hubState.qaHistory[Number(btn.dataset.applyFixIdx)];
        if (!item || !item.proposed_fixes?.length) return;
        const ok = await askConfirm(
          'Apply Assistant Fixes?',
          `Apply ${item.proposed_fixes.length} proposed fix(es) to your Simple HR database?`,
          'Apply Fixes'
        );
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/apply-fixes', {
          method: 'POST',
          body: { month: item.active_month, fixes: item.proposed_fixes }
        });
        if (r.ok && r.data?.ok) {
          notifyToast(`Applied ${r.data.applied_count} fix(es) cleanly.`);
          if (typeof window.HRMS_V2?.reloadStore === 'function') await window.HRMS_V2.reloadStore();
          await runScan({ triggerPopups: false, recordLearning: true });
          refreshHubInPlace();
        } else {
          notifyToast(r.data?.error || 'Could not apply fixes', true);
        }
      };
    });

    // ---- Constant AI Rules Wiring ----
    const ruleScopeSel = root.querySelector('#rule-scope');
    const ruleDeptWrap = root.querySelector('#rule-dept-wrap');
    if (ruleScopeSel && ruleDeptWrap) {
      ruleScopeSel.onchange = () => {
        ruleDeptWrap.style.display = ruleScopeSel.value === 'department' ? '' : 'none';
      };
    }

    const templatePresets = [
      {
        title: 'Department Late Mark & Grace Rule',
        scope: 'department',
        department: hubState.departments[0] || 'Sales',
        category: 'attendance',
        instruction: 'Shift starts at 10:00 AM with 15 minutes grace time (up to 10:15 AM). Arrivals after 10:15 AM count as 1 late mark. Every 3 late marks deducts 0.5 day salary; 6 late marks deducts 1 full day.'
      },
      {
        title: 'Rearrange Messy Attendance Excel',
        scope: 'global',
        department: '',
        category: 'excel',
        instruction: 'Always match employees by code first, then closest name. Ignore blank/header rows, treat Sunday as weekly off, and output clean department-wise attendance totals with clear notes on every deduction.'
      },
      {
        title: 'Executive Report Formatting',
        scope: 'global',
        department: '',
        category: 'reports',
        instruction: 'When reviewing any payroll or attendance report, highlight department-wise totals, flag any employee with more than 3 late marks or sudden net-pay change over 15%, and use simple plain English.'
      }
    ];
    root.querySelectorAll('[data-rule-tpl]').forEach((b) => {
      b.onclick = () => {
        const tpl = templatePresets[Number(b.dataset.ruleTpl)];
        if (!tpl) return;
        hubState.editingRuleId = null;
        hubState.ruleDraft = { ...tpl, is_active: true };
        refreshHubInPlace();
      };
    });

    const cancelRuleBtn = root.querySelector('#btn-rule-cancel');
    if (cancelRuleBtn) {
      cancelRuleBtn.onclick = () => {
        hubState.editingRuleId = null;
        hubState.ruleDraft = { title: '', scope: 'global', department: '', category: 'attendance', instruction: '', is_active: true };
        refreshHubInPlace();
      };
    }

    const ruleForm = root.querySelector('#ai-rule-form');
    if (ruleForm) {
      ruleForm.onsubmit = async (e) => {
        e.preventDefault();
        const payload = {
          title: root.querySelector('#rule-title')?.value || '',
          scope: root.querySelector('#rule-scope')?.value || 'global',
          department: root.querySelector('#rule-dept')?.value || '',
          category: root.querySelector('#rule-category')?.value || 'attendance',
          instruction: root.querySelector('#rule-instruction')?.value || '',
          is_active: Boolean(root.querySelector('#rule-active')?.checked)
        };
        const isEdit = Boolean(hubState.editingRuleId);
        const url = isEdit ? `/api/ai/rules/${encodeURIComponent(hubState.editingRuleId)}` : '/api/ai/rules';
        const r = await sentinelFetch(url, { method: isEdit ? 'PUT' : 'POST', body: payload });
        if (r.ok && r.data?.ok) {
          hubState.rulesData = r.data;
          hubState.editingRuleId = null;
          hubState.ruleDraft = { title: '', scope: 'global', department: '', category: 'attendance', instruction: '', is_active: true };
          notifyToast(isEdit ? 'Constant rule updated.' : 'Constant rule saved — active by default.');
          refreshHubInPlace();
        } else {
          notifyToast(r.data?.error || 'Could not save rule', true);
        }
      };
    }

    root.querySelectorAll('[data-rule-toggle]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.ruleToggle;
        const curActive = b.dataset.ruleActive === '1';
        const r = await sentinelFetch(`/api/ai/rules/${encodeURIComponent(id)}`, { method: 'PUT', body: { is_active: !curActive } });
        if (r.ok && r.data?.ok) {
          hubState.rulesData = r.data;
          notifyToast(!curActive ? 'Rule activated by default.' : 'Rule paused.');
          refreshHubInPlace();
        }
      };
    });

    root.querySelectorAll('[data-rule-edit]').forEach((b) => {
      b.onclick = () => {
        const rule = (hubState.rulesData.rules || []).find((x) => x.id === b.dataset.ruleEdit);
        if (!rule) return;
        hubState.editingRuleId = rule.id;
        hubState.ruleDraft = {
          title: rule.title || '',
          scope: rule.scope || 'global',
          department: rule.department || '',
          category: rule.category || 'attendance',
          instruction: rule.instruction || '',
          is_active: rule.is_active !== false
        };
        refreshHubInPlace();
      };
    });

    root.querySelectorAll('[data-rule-del]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.ruleDel;
        const ok = await askConfirm('Delete Constant Rule?', 'Remove this rule permanently from Smart Assistant?', 'Delete Rule');
        if (!ok) return;
        const r = await sentinelFetch(`/api/ai/rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (r.ok && r.data?.ok) {
          hubState.rulesData = r.data;
          if (hubState.editingRuleId === id) hubState.editingRuleId = null;
          notifyToast('Rule deleted.');
          refreshHubInPlace();
        }
      };
    });

    // ---- Gemini API Config Wiring ----
    const gemForm = root.querySelector('#ai-gemini-config-form');
    if (gemForm) {
      gemForm.onsubmit = async (e) => {
        e.preventDefault();
        const apiKey = root.querySelector('#gemini-api-key')?.value || '';
        const model = root.querySelector('#gemini-model')?.value || 'gemini-3.5-flash-lite';
        const enabled = Boolean(root.querySelector('#gemini-enabled')?.checked);
        const autoApply = Boolean(root.querySelector('#gemini-auto-rules')?.checked);
        const r = await sentinelFetch('/api/ai/gemini/config', {
          method: 'POST',
          body: { api_key: apiKey, model, enabled, auto_apply_rules: autoApply }
        });
        if (r.ok && r.data?.ok) {
          hubState.geminiConfig = r.data.config;
          hubState.testBanner = { ok: true, message: 'Gemini settings saved securely (AES-256-GCM encrypted in data/).' };
          notifyToast('Gemini API settings saved.');
          refreshHubInPlace();
        } else {
          notifyToast(r.data?.error || 'Failed to save Gemini settings', true);
        }
      };
    }

    const testBtn = root.querySelector('#btn-gemini-test');
    if (testBtn) {
      testBtn.onclick = async () => {
        const apiKey = root.querySelector('#gemini-api-key')?.value || '';
        const model = root.querySelector('#gemini-model')?.value || hubState.geminiConfig?.model || 'gemini-3.5-flash-lite';
        hubState.testBanner = { ok: true, message: 'Testing Gemini API connection…' };
        refreshHubInPlace();
        const r = await sentinelFetch('/api/ai/gemini/test', { method: 'POST', body: { api_key: apiKey, model } });
        if (r.data?.config) hubState.geminiConfig = r.data.config;
        hubState.testBanner = {
          ok: Boolean(r.ok && r.data?.ok),
          message: r.ok && r.data?.ok ? (r.data.message || 'Connected!') : (r.data?.error || 'Connection failed')
        };
        refreshHubInPlace();
      };
    }

    const clearKeyBtn = root.querySelector('#btn-gemini-clear');
    if (clearKeyBtn) {
      clearKeyBtn.onclick = async () => {
        const ok = await askConfirm('Remove Gemini API Key?', 'Clear your saved Gemini API key from this device?', 'Remove Key');
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/config', { method: 'POST', body: { clear_api_key: true } });
        if (r.ok && r.data?.ok) {
          hubState.geminiConfig = r.data.config;
          hubState.testBanner = null;
          notifyToast('Gemini API key removed.');
          refreshHubInPlace();
        }
      };
    }
  }

  window.AI_SENTINEL = {
    start,
    scan: runScan,
    openPanel,
    closePanel,
    loadHubData,
    renderHubView,
    wireHubView,
    getLastResult: () => uiState.lastResult
  };
})();
