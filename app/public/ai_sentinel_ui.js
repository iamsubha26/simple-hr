'use strict';

// ============================================================================
// Simple HR — On-Device AI Sentinel Header Notification Center & Non-Blocking
// Live Error Pop-Up Controller (CSP-safe, Zero Inline Handlers)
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
    bellBtn.title = `AI Sentinel · Health ${res?.health_score ?? 100}/100 · ${counts.error} error(s), ${counts.warning} warning(s)`;
  }

  // Non-blocking corner pop-up card for newly discovered live errors/warnings
  function showNonBlockingPopup(item) {
    const stack = document.getElementById('ai-sentinel-popups');
    if (!stack || !item || uiState.poppedIds.has(item.id)) return;
    uiState.poppedIds.add(item.id);

    // Keep at most 3 non-blocking cards visible at once so we never clutter work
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
          <strong>100% On-Device Self-Learning:</strong> Simple HR AI Sentinel builds rolling statistical baselines (Welford mean/variance) for your company payroll and every employee, and tunes rule confidence from your Dismiss / Fixed / Helpful feedback — zero cloud data leaves your drive.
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
          <div style="font-size:12px;color:var(--muted);margin-top:4px">On-device AI scanned your live store &amp; database in ${esc(res.scan_ms)}ms.</div>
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
          <div class="ai-panel-title">AI Sentinel <span class="ai-level-pill">${esc(brain.intelligence_level || 'Adaptive')}</span></div>
          <div class="ai-panel-sub">On-Device · Health <strong>${esc(res.health_score)}/100</strong> · ${esc(res.scan_ms)}ms</div>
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

    // Wire panel interactions (strictly CSP-safe, zero inline handlers)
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
        const wrap = document.getElementById('ai-sentinel-wrap');
        if (wrap && wrap.style.display === 'none') return;
        runScan({ triggerPopups: true, recordLearning: false });
      }
    }, 45000);
  }

  // ============================================================================
  // Dedicated Full-Page AI Intelligence Hub (data-view="ai")
  // ============================================================================
  const hubState = {
    tab: 'findings', // findings | ask | brain | local
    filter: 'all',
    brainDetail: null,
    localProviders: null,
    qaHistory: []
  };

  async function loadHubData() {
    await runScan({ triggerPopups: false, recordLearning: true });
    const [bRes, lRes] = await Promise.all([
      sentinelFetch('/api/ai/sentinel/brain'),
      sentinelFetch('/api/ai/local/status')
    ]);
    if (bRes.ok && bRes.data?.ok) hubState.brainDetail = bRes.data;
    if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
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

    let tabHtml = '';
    if (hubState.tab === 'findings') {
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
    } else if (hubState.tab === 'ask') {
      const quickPrompts = [
        'Show all live errors and anomalies',
        'Show payroll summary and top salaries',
        'Who is missing bank details or UAN?',
        'Check PF, ESI and P.Tax compliance status',
        'Are my database and backups healthy?',
        'Show left employees pending FnF'
      ];
      tabHtml = `
        <div class="card ai-ask-box">
          <h3 style="margin:0 0 6px">Ask On-Device AI About Your Live Database</h3>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--muted)">100% private &amp; instant — queries your live store, payroll ledger, statutory totals, and backups locally without sending any data to the cloud.</p>
          <form id="ai-hub-ask-form" class="ai-ask-form">
            <input type="text" id="ai-hub-ask-input" placeholder="Ask e.g. 'Who is missing bank details?' or 'Show payroll cost breakdown'…" autocomplete="off" />
            <button type="submit" class="btn btn-primary btn-sm">Ask AI</button>
          </form>
          <div class="ai-ask-chips">
            ${quickPrompts.map((p) => `<button type="button" class="btn btn-xs ai-chip-btn" data-ai-chip="${esc(p)}">${esc(p)}</button>`).join('')}
          </div>
        </div>
        <div class="ai-ask-thread">
          ${hubState.qaHistory.length ? hubState.qaHistory.map((a) => `
            <div class="card ai-ask-answer">
              <div class="ai-item-top">
                <span class="ai-sev-pill ai-sev-insight">Q: ${esc(a.question)}</span>
                <span class="ai-conf-tag">${esc(a.latency_ms)}ms · On-Device</span>
              </div>
              <h4 style="margin:6px 0 4px">${esc(a.title)}</h4>
              <p style="margin:0 0 8px;font-size:13px">${esc(a.summary)}</p>
              <ul class="ai-ask-bullets">${(a.bullets || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
              ${a.target_view && a.target_view !== 'ai' ? `<button type="button" class="btn btn-xs btn-primary" data-hub-jump="${esc(a.target_view)}">Open Related Module</button>` : ''}
            </div>
          `).join('') : `
            <div class="card" style="text-align:center;padding:24px;color:var(--muted);font-size:13px">
              Click any quick prompt above or type your own question to get instant insights from your live database.
            </div>
          `}
        </div>
      `;
    } else if (hubState.tab === 'brain') {
      const hist = (brain.daily_history || []).slice(-14).reverse();
      const ruleStats = hubState.brainDetail?.rule_stats || {};
      const ruleRows = Object.entries(ruleStats);
      tabHtml = `
        <div class="ai-brain-note" style="margin-bottom:14px">
          <strong>How Simple HR AI Improves Day by Day:</strong> Every scan updates Welford rolling statistical baselines (mean &amp; variance) per company and per employee inside <code>data/ai_sentinel_brain.json</code>. Each time you click <em>Dismiss</em>, <em>Mark Fixed</em>, or <em>Helpful</em>, the engine adjusts rule precision weights automatically.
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
          <h3 style="margin:0 0 10px">Adaptive Rule Precision Weights</h3>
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
      const providers = hubState.localProviders?.providers || [];
      tabHtml = `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <div>
              <h3 style="margin:0">Optional Local LLM Engines (127.0.0.1 Loopback Only)</h3>
              <p style="margin:4px 0 0;font-size:12.5px;color:var(--muted)">Built-in AI Sentinel works 100% natively without any LLM installed. Local Ollama / oMLX / LM Studio is optional for bulk spreadsheet auto-fixing.</p>
            </div>
            <button type="button" class="btn btn-sm" id="btn-hub-check-llm">Re-check Local Engines</button>
          </div>
          <div class="ai-llm-grid">
            ${providers.length ? providers.map((p) => `
              <div class="ai-brain-stat">
                <span>${esc(p.name || p.id)} (${esc(p.endpoint || '127.0.0.1')})</span>
                <strong style="font-size:14px;color:${p.online ? '#059669' : 'var(--muted)'}">${p.online ? 'Online' : 'Not Running'}</strong>
                <span style="font-size:11px">${p.online && p.models?.length ? `Models: ${esc(p.models.slice(0, 3).join(', '))}` : 'Optional · Zero Cloud Calls'}</span>
              </div>
            `).join('') : `<div style="color:var(--muted);font-size:13px">Click "Re-check Local Engines" to probe 127.0.0.1 loopback providers.</div>`}
          </div>
        </div>
      `;
    }

    return `
      <section class="mod-hero mod-hero-indigo">
        <div class="mod-hero-main">
          <div class="mod-hero-eyebrow">100% On-Device · Zero Cloud · Self-Learning Sentinel</div>
          <h2 class="mod-hero-title">AI Intelligence Hub</h2>
          <p class="mod-hero-sub">Real-time payroll math verification, statistical anomaly detection, statutory compliance radar, and adaptive learning over your live database (${esc(res.scan_ms)}ms scan).</p>
        </div>
        <div class="mod-hero-actions">
          <span class="badge badge-info">${esc(brain.intelligence_level || 'Adaptive')}</span>
          <button type="button" class="btn btn-primary btn-sm" id="btn-hub-rescan">Run Live Scan</button>
          <button type="button" class="btn btn-sm" id="btn-hub-export-json">Export AI Report</button>
        </div>
      </section>

      <div class="ai-hub-kpis">
        <div class="kpi-card"><span>System Health</span><strong style="color:${res.health_score >= 90 ? '#059669' : (res.health_score >= 70 ? '#d97706' : '#dc2626')}">${esc(res.health_score)} / 100</strong></div>
        <div class="kpi-card"><span>Critical Errors</span><strong style="color:${counts.error > 0 ? '#dc2626' : '#059669'}">${esc(counts.error)}</strong></div>
        <div class="kpi-card"><span>Smart Warnings</span><strong style="color:${counts.warning > 0 ? '#d97706' : '#059669'}">${esc(counts.warning)}</strong></div>
        <div class="kpi-card"><span>Patterns Learned</span><strong>${esc(brain.patterns_learned || 0)}</strong></div>
        <div class="kpi-card"><span>AI Precision · Days</span><strong>${esc(brain.accuracy_pct || 90)}% · ${esc(brain.learning_days || 1)}d</strong></div>
      </div>

      <div class="ai-hub-tabs" role="tablist">
        <button type="button" class="ai-tab ${hubState.tab === 'findings' ? 'active' : ''}" data-hub-tab="findings">Live Findings &amp; Fixes (${allItems.length})</button>
        <button type="button" class="ai-tab ${hubState.tab === 'ask' ? 'active' : ''}" data-hub-tab="ask">Ask On-Device AI</button>
        <button type="button" class="ai-tab ${hubState.tab === 'brain' ? 'active' : ''}" data-hub-tab="brain">Self-Learning Brain &amp; Trends</button>
        <button type="button" class="ai-tab ${hubState.tab === 'local' ? 'active' : ''}" data-hub-tab="local">Local LLM Engines (127.0.0.1)</button>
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
        refreshHubInPlace();
      };
    });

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

    const askForm = root.querySelector('#ai-hub-ask-form');
    const askInput = root.querySelector('#ai-hub-ask-input');
    async function submitAsk(qText) {
      const q = String(qText || '').trim();
      if (!q) return;
      const r = await sentinelFetch('/api/ai/sentinel/ask', {
        method: 'POST',
        body: { question: q, month: window.HRMS_ACTIVE_MONTH?.() || '' }
      });
      if (r.ok && r.data?.ok) {
        hubState.qaHistory.unshift(r.data);
        if (hubState.qaHistory.length > 10) hubState.qaHistory.pop();
        refreshHubInPlace();
      }
    }
    if (askForm && askInput) {
      askForm.onsubmit = (e) => { e.preventDefault(); submitAsk(askInput.value); };
    }
    root.querySelectorAll('[data-ai-chip]').forEach((chip) => {
      chip.onclick = () => submitAsk(chip.dataset.aiChip);
    });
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

