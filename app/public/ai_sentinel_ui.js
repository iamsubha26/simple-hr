'use strict';

// ============================================================================
// Simple HR — Smart Assistant (Gemini Manager Modal + Multi-Key Vault +
// API Logs Manager + Constant Branch Rules + Excel Analyzer + Full-ERP Fixer)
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

  async function askPrompt(title, message, defaultValue = '', placeholder = '', confirmLabel = 'Save') {
    if (typeof window.uiPrompt === 'function') {
      return window.uiPrompt({ title, message, defaultValue, placeholder, confirmLabel });
    }
    return null;
  }

  function formatChatTime(iso) {
    if (!iso) return '';
    try {
      const d = new Date(iso);
      const now = new Date();
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
      if (sameDay) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (err) {
      console.warn('[AI UI] chat time warning:', err.message);
      return '';
    }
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

  function formatShortTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (err) {
      console.warn('[AI UI] time format warning:', err.message);
      return String(iso).slice(0, 19);
    }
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
        <button type="button" class="btn btn-xs" data-pop-dismiss="${esc(item.id)}" data-pop-code="${esc(item.code)}">Dismiss</button>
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
    if (!filtered.length) {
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
          <div class="ai-item-tip"><strong>Suggested Fix:</strong> ${esc(it.suggestion)}</div>
          <div class="ai-item-actions">
            <button type="button" class="btn btn-primary btn-xs" data-ai-jump="${esc(it.target_view)}" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Open Module</button>
            ${it.severity !== 'insight' ? `
              <button type="button" class="btn btn-xs" data-ai-act="fixed" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Mark Fixed</button>
              <button type="button" class="btn btn-xs" data-ai-act="dismiss" data-ai-id="${esc(it.id)}" data-ai-code="${esc(it.code)}">Dismiss</button>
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
          <button type="button" class="btn btn-xs btn-primary" id="btn-panel-open-modal">Gemini Keys</button>
          <button type="button" class="btn btn-xs" id="btn-ai-rescan" title="Run live scan now">Scan</button>
        </div>
      </div>
      <div class="ai-panel-tabs" role="tablist">
        <button type="button" class="ai-tab ${uiState.activeTab === 'all' ? 'active' : ''}" data-ai-tab="all">All (${allItems.length})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'error' ? 'active' : ''}" data-ai-tab="error">Errors (${counts.error})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'warning' ? 'active' : ''}" data-ai-tab="warning">Warnings (${counts.warning})</button>
        <button type="button" class="ai-tab ${uiState.activeTab === 'insight' ? 'active' : ''}" data-ai-tab="insight">Insights (${counts.insight})</button>
      </div>
      <div class="ai-panel-body">${bodyHtml}</div>
    `;

    panel.querySelectorAll('[data-ai-tab]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); uiState.activeTab = b.dataset.aiTab; renderPanel(); };
    });
    const openModalBtn = panel.querySelector('#btn-panel-open-modal');
    if (openModalBtn) {
      openModalBtn.onclick = (e) => { e.stopPropagation(); closePanel(); openGeminiModal('keys'); };
    }
    const rescanBtn = panel.querySelector('#btn-ai-rescan');
    if (rescanBtn) rescanBtn.onclick = (e) => { e.stopPropagation(); runScan({ triggerPopups: false, recordLearning: true }); };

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
        if ((e.metaKey || e.ctrlKey) && String(e.key || '').toLowerCase() === 'j') {
          e.preventDefault();
          toggleCopilot();
          return;
        }
        if (e.key === 'Escape') {
          if (hubState.modalOpen) closeGeminiModal();
          else if (hubState.copilotOpen) closeCopilot();
          else if (uiState.panelOpen) closePanel();
        }
      });
    }

    ensureCopilotMount();
    renderCopilotFab();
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
  // Hub State & Gemini Manager Modal State
  // ============================================================================
  const hubState = {
    tab: 'ask', // 'ask' | 'rules' | 'health'
    filter: 'all',
    brainDetail: null,
    localProviders: null,
    geminiConfig: null,
    rulesData: { rules: [], active_count: 0, total_count: 0, categories: [] },
    logsData: { logs: [], stats: { total: 0, success: 0, errors: 0, avg_latency_ms: 0, total_tokens: 0 } },
    logFilter: 'all',
    branches: [],
    departments: [],
    reports: [],
    chatThreads: [],
    activeThreadId: '',
    activeThread: null,
    useMemory: true,
    chatSearch: '',
    sidebarOpenMobile: false,
    pendingUserBubble: null,
    composerDraft: '',
    pendingFile: null,
    selectedReportId: '',
    chatBusy: false,
    editingRuleId: null,
    ruleDraft: { title: '', scope: 'global', branch: '', category: 'attendance', instruction: '', is_active: true },
    testBanner: null,
    modalOpen: false,
    modalTab: 'keys', // 'keys' | 'logs' | 'local'
    modalBusy: false,
    copilotOpen: false,
    copilotLoaded: false,
    currentView: 'dashboard'
  };

  function saveLastThreadId(id) {
    try {
      if (id) localStorage.setItem('simplehr_ai_last_thread_v1', String(id));
      else localStorage.removeItem('simplehr_ai_last_thread_v1');
    } catch (err) { console.warn('Last thread save skipped:', err.message); }
  }

  function readLastThreadId() {
    try { return localStorage.getItem('simplehr_ai_last_thread_v1') || ''; } catch (err) { console.warn('Last thread read skipped:', err.message); return ''; }
  }

  async function loadChatThread(threadId) {
    if (!threadId) {
      hubState.activeThreadId = '';
      hubState.activeThread = null;
      saveLastThreadId('');
      return null;
    }
    const r = await sentinelFetch(`/api/ai/chats/${encodeURIComponent(threadId)}`);
    if (r.ok && r.data?.ok && r.data.thread) {
      hubState.activeThreadId = r.data.thread.id;
      hubState.activeThread = r.data.thread;
      saveLastThreadId(r.data.thread.id);
      return r.data.thread;
    }
    return null;
  }

  async function refreshGeminiMeta() {
    const mRes = await sentinelFetch('/api/ai/gemini/meta');
    if (mRes.ok && mRes.data?.ok) {
      hubState.geminiConfig = mRes.data.gemini || null;
      hubState.rulesData = mRes.data.rules || { rules: [], active_count: 0, total_count: 0, categories: [] };
      hubState.logsData = mRes.data.logs || hubState.logsData;
      hubState.branches = mRes.data.branches || [];
      hubState.departments = mRes.data.departments || [];
      hubState.reports = mRes.data.reports || [];
      hubState.chatThreads = Array.isArray(mRes.data.chat_threads) ? mRes.data.chat_threads : [];
      if (hubState.activeThreadId && !hubState.chatThreads.some((t) => t.id === hubState.activeThreadId)) {
        hubState.activeThreadId = '';
        hubState.activeThread = null;
      }
      if (!hubState.activeThreadId && hubState.chatThreads.length && !hubState.activeThread) {
        const savedId = readLastThreadId();
        const targetId = savedId && hubState.chatThreads.some((t) => t.id === savedId) ? savedId : hubState.chatThreads[0].id;
        await loadChatThread(targetId);
      }
    }
  }

  async function refreshGeminiLogs() {
    const q = new URLSearchParams({ status: hubState.logFilter, limit: '100' });
    const lRes = await sentinelFetch(`/api/ai/gemini/logs?${q.toString()}`);
    if (lRes.ok && lRes.data?.ok) hubState.logsData = lRes.data;
  }

  async function loadHubData() {
    await runScan({ triggerPopups: false, recordLearning: true });
    const [bRes, lRes] = await Promise.all([
      sentinelFetch('/api/ai/sentinel/brain'),
      sentinelFetch('/api/ai/local/status'),
      refreshGeminiMeta()
    ]);
    if (bRes.ok && bRes.data?.ok) hubState.brainDetail = bRes.data;
    if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
  }

  function getGeminiStatusBadge(g) {
    const cfg = g || {};
    if (cfg.key_looks_invalid) return { cls: 'badge-err', text: 'Invalid Key' };
    if (cfg.last_test_status === 'ok' && cfg.enabled) return { cls: 'badge-pass', text: 'Connected & Live' };
    if (cfg.last_test_status === 'error') return { cls: 'badge-err', text: 'Connection Issue' };
    if (cfg.enabled && cfg.has_api_key) return { cls: 'badge-info', text: 'Ready (Untested)' };
    if (cfg.has_api_key) return { cls: 'badge-warn', text: 'Paused' };
    return { cls: 'badge-warn', text: 'Not Connected' };
  }

  // ============================================================================
  // Sleek Gemini Manager Modal (API Keys Manager + API Logs Manager + Model)
  // ============================================================================
  function ensureModalElement() {
    let el = document.getElementById('gemini-manager-modal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'gemini-manager-modal';
      el.className = 'gem-modal-backdrop open';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', 'Gemini API & Logs Manager');
      document.body.appendChild(el);
    }
    return el;
  }

  async function openGeminiModal(tab = 'keys') {
    hubState.modalOpen = true;
    hubState.modalTab = tab || 'keys';
    hubState.testBanner = null;
    renderGeminiModal();
    await refreshGeminiMeta();
    if (hubState.modalTab === 'logs') await refreshGeminiLogs();
    if (hubState.modalTab === 'local' && !hubState.localProviders) {
      const lRes = await sentinelFetch('/api/ai/local/status');
      if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
    }
    if (hubState.modalOpen) renderGeminiModal();
  }

  function closeGeminiModal() {
    hubState.modalOpen = false;
    const el = document.getElementById('gemini-manager-modal');
    if (el) el.remove();
    refreshHubInPlace();
  }

  function renderGeminiModal() {
    if (!hubState.modalOpen) return;
    const modal = ensureModalElement();
    const g = hubState.geminiConfig || {
      enabled: false,
      model: 'gemini-3.5-flash-lite',
      has_api_key: false,
      api_keys: [],
      auto_apply_rules: true,
      auto_failover: true,
      supported_models: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fast & Recommended)' },
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Smart & Complex Excel)' },
        { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Legacy Compatible)' }
      ]
    };
    const badge = getGeminiStatusBadge(g);
    const keys = Array.isArray(g.api_keys) ? g.api_keys : [];
    const logs = hubState.logsData?.logs || [];
    const stats = hubState.logsData?.stats || { total: 0, success: 0, errors: 0, avg_latency_ms: 0, total_tokens: 0 };
    const providers = hubState.localProviders?.providers || [];

    let bodyHtml = '';
    if (hubState.modalTab === 'keys') {
      bodyHtml = `
        <div class="gem-modal-section">
          <div class="gem-sec-head">
            <div>
              <h4>1. Add Gemini API Key</h4>
              <p class="muted">Paste your key from Google AI Studio (aistudio.google.com/apikey). It encrypts with AES-256-GCM inside <code>data/</code>, activates automatically, and runs a live test.</p>
            </div>
          </div>
          <form id="ai-gemini-add-key-form" class="gem-add-key-row">
            <input type="text" id="gem-new-key-label" placeholder="Key Name (e.g. Primary Key)" value="" />
            <input type="password" id="gem-new-key-val" placeholder="Paste API Key (AQ.… or AIza…)" autocomplete="off" required />
            <button type="submit" class="btn btn-primary btn-sm" ${hubState.modalBusy ? 'disabled' : ''}>${hubState.modalBusy ? 'Saving & Testing…' : 'Save & Test Key'}</button>
          </form>
        </div>

        ${hubState.testBanner ? `
          <div class="ai-test-banner ${hubState.testBanner.ok ? 'ok' : 'err'}" style="margin-bottom:14px">
            <strong>${hubState.testBanner.ok ? 'Connected:' : 'Error:'}</strong> ${esc(hubState.testBanner.message)}
          </div>
        ` : (g.last_test_message ? `
          <div class="ai-test-banner ${g.last_test_status === 'ok' ? 'ok' : 'err'}" style="margin-bottom:14px">
            <strong>Last Check:</strong> ${esc(g.last_test_message)}
          </div>
        ` : '')}

        <div class="gem-modal-section">
          <div class="gem-sec-head">
            <h4>2. Saved API Keys (${keys.length})</h4>
            <span class="muted" style="font-size:12px">Add a backup key for automatic quota failover</span>
          </div>
          ${keys.length ? `
            <div class="gem-keys-list">
              ${keys.map((k) => `
                <div class="gem-key-card ${k.is_active ? 'gem-key-active' : ''}">
                  <div class="gem-key-main">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <strong>${esc(k.label)}</strong>
                      <code>${esc(k.masked)}</code>
                      ${k.is_active ? `<span class="badge badge-pass">Active</span>` : `<span class="badge">Standby</span>`}
                      ${k.last_status === 'ok' ? `<span class="badge badge-pass">Verified</span>` : (k.last_status === 'error' ? `<span class="badge badge-err">Error</span>` : '')}
                    </div>
                    <div class="gem-key-meta">
                      Calls: <strong>${esc(k.usage_count || 0)}</strong> · Last used: ${esc(formatShortTime(k.last_used_at))}
                      ${k.last_error ? ` · <span style="color:#dc2626">${esc(k.last_error)}</span>` : ''}
                    </div>
                  </div>
                  <div class="gem-key-actions">
                    ${!k.is_active ? `<button type="button" class="btn btn-xs btn-primary" data-key-activate="${esc(k.id)}">Use Key</button>` : ''}
                    <button type="button" class="btn btn-xs" data-key-test="${esc(k.id)}" ${hubState.modalBusy ? 'disabled' : ''}>Test</button>
                    <button type="button" class="btn btn-xs" data-key-del="${esc(k.id)}">Delete</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `
            <div class="gem-empty-box">No API keys saved yet. Paste your Gemini API key above to connect.</div>
          `}
        </div>

        <form id="ai-gemini-config-form" class="gem-modal-section" style="margin-bottom:0">
          <div class="gem-sec-head">
            <h4>3. Model &amp; Behavior Settings</h4>
          </div>
          <div class="gem-settings-row">
            <div class="field" style="flex:1;min-width:220px">
              <label for="gemini-model">Gemini Model</label>
              <select id="gemini-model">
                ${(g.supported_models || []).map((m) => `<option value="${esc(m.id)}" ${g.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
              </select>
            </div>
            <div class="gem-checks-col">
              <label class="ai-check-label">
                <input type="checkbox" id="gemini-enabled" ${g.enabled ? 'checked' : ''} />
                <span>Gemini API Active in Smart Assistant</span>
              </label>
              <label class="ai-check-label">
                <input type="checkbox" id="gemini-auto-rules" ${g.auto_apply_rules !== false ? 'checked' : ''} />
                <span>Auto-apply Constant Branch Rules on every request</span>
              </label>
              <label class="ai-check-label">
                <input type="checkbox" id="gemini-auto-failover" ${g.auto_failover !== false ? 'checked' : ''} />
                <span>Auto-switch to backup key if quota/rate limit hits</span>
              </label>
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
            <button type="submit" class="btn btn-primary btn-sm">Save Model Settings</button>
          </div>
        </form>
      `;
    } else if (hubState.modalTab === 'logs') {
      bodyHtml = `
        <div class="gem-log-stats">
          <div class="kpi-card"><span>Total Calls</span><strong>${esc(stats.total)}</strong></div>
          <div class="kpi-card"><span>Success</span><strong style="color:#059669">${esc(stats.success)}</strong></div>
          <div class="kpi-card"><span>Errors</span><strong style="color:${stats.errors > 0 ? '#dc2626' : '#059669'}">${esc(stats.errors)}</strong></div>
          <div class="kpi-card"><span>Avg Speed</span><strong>${esc(stats.avg_latency_ms)}ms</strong></div>
          <div class="kpi-card"><span>Tokens Used</span><strong>${esc(stats.total_tokens)}</strong></div>
        </div>

        <div class="gem-log-toolbar">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-xs ${hubState.logFilter === 'all' ? 'btn-primary' : ''}" data-log-filter="all">All</button>
            <button type="button" class="btn btn-xs ${hubState.logFilter === 'ok' ? 'btn-primary' : ''}" data-log-filter="ok">Success</button>
            <button type="button" class="btn btn-xs ${hubState.logFilter === 'error' ? 'btn-primary' : ''}" data-log-filter="error">Errors</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-xs" id="btn-logs-refresh">Refresh</button>
            <button type="button" class="btn btn-xs" id="btn-logs-export">Export JSON</button>
            <button type="button" class="btn btn-xs" id="btn-logs-clear">Clear Logs</button>
          </div>
        </div>

        ${logs.length ? `
          <div class="table-wrap" style="max-height:340px;overflow:auto">
            <table>
              <thead>
                <tr><th>Time</th><th>Action</th><th>Key</th><th>Model</th><th>Status</th><th>Speed</th><th>Tokens</th><th>Details</th></tr>
              </thead>
              <tbody>
                ${logs.map((l) => `
                  <tr>
                    <td style="white-space:nowrap;font-size:11.5px">${esc(formatShortTime(l.ts))}</td>
                    <td><code>${esc(l.action)}</code></td>
                    <td style="font-size:12px">${esc(l.key_label)}</td>
                    <td style="font-size:11.5px">${esc(l.model)}</td>
                    <td><span class="badge ${l.ok ? 'badge-pass' : 'badge-err'}">${l.ok ? 'OK' : `ERR ${l.status_code || ''}`}</span></td>
                    <td style="white-space:nowrap">${esc(l.latency_ms)}ms</td>
                    <td style="white-space:nowrap">${esc((l.input_tokens || 0) + (l.output_tokens || 0))}</td>
                    <td style="font-size:11.5px;max-width:260px">${esc(l.ok ? (l.filename ? `${l.filename} · ${l.summary}` : l.summary) : l.error)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `
          <div class="gem-empty-box">No Gemini API calls logged yet. Test a key or send a chat command to see live logs here.</div>
        `}
      `;
    } else {
      bodyHtml = `
        <div class="gem-modal-section" style="margin-bottom:0">
          <div class="gem-sec-head">
            <div>
              <h4>Optional Offline AI Engines (127.0.0.1)</h4>
              <p class="muted">Built-in AI Sentinel works 100% offline. Local Ollama / oMLX / LM Studio is optional for offline bulk spreadsheet fixes.</p>
            </div>
            <button type="button" class="btn btn-xs" id="btn-modal-check-llm">Re-check</button>
          </div>
          <div class="ai-llm-grid">
            ${providers.length ? providers.map((p) => `
              <div class="ai-brain-stat">
                <span>${esc(p.name || p.id)} (${esc(p.endpoint || '127.0.0.1')})</span>
                <strong style="font-size:14px;color:${p.online ? '#059669' : 'var(--muted)'}">${p.online ? 'Online' : 'Not Running'}</strong>
                <span style="font-size:11px">${p.online && p.models?.length ? `Models: ${esc(p.models.slice(0, 3).join(', '))}` : 'Optional · Local Loopback'}</span>
              </div>
            `).join('') : `<div class="gem-empty-box">Click Re-check to scan for local AI servers on 127.0.0.1.</div>`}
          </div>
        </div>
      `;
    }

    modal.innerHTML = `
      <div class="gem-modal-dialog">
        <div class="gem-modal-head">
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <h3 style="margin:0">Gemini Manager</h3>
              <span class="badge ${badge.cls}">${esc(badge.text)}</span>
            </div>
            <p style="margin:3px 0 0;font-size:12px;color:var(--muted)">Manage API keys, switch models, and inspect live API logs in one simple place.</p>
          </div>
          <button type="button" class="gem-modal-close" id="btn-gem-modal-close" aria-label="Close modal">&times;</button>
        </div>

        <div class="gem-modal-tabs" role="tablist">
          <button type="button" class="ai-tab ${hubState.modalTab === 'keys' ? 'active' : ''}" data-modal-tab="keys">API Keys &amp; Model (${keys.length})</button>
          <button type="button" class="ai-tab ${hubState.modalTab === 'logs' ? 'active' : ''}" data-modal-tab="logs">API Logs (${stats.total})</button>
          <button type="button" class="ai-tab ${hubState.modalTab === 'local' ? 'active' : ''}" data-modal-tab="local">Offline Engines</button>
        </div>

        <div class="gem-modal-body">${bodyHtml}</div>
      </div>
    `;

    // Wire backdrop & close
    modal.onclick = (e) => {
      if (e.target === modal) closeGeminiModal();
    };
    const closeBtn = modal.querySelector('#btn-gem-modal-close');
    if (closeBtn) closeBtn.onclick = closeGeminiModal;

    modal.querySelectorAll('[data-modal-tab]').forEach((b) => {
      b.onclick = async () => {
        hubState.modalTab = b.dataset.modalTab;
        if (hubState.modalTab === 'logs') await refreshGeminiLogs();
        if (hubState.modalTab === 'local' && !hubState.localProviders) {
          const lRes = await sentinelFetch('/api/ai/local/status');
          if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
        }
        renderGeminiModal();
      };
    });

    // Add Key + Auto-Enable + Auto-Test
    const addKeyForm = modal.querySelector('#ai-gemini-add-key-form');
    if (addKeyForm) {
      addKeyForm.onsubmit = async (e) => {
        e.preventDefault();
        const label = modal.querySelector('#gem-new-key-label')?.value || '';
        const apiKey = modal.querySelector('#gem-new-key-val')?.value || '';
        const model = modal.querySelector('#gemini-model')?.value || hubState.geminiConfig?.model || 'gemini-3.5-flash-lite';
        hubState.modalBusy = true;
        hubState.testBanner = { ok: true, message: 'Encrypting key and testing live Gemini connection…' };
        renderGeminiModal();
        try {
          const r = await sentinelFetch('/api/ai/gemini/keys', {
            method: 'POST',
            body: { label, api_key: apiKey, model, make_active: true, auto_test: true }
          });
          if (r.ok && r.data?.ok) {
            hubState.geminiConfig = r.data.config;
            const t = r.data.test;
            hubState.testBanner = {
              ok: Boolean(t ? t.ok : true),
              message: t ? (t.ok ? t.message : `Key saved, but test failed: ${t.error}`) : 'API key saved and activated!'
            };
            notifyToast(t && t.ok ? 'Gemini API key saved and connected!' : 'Key saved — check test message.');
          } else {
            hubState.testBanner = { ok: false, message: r.data?.error || 'Could not save API key' };
            notifyToast(r.data?.error || 'Could not save API key', true);
          }
        } catch (err) {
          hubState.testBanner = { ok: false, message: err.message };
        } finally {
          hubState.modalBusy = false;
          await refreshGeminiLogs();
          renderGeminiModal();
        }
      };
    }

    modal.querySelectorAll('[data-key-activate]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.keyActivate;
        const r = await sentinelFetch(`/api/ai/gemini/keys/${encodeURIComponent(id)}/activate`, { method: 'POST', body: {} });
        if (r.ok && r.data?.ok) {
          hubState.geminiConfig = r.data.config;
          notifyToast('Active Gemini API key switched.');
          renderGeminiModal();
        }
      };
    });

    modal.querySelectorAll('[data-key-test]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.keyTest;
        const model = modal.querySelector('#gemini-model')?.value || hubState.geminiConfig?.model || 'gemini-3.5-flash-lite';
        hubState.modalBusy = true;
        hubState.testBanner = { ok: true, message: `Testing connection with ${model}…` };
        renderGeminiModal();
        const r = await sentinelFetch('/api/ai/gemini/test', { method: 'POST', body: { key_id: id, model } });
        if (r.data?.config) hubState.geminiConfig = r.data.config;
        hubState.testBanner = {
          ok: Boolean(r.ok && r.data?.ok),
          message: r.ok && r.data?.ok ? (r.data.message || 'Connected!') : (r.data?.error || 'Connection failed')
        };
        hubState.modalBusy = false;
        await refreshGeminiLogs();
        renderGeminiModal();
      };
    });

    modal.querySelectorAll('[data-key-del]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.keyDel;
        const ok = await askConfirm('Delete API Key?', 'Remove this encrypted Gemini API key from your vault?', 'Delete Key');
        if (!ok) return;
        const r = await sentinelFetch(`/api/ai/gemini/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (r.ok && r.data?.ok) {
          hubState.geminiConfig = r.data.config;
          hubState.testBanner = null;
          notifyToast('API key deleted.');
          renderGeminiModal();
        }
      };
    });

    const cfgForm = modal.querySelector('#ai-gemini-config-form');
    if (cfgForm) {
      cfgForm.onsubmit = async (e) => {
        e.preventDefault();
        const model = modal.querySelector('#gemini-model')?.value || 'gemini-3.5-flash-lite';
        const enabled = Boolean(modal.querySelector('#gemini-enabled')?.checked);
        const autoApply = Boolean(modal.querySelector('#gemini-auto-rules')?.checked);
        const autoFailover = Boolean(modal.querySelector('#gemini-auto-failover')?.checked);
        const r = await sentinelFetch('/api/ai/gemini/config', {
          method: 'POST',
          body: { model, enabled, auto_apply_rules: autoApply, auto_failover: autoFailover }
        });
        if (r.ok && r.data?.ok) {
          hubState.geminiConfig = r.data.config;
          notifyToast('Gemini model & behavior settings saved.');
          renderGeminiModal();
        } else {
          notifyToast(r.data?.error || 'Failed to save settings', true);
        }
      };
    }

    // Logs controls
    modal.querySelectorAll('[data-log-filter]').forEach((b) => {
      b.onclick = async () => {
        hubState.logFilter = b.dataset.logFilter;
        await refreshGeminiLogs();
        renderGeminiModal();
      };
    });
    const refLogs = modal.querySelector('#btn-logs-refresh');
    if (refLogs) {
      refLogs.onclick = async () => { await refreshGeminiLogs(); renderGeminiModal(); };
    }
    const expLogs = modal.querySelector('#btn-logs-export');
    if (expLogs) {
      expLogs.onclick = () => {
        const blob = new Blob([JSON.stringify(hubState.logsData || {}, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SimpleHR_Gemini_Logs_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
    }
    const clrLogs = modal.querySelector('#btn-logs-clear');
    if (clrLogs) {
      clrLogs.onclick = async () => {
        const ok = await askConfirm('Clear Gemini Logs?', 'Delete all saved Gemini API call logs?', 'Clear Logs');
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/logs', { method: 'DELETE' });
        if (r.ok && r.data?.ok) {
          hubState.logsData = r.data;
          notifyToast('Gemini API logs cleared.');
          renderGeminiModal();
        }
      };
    }

    const chkLlm = modal.querySelector('#btn-modal-check-llm');
    if (chkLlm) {
      chkLlm.onclick = async () => {
        const lRes = await sentinelFetch('/api/ai/local/status');
        if (lRes.ok && lRes.data?.ok) hubState.localProviders = lRes.data;
        renderGeminiModal();
      };
    }
  }

  // ============================================================================
  // Main Smart Assistant Tabs (Simplified to 3 Clean Tabs)
  // ============================================================================
  function renderAssistantBubbleBody(m, activeMonth) {
    const a = m.result || {};
    const engineLabel = a.engine === 'gemini-api' ? `Gemini · ${esc(a.model || 'flash')}` : 'On-Device Mode';
    return `
      <div class="ai-msg-meta-row">
        <span class="ai-msg-engine-pill ${a.engine === 'gemini-api' ? 'is-gemini' : ''}">${engineLabel}</span>
        ${a.latency_ms ? `<span class="ai-msg-meta-dim">${esc(a.latency_ms)}ms</span>` : ''}
        <span class="ai-msg-meta-dim">${esc(formatChatTime(m.ts))}</span>
        <button type="button" class="ai-msg-copy-btn" data-copy-msg-id="${esc(m.id)}" title="Copy answer">Copy</button>
      </div>
      ${a.file_info ? `<div class="ai-meta-strip">&#128196; File analyzed: <strong>${esc(a.file_info.filename)}</strong> (${esc(a.file_info.total_rows)} rows · Sheets: ${esc((a.file_info.sheet_names || []).join(', '))})</div>` : ''}
      ${a.rules_applied && a.rules_applied.length ? `
        <div class="ai-rules-applied-bar">
          <span>Constant Rules:</span>
          ${a.rules_applied.map((r) => `<span class="badge badge-info">${r.scope === 'branch' ? `${esc(r.branch)}: ` : (r.scope === 'department' ? `${esc(r.department)}: ` : 'Global: ')}${esc(r.title)}</span>`).join('')}
        </div>
      ` : ''}
      ${a.title ? `<h4 class="ai-msg-title">${esc(a.title)}</h4>` : ''}
      <p class="ai-msg-summary">${esc(a.summary || m.text || '')}</p>
      ${a.bullets && a.bullets.length ? `<ul class="ai-ask-bullets">${a.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}

      ${((a.branch_summary && a.branch_summary.length) || (a.department_summary && a.department_summary.length)) ? `
        <div class="ai-dept-summary-grid">
          ${((a.branch_summary && a.branch_summary.length) ? a.branch_summary : a.department_summary).map((d) => `
            <div class="ai-brain-stat">
              <span>${esc(d.branch || d.department)} (${esc(d.employees)} staff)</span>
              <strong>${esc(d.total_late_marks ?? 0)} late · ${esc(d.avg_payable_days ?? '-')} avg days</strong>
              <span style="font-size:11px;color:var(--muted)">${esc(d.rule_applied || '')}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${a.rearranged_attendance && a.rearranged_attendance.length ? `
        <div class="ai-preview-section">
          <div class="ai-preview-head">
            <strong>Rearranged Attendance (${a.rearranged_attendance.length} staff · ${esc(a.active_month || activeMonth)})</strong>
            <button type="button" class="btn btn-primary btn-xs" data-apply-att-msg-id="${esc(m.id)}">Apply to Attendance &amp; Payroll</button>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th><th>Employee</th><th>Branch</th><th>Department</th><th>Present</th><th>Absent</th><th>Late Marks</th><th>Late Ded.</th><th>Paid Leave</th><th>Payable Days</th><th>Match</th><th>Notes</th>
                </tr>
              </thead>
              <tbody>
                ${a.rearranged_attendance.map((row) => `
                  <tr>
                    <td><code>${esc(row.employee_code || '-')}</code></td>
                    <td><strong>${esc(row.employee_name)}</strong></td>
                    <td>${esc(row.branch || '-')}</td>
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
            <strong>Proposed ERP Fixes (${a.proposed_fixes.length})</strong>
            <button type="button" class="btn btn-primary btn-xs" data-apply-fix-msg-id="${esc(m.id)}">Apply All Fixes</button>
          </div>
          <div class="ai-fix-list">
            ${a.proposed_fixes.map((f) => `
              <div class="ai-fix-row">
                <div>
                  <strong>${esc(f.label)}</strong>
                  <div style="font-size:12px;color:var(--muted)">${esc(f.reason || '')} ${f.field ? `(<code>${esc(f.field)}</code> → <strong>${esc(typeof f.new_value === 'object' ? JSON.stringify(f.new_value) : f.new_value)}</strong>)` : ''}</div>
                </div>
                <span class="badge badge-info">${esc(f.type.replace(/_/g, ' '))}</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      ${a.target_view && a.target_view !== 'ai' ? `<div style="margin-top:10px"><button type="button" class="btn btn-xs" data-hub-jump="${esc(a.target_view)}">Open Related Module</button></div>` : ''}
    `;
  }

  function renderChatAndExcelTab() {
    const g = hubState.geminiConfig || {};
    const badge = getGeminiStatusBadge(g);
    const activeRules = (hubState.rulesData.rules || []).filter((r) => r.is_active !== false);
    const activeMonth = window.HRMS_ACTIVE_MONTH?.() || '';
    const searchQ = String(hubState.chatSearch || '').trim().toLowerCase();
    const visibleThreads = (hubState.chatThreads || []).filter((t) => {
      if (!searchQ) return true;
      return String(t.title || '').toLowerCase().includes(searchQ) || String(t.preview || '').toLowerCase().includes(searchQ);
    });
    const activeThread = hubState.activeThread;
    const messages = Array.isArray(activeThread?.messages) ? activeThread.messages : [];
    const reportLabel = hubState.selectedReportId
      ? ((hubState.reports || []).find((r) => r.id === hubState.selectedReportId)?.title || hubState.selectedReportId)
      : '';

    const starterCards = [
      { icon: '&#128269;', label: 'Full ERP Health & Fixes', prompt: 'Scan my full ERP, find all data or payroll errors, and give me 1-click fixes' },
      { icon: '&#128202;', label: 'Rearrange Attendance Excel', prompt: 'Analyze uploaded Excel file, rearrange attendance, and calculate late marks branch-wise' },
      { icon: '&#128101;', label: 'Fix Missing Staff Details', prompt: 'Check employees with missing department, branch, or designation and fix them' },
      { icon: '&#128176;', label: 'Monthly Payroll Summary', prompt: 'Summarize payroll cost, top salaries, and anomalies for this month' }
    ];

    return `
      <div class="ai-chat-studio ${hubState.sidebarOpenMobile ? 'sidebar-open' : ''}">
        <aside class="ai-chat-sidebar" aria-label="Chat history">
          <div class="ai-chat-sidebar-top">
            <button type="button" class="btn btn-primary btn-sm ai-new-chat-btn" id="btn-chat-new">+ New Chat</button>
            <button type="button" class="btn btn-xs ai-sidebar-close-mobile" id="btn-chat-sidebar-close" aria-label="Close chat history">&times;</button>
          </div>
          <div class="ai-chat-search-wrap">
            <input type="search" id="ai-chat-search" placeholder="Search chats…" value="${esc(hubState.chatSearch)}" autocomplete="off" />
          </div>
          <div class="ai-chat-thread-list" role="list">
            ${visibleThreads.length ? visibleThreads.map((t) => `
              <div class="ai-chat-thread-item ${t.id === hubState.activeThreadId ? 'active' : ''}" data-chat-open="${esc(t.id)}" role="listitem" tabindex="0">
                <div class="ai-chat-thread-main">
                  <div class="ai-chat-thread-title">${esc(t.title || 'New Chat')}</div>
                  <div class="ai-chat-thread-meta">
                    <span>${esc(t.message_count || 0)} msg</span>
                    <span>·</span>
                    <span>${esc(formatChatTime(t.updated_at || t.created_at))}</span>
                  </div>
                </div>
                <div class="ai-chat-thread-actions">
                  <button type="button" class="ai-thread-icon-btn" data-chat-rename="${esc(t.id)}" title="Rename chat" aria-label="Rename chat">&#9998;</button>
                  <button type="button" class="ai-thread-icon-btn is-danger" data-chat-delete="${esc(t.id)}" title="Delete chat" aria-label="Delete chat">&times;</button>
                </div>
              </div>
            `).join('') : `
              <div class="ai-chat-sidebar-empty">
                ${searchQ ? 'No matching chats found.' : 'No saved chats yet. Start a conversation on the right.'}
              </div>
            `}
          </div>
          <div class="ai-chat-sidebar-foot">
            <span>${(hubState.chatThreads || []).length} saved chat(s)</span>
            ${(hubState.chatThreads || []).length ? `<button type="button" class="btn btn-xs" id="btn-chat-clear-all">Clear All</button>` : ''}
          </div>
        </aside>

        <section class="ai-chat-main">
          <header class="ai-chat-stage-head">
            <div class="ai-chat-stage-left">
              <button type="button" class="btn btn-xs ai-sidebar-toggle-mobile" id="btn-chat-sidebar-toggle">History (${(hubState.chatThreads || []).length})</button>
              <div class="ai-chat-active-title-wrap">
                <div style="display:flex;align-items:center;gap:6px">
                  <h3 class="ai-chat-active-title">${esc(activeThread ? activeThread.title : 'New Conversation')}</h3>
                  ${activeThread ? `<button type="button" class="ai-thread-icon-btn" id="btn-active-chat-rename" title="Rename conversation" aria-label="Rename conversation">&#9998;</button>` : ''}
                </div>
                <span class="ai-chat-active-sub">${hubState.useMemory !== false ? (messages.length ? `Continuing conversation · ${Math.min(messages.length, 24)} msg(s) in memory · Saved in <code>data/</code>` : 'Conversation memory active · Constant branch rules auto-applied') : 'Memory paused for next message · Click Memory pill to resume'}</span>
              </div>
            </div>
            <div class="ai-chat-badges">
              <button type="button" class="btn btn-xs ai-memory-pill ${hubState.useMemory !== false ? 'is-on' : 'is-off'}" id="btn-ai-memory-toggle" title="Toggle conversation memory and multi-turn continuation">
                <span class="ai-memory-dot" aria-hidden="true"></span>${hubState.useMemory !== false ? `Memory On${messages.length ? ` (${Math.min(messages.length, 24)})` : ''}` : 'Memory Off'}
              </button>
              <button type="button" class="btn btn-xs" id="btn-inline-open-gemini">
                <span class="badge ${badge.cls}" style="margin-right:4px">${esc(badge.text)}</span>
                ${g.enabled ? esc(g.model) : 'Setup Gemini'}
              </button>
              <button type="button" class="btn btn-xs" id="btn-jump-rules-tab">Rules: <strong>${activeRules.length}</strong></button>
              <button type="button" class="btn btn-xs" id="btn-chat-new-top">+ New</button>
            </div>
          </header>

          <div class="ai-chat-stream" id="ai-chat-stream">
            ${(messages.length || hubState.pendingUserBubble) ? `
              ${messages.map((m) => m.role === 'user' ? `
                <div class="ai-msg-row ai-msg-row-user">
                  <div class="ai-msg-bubble ai-msg-user">
                    ${(m.filename || m.report_id) ? `
                      <div class="ai-msg-attach-row">
                        ${m.filename ? `<span class="ai-msg-attach-chip">&#128196; ${esc(m.filename)}</span>` : ''}
                        ${m.report_id ? `<span class="ai-msg-attach-chip">&#128202; Report: ${esc(m.report_id)}</span>` : ''}
                      </div>
                    ` : ''}
                    <div class="ai-msg-text">${esc(m.text)}</div>
                    <div class="ai-msg-time-user">${esc(formatChatTime(m.ts))}</div>
                  </div>
                </div>
              ` : `
                <div class="ai-msg-row ai-msg-row-assistant">
                  <div class="ai-msg-avatar" aria-hidden="true">AI</div>
                  <div class="ai-msg-bubble ai-msg-assistant">
                    ${renderAssistantBubbleBody(m, activeMonth)}
                  </div>
                </div>
              `).join('')}
              ${hubState.chatBusy && hubState.pendingUserBubble ? `
                <div class="ai-msg-row ai-msg-row-user">
                  <div class="ai-msg-bubble ai-msg-user">
                    ${hubState.pendingUserBubble.filename ? `<div class="ai-msg-attach-row"><span class="ai-msg-attach-chip">&#128196; ${esc(hubState.pendingUserBubble.filename)}</span></div>` : ''}
                    <div class="ai-msg-text">${esc(hubState.pendingUserBubble.text)}</div>
                    <div class="ai-msg-time-user">Sending…</div>
                  </div>
                </div>
                <div class="ai-msg-row ai-msg-row-assistant">
                  <div class="ai-msg-avatar" aria-hidden="true">AI</div>
                  <div class="ai-msg-bubble ai-msg-assistant ai-typing-bubble">
                    <span class="ai-typing-dots" aria-label="Assistant is thinking"><i></i><i></i><i></i></span>
                    <span class="ai-typing-label">Analyzing your ERP &amp; rules…</span>
                  </div>
                </div>
              ` : ''}
            ` : `
              <div class="ai-chat-empty">
                <div class="ai-chat-empty-badge">Simple HR Smart Assistant</div>
                <h3>How can I help with your HR &amp; Payroll today?</h3>
                <p>Chat naturally with full conversation history, upload messy attendance Excel/CSV files for branch-wise late-mark calculations, or ask for 1-click fixes across your ERP.</p>
                <div class="ai-starter-grid">
                  ${starterCards.map((c) => `
                    <button type="button" class="ai-starter-card" data-ai-chip="${esc(c.prompt)}">
                      <span class="ai-starter-icon" aria-hidden="true">${c.icon}</span>
                      <span class="ai-starter-body">
                        <strong>${esc(c.label)}</strong>
                        <span>${esc(c.prompt)}</span>
                      </span>
                    </button>
                  `).join('')}
                </div>
              </div>
            `}
          </div>

          <form id="ai-hub-ask-form" class="ai-chat-composer-bar">
            ${(hubState.pendingFile || reportLabel) ? `
              <div class="ai-composer-attachments">
                ${hubState.pendingFile ? `
                  <span class="ai-file-pill">
                    &#128196; ${esc(hubState.pendingFile.name)}
                    <button type="button" class="ai-file-clear" id="btn-clear-ai-file" aria-label="Remove attached file">&times;</button>
                  </span>
                ` : ''}
                ${reportLabel ? `
                  <span class="ai-file-pill">
                    &#128202; ${esc(reportLabel)}
                    <button type="button" class="ai-file-clear" id="btn-clear-ai-report" aria-label="Remove attached report">&times;</button>
                  </span>
                ` : ''}
              </div>
            ` : ''}
            <div class="ai-composer-input-row">
              <label class="btn btn-sm ai-file-btn" for="ai-excel-upload" title="Attach Attendance Excel or CSV">
                &#128206; Excel/CSV
              </label>
              <input type="file" id="ai-excel-upload" accept=".xlsx,.xls,.csv,.tsv,.dat,.txt" style="display:none" />
              <select id="ai-report-attach" class="ai-report-select" aria-label="Attach a report to analyze">
                <option value="">+ Report</option>
                ${(hubState.reports || []).map((r) => `<option value="${esc(r.id)}" ${hubState.selectedReportId === r.id ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}
              </select>
              <textarea id="ai-hub-ask-input" class="ai-chat-textarea" rows="1" placeholder="Message Smart Assistant… (Enter to send, Shift+Enter for new line)" ${hubState.chatBusy ? 'disabled' : ''}>${esc(hubState.composerDraft)}</textarea>
              <button type="submit" class="btn btn-primary btn-sm ai-send-btn" ${hubState.chatBusy ? 'disabled' : ''}>${hubState.chatBusy ? 'Thinking…' : 'Send'}</button>
            </div>
          </form>
        </section>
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
      { label: '+ Branch Late-Mark Rule' },
      { label: '+ Excel Cleanup Rule' },
      { label: '+ Report Summary Rule' }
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
              <input type="text" id="rule-title" value="${esc(d.title)}" placeholder="e.g. Head Office Late Mark Formula" required />
            </div>
            <div class="field">
              <label for="rule-scope">Applies To</label>
              <select id="rule-scope">
                <option value="global" ${d.scope !== 'branch' ? 'selected' : ''}>All Branches (Global Constant)</option>
                <option value="branch" ${d.scope === 'branch' ? 'selected' : ''}>Specific Branch</option>
              </select>
            </div>
            <div class="field" id="rule-branch-wrap" style="${d.scope === 'branch' ? '' : 'display:none'}">
              <label for="rule-branch">Branch Name</label>
              <input type="text" id="rule-branch" list="ai-branch-datalist" value="${esc(d.branch)}" placeholder="e.g. Head Office, Branch A" />
              <datalist id="ai-branch-datalist">
                ${(hubState.branches || []).map((br) => `<option value="${esc(br)}"></option>`).join('')}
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
            <textarea id="rule-instruction" rows="3" placeholder="Write exact instructions for branch attendance, shift timing, grace period, late-mark deductions, Excel rearrangement, or report checks…" required>${esc(d.instruction)}</textarea>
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
          <span class="badge badge-pass">Saved in data/ai_behavior_rules.json</span>
        </div>
        ${rules.length ? `
          <div class="ai-rules-list">
            ${rules.map((r) => `
              <div class="ai-rule-card ${r.is_active === false ? 'ai-rule-paused' : ''}">
                <div class="ai-item-top">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    <span class="badge ${r.scope === 'branch' ? 'badge-info' : 'badge-pass'}">${r.scope === 'branch' ? `Branch: ${esc(r.branch)}` : 'Global Constant'}</span>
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
            No constant rules added yet. Use a starter template above or write your own branch-wise attendance and late-mark instructions.
          </div>
        `}
      </div>
    `;
  }

  function renderHealthAndAlertsTab(res, counts, allItems, filtered, brain) {
    const hist = (brain.daily_history || []).slice(-7).reverse();
    return `
      <div class="ai-hub-toolbar">
        <div class="ai-hub-filters">
          <button type="button" class="btn btn-xs ${hubState.filter === 'all' ? 'btn-primary' : ''}" data-hub-filter="all">All (${allItems.length})</button>
          <button type="button" class="btn btn-xs ${hubState.filter === 'error' ? 'btn-primary' : ''}" data-hub-filter="error">Critical Errors (${counts.error})</button>
          <button type="button" class="btn btn-xs ${hubState.filter === 'warning' ? 'btn-primary' : ''}" data-hub-filter="warning">Warnings (${counts.warning})</button>
          <button type="button" class="btn btn-xs ${hubState.filter === 'insight' ? 'btn-primary' : ''}" data-hub-filter="insight">Insights (${counts.insight})</button>
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-sm" id="btn-hub-read-all">Mark All Read</button>
          <button type="button" class="btn btn-sm" id="btn-hub-restore-dismissed">Restore Dismissed (${esc(brain.dismissed_count || 0)})</button>
        </div>
      </div>

      ${filtered.length ? `
        <div class="ai-hub-list" style="margin-bottom:14px">
          ${filtered.map((it) => `
            <div class="ai-item ai-item-${esc(it.severity)} ai-hub-card">
              <div class="ai-item-top">
                <span class="ai-sev-pill ai-sev-${esc(it.severity)}">${it.severity === 'error' ? 'Critical Error' : (it.severity === 'warning' ? 'Smart Warning' : 'Live Insight')}</span>
                <span class="ai-conf-tag">${esc(it.confidence)}% AI confidence · ${esc(it.code)}</span>
              </div>
              <div class="ai-item-title">${esc(it.title)}</div>
              <div class="ai-item-msg">${esc(it.message)}</div>
              <div class="ai-item-tip"><strong>Suggested Fix:</strong> ${esc(it.suggestion)}</div>
              <div class="ai-item-actions">
                <button type="button" class="btn btn-primary btn-xs" data-hub-jump="${esc(it.target_view)}" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Jump &amp; Fix</button>
                ${it.severity !== 'insight' ? `
                  <button type="button" class="btn btn-xs" data-hub-act="fixed" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Mark Fixed</button>
                  <button type="button" class="btn btn-xs" data-hub-act="dismiss" data-hub-id="${esc(it.id)}" data-hub-code="${esc(it.code)}">Dismiss</button>
                ` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      ` : `
        <div class="card" style="text-align:center;padding:28px;margin-bottom:14px">
          <div style="font-size:26px;margin-bottom:4px">&#10003;</div>
          <h3 style="margin:0 0 4px">Zero Issues Found</h3>
          <p style="margin:0;color:var(--muted);font-size:13px">Scanned your live ERP database in ${esc(res.scan_ms)}ms.</p>
        </div>
      `}

      ${hist.length ? `
        <div class="card">
          <h3 style="margin:0 0 10px">Recent Health Trend</h3>
          <div class="ai-brain-hist">
            ${hist.map((d) => `
              <div class="ai-brain-hist-row">
                <strong>${esc(d.date)}</strong>
                <div class="ai-trend-bar"><span style="width:${Math.max(8, Math.min(100, Number(d.score || 0)))}%"></span></div>
                <span><strong>${esc(d.score)}/100</strong> · ${esc(d.errors)} err · ${esc(d.warnings)} warn</span>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}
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
    const badge = getGeminiStatusBadge(g);
    const activeRuleCount = (hubState.rulesData.rules || []).filter((r) => r.is_active !== false).length;
    const totalLogs = hubState.logsData?.stats?.total || 0;

    let tabHtml = '';
    if (hubState.tab === 'ask') {
      tabHtml = renderChatAndExcelTab();
    } else if (hubState.tab === 'rules') {
      tabHtml = renderConstantRulesTab();
    } else {
      tabHtml = renderHealthAndAlertsTab(res, counts, allItems, filtered, brain);
    }

    return `
      <section class="mod-hero mod-hero-indigo">
        <div class="mod-hero-main">
          <div class="mod-hero-eyebrow">${g.enabled ? `Gemini API Active (${esc(g.model)})` : 'On-Device Sentinel'} · ${activeRuleCount} Constant Rule(s)</div>
          <h2 class="mod-hero-title">Smart Assistant</h2>
          <p class="mod-hero-sub">Simple ERP work helper powered by Gemini API: fix data issues across your ERP, rearrange attendance Excel files branch-wise, and keep constant rules active by default.</p>
        </div>
        <div class="mod-hero-actions">
          <button type="button" class="btn btn-primary btn-sm" id="btn-open-gemini-modal">Gemini Keys &amp; Logs</button>
          <button type="button" class="btn btn-sm" id="btn-open-gemini-logs">API Logs (${totalLogs})</button>
          <button type="button" class="btn btn-sm" id="btn-hub-rescan">Scan ERP</button>
        </div>
      </section>

      <div class="ai-hub-kpis">
        <div class="kpi-card"><span>ERP Health</span><strong style="color:${res.health_score >= 90 ? '#059669' : (res.health_score >= 70 ? '#d97706' : '#dc2626')}">${esc(res.health_score)} / 100</strong></div>
        <div class="kpi-card"><span>Gemini Status</span><strong><span class="badge ${badge.cls}">${esc(badge.text)}</span></strong></div>
        <div class="kpi-card"><span>Saved API Keys</span><strong>${(g.api_keys || []).length} Key(s)</strong></div>
        <div class="kpi-card"><span>Constant Rules</span><strong>${activeRuleCount} Active</strong></div>
        <div class="kpi-card"><span>Live Alerts</span><strong style="color:${counts.error > 0 ? '#dc2626' : '#059669'}">${esc(counts.error)} err · ${esc(counts.warning)} warn</strong></div>
      </div>

      <div class="ai-hub-tabs" role="tablist">
        <button type="button" class="ai-tab ${hubState.tab === 'ask' ? 'active' : ''}" data-hub-tab="ask">Chat &amp; ERP Work Helper</button>
        <button type="button" class="ai-tab ${hubState.tab === 'rules' ? 'active' : ''}" data-hub-tab="rules">Constant Rules (${activeRuleCount})</button>
        <button type="button" class="ai-tab ${hubState.tab === 'health' ? 'active' : ''}" data-hub-tab="health">Health &amp; Alerts (${allItems.length})</button>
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

    const openModalBtn = root.querySelector('#btn-open-gemini-modal');
    if (openModalBtn) openModalBtn.onclick = () => openGeminiModal('keys');

    const openLogsBtn = root.querySelector('#btn-open-gemini-logs');
    if (openLogsBtn) openLogsBtn.onclick = () => openGeminiModal('logs');

    const inlineOpenBtn = root.querySelector('#btn-inline-open-gemini');
    if (inlineOpenBtn) inlineOpenBtn.onclick = () => openGeminiModal('keys');

    root.querySelectorAll('[data-hub-tab]').forEach((b) => {
      b.onclick = async () => {
        hubState.tab = b.dataset.hubTab;
        if (!hubState.geminiConfig) await refreshGeminiMeta();
        refreshHubInPlace();
      };
    });

    const jumpRulesBtn = root.querySelector('#btn-jump-rules-tab');
    if (jumpRulesBtn) jumpRulesBtn.onclick = () => { hubState.tab = 'rules'; refreshHubInPlace(); };

    root.querySelectorAll('[data-hub-filter]').forEach((b) => {
      b.onclick = () => { hubState.filter = b.dataset.hubFilter; refreshHubInPlace(); };
    });

    const rescan = root.querySelector('#btn-hub-rescan');
    if (rescan) {
      rescan.onclick = async () => {
        await loadHubData();
        notifyToast('ERP scan completed.');
        refreshHubInPlace();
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

    // ---- Chat Studio & Persistent History Wiring ----
    const streamEl = root.querySelector('#ai-chat-stream');
    if (streamEl) {
      requestAnimationFrame(() => { streamEl.scrollTop = streamEl.scrollHeight; });
    }

    function startNewChat() {
      hubState.activeThreadId = '';
      hubState.activeThread = null;
      saveLastThreadId('');
      hubState.pendingFile = null;
      hubState.selectedReportId = '';
      hubState.composerDraft = '';
      hubState.sidebarOpenMobile = false;
      refreshHubInPlace();
      const inp = document.getElementById('ai-hub-ask-input');
      if (inp) inp.focus();
    }

    const memToggleBtn = root.querySelector('#btn-ai-memory-toggle');
    if (memToggleBtn) {
      memToggleBtn.addEventListener('click', () => {
        hubState.useMemory = hubState.useMemory === false;
        notifyToast(hubState.useMemory ? 'Conversation memory enabled — assistant will remember earlier messages.' : 'Conversation memory paused for next message.');
        refreshHubInPlace();
      });
    }

    const newChatBtn = root.querySelector('#btn-chat-new');
    if (newChatBtn) newChatBtn.onclick = startNewChat;
    const newChatTopBtn = root.querySelector('#btn-chat-new-top');
    if (newChatTopBtn) newChatTopBtn.onclick = startNewChat;

    const toggleSideBtn = root.querySelector('#btn-chat-sidebar-toggle');
    if (toggleSideBtn) toggleSideBtn.onclick = () => { hubState.sidebarOpenMobile = !hubState.sidebarOpenMobile; refreshHubInPlace(); };
    const closeSideBtn = root.querySelector('#btn-chat-sidebar-close');
    if (closeSideBtn) closeSideBtn.onclick = () => { hubState.sidebarOpenMobile = false; refreshHubInPlace(); };

    const chatSearchInput = root.querySelector('#ai-chat-search');
    if (chatSearchInput) {
      chatSearchInput.oninput = () => {
        hubState.chatSearch = chatSearchInput.value || '';
        const pos = chatSearchInput.selectionStart;
        refreshHubInPlace();
        const nextInput = document.getElementById('ai-chat-search');
        if (nextInput) {
          nextInput.focus();
          if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
        }
      };
    }

    async function openRenameDialog(threadId, currentTitle) {
      const nextTitle = await askPrompt('Rename Chat', 'Enter a short name for this conversation:', currentTitle || '', 'e.g. Dec 2026 Attendance Check', 'Rename');
      if (!nextTitle || !String(nextTitle).trim()) return;
      const r = await sentinelFetch(`/api/ai/chats/${encodeURIComponent(threadId)}`, { method: 'PUT', body: { title: String(nextTitle).trim() } });
      if (r.ok && r.data?.ok) {
        hubState.chatThreads = r.data.threads || hubState.chatThreads;
        if (hubState.activeThreadId === threadId && r.data.thread) hubState.activeThread = r.data.thread;
        notifyToast('Chat renamed.');
        refreshHubInPlace();
      } else {
        notifyToast(r.data?.error || 'Could not rename chat', true);
      }
    }

    const activeRenameBtn = root.querySelector('#btn-active-chat-rename');
    if (activeRenameBtn && hubState.activeThread) {
      activeRenameBtn.onclick = () => openRenameDialog(hubState.activeThread.id, hubState.activeThread.title);
    }

    root.querySelectorAll('[data-chat-open]').forEach((row) => {
      row.onclick = async (e) => {
        if (e.target.closest('button')) return;
        const tid = row.dataset.chatOpen;
        if (!tid) return;
        await loadChatThread(tid);
        hubState.sidebarOpenMobile = false;
        refreshHubInPlace();
      };
      row.onkeydown = async (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          await loadChatThread(row.dataset.chatOpen);
          hubState.sidebarOpenMobile = false;
          refreshHubInPlace();
        }
      };
    });

    root.querySelectorAll('[data-chat-rename]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const tid = btn.dataset.chatRename;
        const found = (hubState.chatThreads || []).find((t) => t.id === tid);
        openRenameDialog(tid, found?.title || '');
      };
    });

    root.querySelectorAll('[data-chat-delete]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const tid = btn.dataset.chatDelete;
        const ok = await askConfirm('Delete Chat?', 'Permanently delete this saved conversation from history?', 'Delete Chat');
        if (!ok) return;
        const r = await sentinelFetch(`/api/ai/chats/${encodeURIComponent(tid)}`, { method: 'DELETE' });
        if (r.ok && r.data?.ok) {
          hubState.chatThreads = r.data.threads || [];
          if (hubState.activeThreadId === tid) {
            hubState.activeThreadId = '';
            hubState.activeThread = null;
            if (hubState.chatThreads.length) await loadChatThread(hubState.chatThreads[0].id);
          }
          notifyToast('Chat deleted.');
          refreshHubInPlace();
        }
      };
    });

    const clearAllBtn = root.querySelector('#btn-chat-clear-all');
    if (clearAllBtn) {
      clearAllBtn.onclick = async () => {
        const ok = await askConfirm('Clear All Chat History?', 'Delete every saved conversation? Your Constant Rules and API keys will stay safe.', 'Clear All');
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/chats', { method: 'DELETE' });
        if (r.ok && r.data?.ok) {
          hubState.chatThreads = [];
          hubState.activeThreadId = '';
          hubState.activeThread = null;
          notifyToast('Chat history cleared.');
          refreshHubInPlace();
        }
      };
    }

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
          notifyToast(`Attached "${f.name}" — press Enter or Send to analyze.`);
          refreshHubInPlace();
        };
        reader.readAsDataURL(f);
      };
    }

    const clearFileBtn = root.querySelector('#btn-clear-ai-file');
    if (clearFileBtn) {
      clearFileBtn.onclick = () => { hubState.pendingFile = null; refreshHubInPlace(); };
    }

    const clearReportBtn = root.querySelector('#btn-clear-ai-report');
    if (clearReportBtn) {
      clearReportBtn.onclick = () => { hubState.selectedReportId = ''; refreshHubInPlace(); };
    }

    const reportSel = root.querySelector('#ai-report-attach');
    if (reportSel) {
      reportSel.onchange = () => { hubState.selectedReportId = reportSel.value || ''; refreshHubInPlace(); };
    }

    const askForm = root.querySelector('#ai-hub-ask-form');
    const askInput = root.querySelector('#ai-hub-ask-input');
    function autoSizeTextarea(el) {
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(140, Math.max(40, el.scrollHeight))}px`;
    }
    if (askInput) {
      autoSizeTextarea(askInput);
      askInput.oninput = () => {
        hubState.composerDraft = askInput.value;
        autoSizeTextarea(askInput);
      };
      askInput.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submitAsk(askInput.value);
        }
      };
    }

    async function submitAsk(qText) {
      const q = String(qText || '').trim();
      if (!q && !hubState.pendingFile) {
        notifyToast('Type a message or attach an Excel attendance file first.', true);
        return;
      }
      const fileSnap = hubState.pendingFile;
      const reportSnap = hubState.selectedReportId || '';
      hubState.composerDraft = '';
      hubState.pendingUserBubble = {
        text: q || (fileSnap ? `Analyze ${fileSnap.name}` : ''),
        filename: fileSnap ? fileSnap.name : '',
        report_id: reportSnap,
        ts: new Date().toISOString()
      };
      hubState.chatBusy = true;
      refreshHubInPlace();
      try {
        const r = await sentinelFetch('/api/ai/gemini/chat', {
          method: 'POST',
          body: {
            message: q,
            month: window.HRMS_ACTIVE_MONTH?.() || '',
            thread_id: hubState.activeThreadId || '',
            use_memory: hubState.useMemory !== false,
            file_base64: fileSnap ? fileSnap.base64 : '',
            filename: fileSnap ? fileSnap.name : '',
            report_id: reportSnap
          }
        });
        if (r.ok && r.data?.ok) {
          if (r.data.thread) {
            hubState.activeThread = r.data.thread;
            hubState.activeThreadId = r.data.thread.id;
            saveLastThreadId(r.data.thread.id);
          }
          if (Array.isArray(r.data.chat_threads)) {
            hubState.chatThreads = r.data.chat_threads;
          }
          hubState.pendingFile = null;
          await refreshGeminiMeta();
        } else {
          hubState.composerDraft = q;
          notifyToast(r.data?.error || 'Assistant request failed', true);
        }
      } catch (err) {
        hubState.composerDraft = q;
        notifyToast(`Assistant error: ${err.message}`, true);
      } finally {
        hubState.chatBusy = false;
        hubState.pendingUserBubble = null;
        refreshHubInPlace();
        const nextInp = document.getElementById('ai-hub-ask-input');
        if (nextInp) nextInp.focus();
      }
    }
    if (askForm && askInput) {
      askForm.onsubmit = (e) => { e.preventDefault(); submitAsk(askInput.value); };
    }
    root.querySelectorAll('[data-ai-chip]').forEach((chip) => {
      chip.onclick = () => submitAsk(chip.dataset.aiChip);
    });

    function findAssistantResultByMsgId(msgId) {
      const msgs = hubState.activeThread?.messages || [];
      const found = msgs.find((m) => m.id === msgId);
      return found ? found.result : null;
    }

    root.querySelectorAll('[data-copy-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const res = findAssistantResultByMsgId(btn.dataset.copyMsgId);
        if (!res) return;
        const lines = [res.title || '', res.summary || ''];
        if (Array.isArray(res.bullets) && res.bullets.length) {
          lines.push(...res.bullets.map((b) => `- ${b}`));
        }
        const txt = lines.filter(Boolean).join('\n');
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(txt);
            notifyToast('Copied response to clipboard.');
          }
        } catch (err) {
          console.warn('[AI UI] clipboard copy warning:', err.message);
          notifyToast('Copy blocked by browser permissions.', true);
        }
      };
    });

    root.querySelectorAll('[data-apply-att-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const item = findAssistantResultByMsgId(btn.dataset.applyAttMsgId);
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

    root.querySelectorAll('[data-apply-fix-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const item = findAssistantResultByMsgId(btn.dataset.applyFixMsgId);
        if (!item || !item.proposed_fixes?.length) return;
        const ok = await askConfirm(
          'Apply ERP Fixes?',
          `Apply ${item.proposed_fixes.length} proposed fix(es) to your Simple HR ERP?`,
          'Apply Fixes'
        );
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/apply-fixes', {
          method: 'POST',
          body: { month: item.active_month, fixes: item.proposed_fixes }
        });
        if (r.ok && r.data?.ok) {
          notifyToast(`Applied ${r.data.applied_count} ERP fix(es) cleanly.`);
          if (typeof window.HRMS_V2?.reloadStore === 'function') await window.HRMS_V2.reloadStore();
          await loadHubData();
          refreshHubInPlace();
        } else {
          notifyToast(r.data?.error || 'Could not apply fixes', true);
        }
      };
    });

    // ---- Constant AI Rules Wiring ----
    const ruleScopeSel = root.querySelector('#rule-scope');
    const ruleBranchWrap = root.querySelector('#rule-branch-wrap');
    if (ruleScopeSel && ruleBranchWrap) {
      ruleScopeSel.onchange = () => {
        ruleBranchWrap.style.display = ruleScopeSel.value === 'branch' ? '' : 'none';
      };
    }

    const templatePresets = [
      {
        title: 'Branch Late Mark & Grace Rule',
        scope: 'branch',
        branch: hubState.branches[0] || 'Head Office',
        category: 'attendance',
        instruction: 'Shift starts at 10:00 AM with 15 minutes grace time (up to 10:15 AM). Arrivals after 10:15 AM count as 1 late mark. Every 3 late marks deducts 0.5 day salary; 6 late marks deducts 1 full day.'
      },
      {
        title: 'Rearrange Messy Attendance Excel',
        scope: 'global',
        branch: '',
        category: 'excel',
        instruction: 'Always match employees by code first, then closest name. Ignore blank/header rows, treat Sunday as weekly off, and output clean branch-wise attendance totals with clear notes on every deduction.'
      },
      {
        title: 'Executive Report Formatting',
        scope: 'global',
        branch: '',
        category: 'reports',
        instruction: 'When reviewing any payroll or attendance report, highlight branch-wise totals, flag any employee with more than 3 late marks or sudden net-pay change over 15%, and use simple plain English.'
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
        hubState.ruleDraft = { title: '', scope: 'global', branch: '', category: 'attendance', instruction: '', is_active: true };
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
          branch: root.querySelector('#rule-branch')?.value || '',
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
          hubState.ruleDraft = { title: '', scope: 'global', branch: '', category: 'attendance', instruction: '', is_active: true };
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
          scope: (rule.scope === 'branch' || rule.scope === 'department') ? 'branch' : 'global',
          branch: rule.branch || rule.department || '',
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
  }

  // ==========================================================================
  // Everywhere Interactive AI Copilot (Floating FAB + Slide-Over Drawer)
  // Available in every module with module-aware prompts, Excel upload,
  // shared multi-turn conversation memory, and 1-click live ERP fixes.
  // ==========================================================================
  const MODULE_COPILOT_PRESETS = {
    dashboard: {
      label: 'Dashboard',
      shortLabel: 'Dashboard',
      chips: [
        'Scan my full ERP and highlight top urgent issues',
        'Summarize active month payroll cost by branch',
        'What should I fix before locking this month?'
      ]
    },
    payroll: {
      label: 'Monthly Payroll',
      shortLabel: 'Payroll',
      chips: [
        'Check this month payroll for anomalies or missing bank details',
        'Explain PF, ESI & P.Tax deductions for this month',
        'Recalculate active month payroll with my current rules'
      ]
    },
    employees: {
      label: 'Employees',
      shortLabel: 'Employees',
      chips: [
        'Find active staff missing bank account or IFSC code',
        'Audit employee branch and department assignments',
        'Compare Reverse CTC vs Standard Gross staff count'
      ]
    },
    increments: {
      label: 'Salary Raises',
      shortLabel: 'Raises',
      chips: [
        'Summarize FY salary increments and annual cost impact',
        'Which active staff have not received an increment yet?',
        'Explain how increments adjust Reverse CTC bands'
      ]
    },
    attendance: {
      label: 'Attendance & Leaves',
      shortLabel: 'Attendance',
      chips: [
        'Check short attendance and late-mark deductions this month',
        'Apply my branch-wise constant late-mark rules to active month',
        'Which employees have low Casual Leave (CL) balances?'
      ]
    },
    reports: {
      label: 'Reports',
      shortLabel: 'Reports',
      chips: [
        'Summarize this month payroll and branch cost breakdown',
        'Compare branch-wise attendance and payout efficiency',
        'Check if statutory reports are ready for export'
      ]
    },
    compliance: {
      label: 'Tax & Compliance',
      shortLabel: 'Compliance',
      chips: [
        'Check EPF, ESIC and WB P.Tax compliance readiness',
        'List staff eligible for PF or ESI who need review',
        'Summarize total government statutory deposit this month'
      ]
    },
    operations: {
      label: 'Loans & Bank Matching',
      shortLabel: 'Loans',
      chips: [
        'Summarize pending advances and loan deductions this month',
        'Check bank payout readiness across all branches',
        'Flag any employees on payment hold'
      ]
    },
    company: {
      label: 'Company & Branches',
      shortLabel: 'Company',
      chips: [
        'List all branches and departments with active headcount',
        'Help me set up a new branch-wise constant AI rule',
        'Check if any branch is missing shift timings'
      ]
    },
    settings: {
      label: 'Payroll Rules',
      shortLabel: 'Rules',
      chips: [
        'Review my active PF, ESI, P.Tax and late-mark rules',
        'Create a new branch-wise constant late-mark rule',
        'Explain Reverse CTC vs Standard Gross calculation'
      ]
    },
    qa: {
      label: 'Backups & Access',
      shortLabel: 'Backups',
      chips: [
        'Run a quick health check across my ERP workspace',
        'Check active data hygiene and missing employee fields',
        'Summarize my Gemini API usage and constant rules'
      ]
    },
    ai: {
      label: 'Smart Assistant',
      shortLabel: 'AI Studio',
      chips: [
        'Scan my full ERP and suggest 1-click fixes',
        'Analyze an uploaded attendance Excel branch-wise',
        'Summarize active month payroll by branch'
      ]
    }
  };

  function getModulePreset(view) {
    return MODULE_COPILOT_PRESETS[view] || MODULE_COPILOT_PRESETS.dashboard;
  }

  function ensureCopilotMount() {
    if (!document.getElementById('ai-copilot-fab')) {
      const fab = document.createElement('button');
      fab.type = 'button';
      fab.id = 'ai-copilot-fab';
      fab.className = 'ai-copilot-fab no-print';
      fab.setAttribute('aria-label', 'Open Smart Assistant Copilot');
      fab.setAttribute('aria-expanded', 'false');
      fab.addEventListener('click', () => toggleCopilot());
      document.body.appendChild(fab);
    }
    if (!document.getElementById('ai-copilot-backdrop')) {
      const bd = document.createElement('div');
      bd.id = 'ai-copilot-backdrop';
      bd.className = 'ai-copilot-backdrop no-print';
      bd.addEventListener('click', () => closeCopilot());
      document.body.appendChild(bd);
    }
    if (!document.getElementById('ai-copilot-drawer')) {
      const dr = document.createElement('aside');
      dr.id = 'ai-copilot-drawer';
      dr.className = 'ai-copilot-drawer no-print';
      dr.setAttribute('role', 'dialog');
      dr.setAttribute('aria-label', 'Smart Assistant Copilot');
      document.body.appendChild(dr);
    }
  }

  function renderCopilotFab() {
    ensureCopilotMount();
    const fab = document.getElementById('ai-copilot-fab');
    if (!fab) return;
    const hideFab = hubState.currentView === 'ai' || hubState.copilotOpen;
    fab.classList.toggle('is-hidden', hideFab);
    fab.setAttribute('aria-expanded', hubState.copilotOpen ? 'true' : 'false');
    const preset = getModulePreset(hubState.currentView);
    const unread = Number(uiState.lastResult?.counts?.unread || 0);
    fab.innerHTML = `
      <span class="ai-copilot-fab-dot" aria-hidden="true"></span>
      <span class="ai-copilot-fab-main">Ask AI</span>
      <span class="ai-copilot-fab-mod">${esc(preset.shortLabel)}</span>
      ${unread > 0 ? `<span class="ai-copilot-fab-badge" title="${unread} unread ${unread === 1 ? 'alert' : 'alerts'}">${unread}</span>` : '<span class="ai-copilot-fab-kbd">&#8984;J</span>'}
    `;
  }

  function syncCopilotUI() {
    renderCopilotFab();
    if (hubState.copilotOpen) renderCopilotDrawer();
    if (hubState.currentView === 'ai') refreshHubInPlace();
  }

  async function openCopilot() {
    ensureCopilotMount();
    if (hubState.currentView === 'ai') return;
    hubState.copilotOpen = true;
    document.getElementById('ai-copilot-backdrop')?.classList.add('open');
    document.getElementById('ai-copilot-drawer')?.classList.add('open');
    renderCopilotFab();
    renderCopilotDrawer();
    if (!hubState.copilotLoaded || !hubState.geminiConfig) {
      hubState.copilotLoaded = true;
      await refreshGeminiMeta();
      if (hubState.copilotOpen) renderCopilotDrawer();
    }
    const inp = document.getElementById('ai-copilot-input');
    if (inp) inp.focus();
  }

  function closeCopilot() {
    hubState.copilotOpen = false;
    document.getElementById('ai-copilot-backdrop')?.classList.remove('open');
    document.getElementById('ai-copilot-drawer')?.classList.remove('open');
    renderCopilotFab();
  }

  function toggleCopilot() {
    if (hubState.currentView === 'ai') {
      const inp = document.getElementById('ai-hub-ask-input');
      if (inp) inp.focus();
      return;
    }
    if (hubState.copilotOpen) closeCopilot();
    else openCopilot();
  }

  function onViewChanged(view) {
    hubState.currentView = String(view || 'dashboard');
    if (hubState.currentView === 'ai' && hubState.copilotOpen) {
      closeCopilot();
    }
    renderCopilotFab();
    if (hubState.copilotOpen) renderCopilotDrawer();
  }

  async function sendCopilotAsk(qText) {
    const q = String(qText || '').trim();
    if (!q && !hubState.pendingFile) {
      notifyToast('Type a question or attach an Excel attendance file first.', true);
      return;
    }
    const fileSnap = hubState.pendingFile;
    const preset = getModulePreset(hubState.currentView);
    const contextPrefix = hubState.currentView && hubState.currentView !== 'ai'
      ? `[Current screen: ${preset.label}] `
      : '';
    hubState.composerDraft = '';
    hubState.pendingUserBubble = {
      text: q || (fileSnap ? `Analyze ${fileSnap.name}` : ''),
      filename: fileSnap ? fileSnap.name : '',
      report_id: '',
      ts: new Date().toISOString()
    };
    hubState.chatBusy = true;
    renderCopilotDrawer();
    try {
      const r = await sentinelFetch('/api/ai/gemini/chat', {
        method: 'POST',
        body: {
          message: q ? `${contextPrefix}${q}` : '',
          month: window.HRMS_ACTIVE_MONTH?.() || '',
          thread_id: hubState.activeThreadId || '',
          use_memory: hubState.useMemory !== false,
          file_base64: fileSnap ? fileSnap.base64 : '',
          filename: fileSnap ? fileSnap.name : '',
          report_id: ''
        }
      });
      if (r.ok && r.data?.ok) {
        if (r.data.thread) {
          hubState.activeThread = r.data.thread;
          hubState.activeThreadId = r.data.thread.id;
          saveLastThreadId(r.data.thread.id);
        }
        if (Array.isArray(r.data.chat_threads)) {
          hubState.chatThreads = r.data.chat_threads;
        }
        hubState.pendingFile = null;
        await refreshGeminiMeta();
      } else {
        hubState.composerDraft = q;
        notifyToast(r.data?.error || 'Assistant request failed', true);
      }
    } catch (err) {
      hubState.composerDraft = q;
      notifyToast(`Assistant error: ${err.message}`, true);
    } finally {
      hubState.chatBusy = false;
      hubState.pendingUserBubble = null;
      syncCopilotUI();
      const nextInp = document.getElementById('ai-copilot-input');
      if (nextInp && hubState.copilotOpen) nextInp.focus();
    }
  }

  function renderCopilotDrawer() {
    const drawer = document.getElementById('ai-copilot-drawer');
    if (!drawer) return;
    const preset = getModulePreset(hubState.currentView);
    const g = hubState.geminiConfig || { configured: false, enabled: false, model: 'gemini-3.5-flash-lite' };
    const badge = getGeminiStatusBadge(g);
    const activeMonth = window.HRMS_ACTIVE_MONTH?.() || '';
    const activeThread = hubState.activeThread;
    const messages = Array.isArray(activeThread?.messages) ? activeThread.messages : [];
    const threads = Array.isArray(hubState.chatThreads) ? hubState.chatThreads : [];
    const activeRulesCount = (hubState.rulesData?.rules || []).filter((r) => r.is_active !== false).length;

    drawer.innerHTML = `
      <header class="ai-copilot-head">
        <div class="ai-copilot-head-top">
          <div class="ai-copilot-brand">
            <span class="ai-copilot-fab-dot" aria-hidden="true"></span>
            <div>
              <div class="ai-copilot-title">Smart Assistant Copilot</div>
              <div class="ai-copilot-sub">Helping in <strong>${esc(preset.label)}</strong> · ${activeRulesCount} constant rule(s)</div>
            </div>
          </div>
          <div class="ai-copilot-head-actions">
            <button type="button" class="btn btn-xs" id="btn-copilot-expand" title="Open full 2-pane Smart Assistant Studio">Full Studio</button>
            <button type="button" class="btn btn-xs" id="btn-copilot-keys" title="Gemini API Keys & Logs">Keys</button>
            <button type="button" class="btn btn-xs" id="btn-copilot-close" aria-label="Close Copilot">&times;</button>
          </div>
        </div>
        <div class="ai-copilot-toolbar">
          <select id="ai-copilot-thread-sel" class="ai-copilot-thread-sel" aria-label="Switch conversation">
            <option value="">+ New Conversation</option>
            ${threads.slice(0, 20).map((t) => `<option value="${esc(t.id)}" ${t.id === hubState.activeThreadId ? 'selected' : ''}>${esc(t.title)} (${t.message_count || 0})</option>`).join('')}
          </select>
          <button type="button" class="btn btn-xs ai-memory-pill ${hubState.useMemory !== false ? 'is-on' : 'is-off'}" id="btn-copilot-memory" title="Toggle multi-turn memory">
            <span class="ai-memory-dot" aria-hidden="true"></span>${hubState.useMemory !== false ? `Mem (${Math.min(messages.length, 24)})` : 'Mem Off'}
          </button>
          <span class="badge ${badge.cls}">${esc(badge.text)}</span>
        </div>
      </header>

      <div class="ai-copilot-chips-bar">
        <span class="ai-copilot-chips-lbl">Quick actions for ${esc(preset.shortLabel)}:</span>
        <div class="ai-copilot-chips-list">
          ${preset.chips.map((c) => `<button type="button" class="ai-copilot-chip" data-copilot-chip="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
      </div>

      <div class="ai-copilot-stream" id="ai-copilot-stream">
        ${(messages.length || hubState.pendingUserBubble) ? `
          ${messages.map((m) => m.role === 'user' ? `
            <div class="ai-msg-row ai-msg-row-user">
              <div class="ai-msg-bubble ai-msg-user">
                ${m.filename ? `<div class="ai-msg-attach-row"><span class="ai-msg-attach-chip">&#128196; ${esc(m.filename)}</span></div>` : ''}
                <div class="ai-msg-text">${esc(String(m.text || '').replace(/^\[Current screen:[^\]]+\]\s*/i, ''))}</div>
                <div class="ai-msg-time-user">${esc(formatChatTime(m.ts))}</div>
              </div>
            </div>
          ` : `
            <div class="ai-msg-row ai-msg-row-assistant">
              <div class="ai-msg-avatar" aria-hidden="true">AI</div>
              <div class="ai-msg-bubble ai-msg-assistant">
                ${renderAssistantBubbleBody(m, activeMonth)}
              </div>
            </div>
          `).join('')}
          ${hubState.chatBusy && hubState.pendingUserBubble ? `
            <div class="ai-msg-row ai-msg-row-user">
              <div class="ai-msg-bubble ai-msg-user">
                ${hubState.pendingUserBubble.filename ? `<div class="ai-msg-attach-row"><span class="ai-msg-attach-chip">&#128196; ${esc(hubState.pendingUserBubble.filename)}</span></div>` : ''}
                <div class="ai-msg-text">${esc(hubState.pendingUserBubble.text)}</div>
                <div class="ai-msg-time-user">Sending…</div>
              </div>
            </div>
            <div class="ai-msg-row ai-msg-row-assistant">
              <div class="ai-msg-avatar" aria-hidden="true">AI</div>
              <div class="ai-msg-bubble ai-msg-assistant ai-typing-bubble">
                <span class="ai-typing-dots" aria-label="Assistant is thinking"><i></i><i></i><i></i></span>
                <span class="ai-typing-label">Thinking with ${esc(preset.label)} context…</span>
              </div>
            </div>
          ` : ''}
        ` : `
          <div class="ai-copilot-empty">
            <div class="ai-copilot-empty-title">Ready to help in ${esc(preset.label)}</div>
            <p>Ask any question, upload an attendance Excel/CSV, or click a quick action above. Your conversation memory and branch-wise rules stay active across every module.</p>
          </div>
        `}
      </div>

      <form id="ai-copilot-form" class="ai-copilot-composer">
        ${hubState.pendingFile ? `
          <div class="ai-composer-attachments">
            <span class="ai-attach-pill">&#128196; ${esc(hubState.pendingFile.name)} <button type="button" class="ai-attach-x" id="btn-copilot-clear-file" aria-label="Remove file">&times;</button></span>
          </div>
        ` : ''}
        <div class="ai-copilot-input-row">
          <input type="file" id="ai-copilot-file-in" accept=".xlsx,.xls,.csv" style="display:none" />
          <button type="button" class="btn btn-sm" id="btn-copilot-attach" title="Upload Attendance Excel or CSV">&#128206;</button>
          <textarea id="ai-copilot-input" class="ai-chat-textarea" rows="1" placeholder="Ask about ${esc(preset.label)}… (Enter to send)" ${hubState.chatBusy ? 'disabled' : ''}>${esc(hubState.composerDraft)}</textarea>
          <button type="submit" class="btn btn-primary btn-sm" id="btn-copilot-send" ${hubState.chatBusy ? 'disabled' : ''}>${hubState.chatBusy ? '…' : 'Send'}</button>
        </div>
      </form>
    `;

    const stream = drawer.querySelector('#ai-copilot-stream');
    if (stream) requestAnimationFrame(() => { stream.scrollTop = stream.scrollHeight; });

    drawer.querySelector('#btn-copilot-close')?.addEventListener('click', closeCopilot);
    drawer.querySelector('#btn-copilot-keys')?.addEventListener('click', () => openGeminiModal('keys'));
    drawer.querySelector('#btn-copilot-expand')?.addEventListener('click', () => {
      closeCopilot();
      jumpToModule('ai');
    });
    drawer.querySelector('#btn-copilot-memory')?.addEventListener('click', () => {
      hubState.useMemory = hubState.useMemory === false;
      notifyToast(hubState.useMemory ? 'Conversation memory enabled.' : 'Conversation memory paused.');
      renderCopilotDrawer();
    });

    const threadSel = drawer.querySelector('#ai-copilot-thread-sel');
    if (threadSel) {
      threadSel.onchange = async () => {
        const val = threadSel.value;
        if (!val) {
          hubState.activeThreadId = '';
          hubState.activeThread = null;
          saveLastThreadId('');
        } else {
          await loadChatThread(val);
        }
        renderCopilotDrawer();
      };
    }

    drawer.querySelectorAll('[data-copilot-chip]').forEach((chip) => {
      chip.addEventListener('click', () => sendCopilotAsk(chip.dataset.copilotChip));
    });

    const attachBtn = drawer.querySelector('#btn-copilot-attach');
    const fileIn = drawer.querySelector('#ai-copilot-file-in');
    if (attachBtn && fileIn) {
      attachBtn.onclick = () => fileIn.click();
      fileIn.onchange = () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          hubState.pendingFile = { name: f.name, base64: b64 };
          renderCopilotDrawer();
        };
        reader.readAsDataURL(f);
      };
    }
    drawer.querySelector('#btn-copilot-clear-file')?.addEventListener('click', () => {
      hubState.pendingFile = null;
      renderCopilotDrawer();
    });

    drawer.ondragover = (e) => { e.preventDefault(); drawer.classList.add('is-dragover'); };
    drawer.ondragleave = () => { drawer.classList.remove('is-dragover'); };
    drawer.ondrop = (e) => {
      e.preventDefault();
      drawer.classList.remove('is-dragover');
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        hubState.pendingFile = { name: f.name, base64: b64 };
        notifyToast(`Attached ${f.name} — click Send to analyze.`);
        renderCopilotDrawer();
      };
      reader.readAsDataURL(f);
    };

    const form = drawer.querySelector('#ai-copilot-form');
    const inp = drawer.querySelector('#ai-copilot-input');
    if (inp) {
      inp.oninput = () => {
        hubState.composerDraft = inp.value;
        inp.style.height = 'auto';
        inp.style.height = `${Math.min(120, Math.max(38, inp.scrollHeight))}px`;
      };
      inp.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendCopilotAsk(inp.value);
        }
      };
    }
    if (form && inp) {
      form.onsubmit = (e) => { e.preventDefault(); sendCopilotAsk(inp.value); };
    }

    function findCopilotMsgResult(msgId) {
      const msgs = hubState.activeThread?.messages || [];
      const found = msgs.find((m) => m.id === msgId);
      return found ? found.result : null;
    }

    drawer.querySelectorAll('[data-copy-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const res = findCopilotMsgResult(btn.dataset.copyMsgId);
        if (!res) return;
        const txt = [res.title || '', res.summary || '', ...(res.bullets || []).map((b) => `- ${b}`)].filter(Boolean).join('\n');
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(txt);
            notifyToast('Copied response to clipboard.');
          }
        } catch (err) { console.warn('[Copilot] copy warning:', err.message); }
      };
    });

    drawer.querySelectorAll('[data-apply-att-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const item = findCopilotMsgResult(btn.dataset.applyAttMsgId);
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
          syncCopilotUI();
        } else {
          notifyToast(r.data?.error || 'Could not apply attendance', true);
        }
      };
    });

    drawer.querySelectorAll('[data-apply-fix-msg-id]').forEach((btn) => {
      btn.onclick = async () => {
        const item = findCopilotMsgResult(btn.dataset.applyFixMsgId);
        if (!item || !item.proposed_fixes?.length) return;
        const ok = await askConfirm(
          'Apply ERP Fixes?',
          `Apply ${item.proposed_fixes.length} proposed fix(es) to your Simple HR ERP?`,
          'Apply Fixes'
        );
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/apply-fixes', {
          method: 'POST',
          body: { month: item.active_month, fixes: item.proposed_fixes }
        });
        if (r.ok && r.data?.ok) {
          notifyToast(`Applied ${r.data.applied_count} ERP fix(es) successfully.`);
          if (typeof window.HRMS_V2?.reloadStore === 'function') await window.HRMS_V2.reloadStore();
          await refreshGeminiMeta();
          await runScan({ triggerPopups: false, recordLearning: true });
          syncCopilotUI();
        } else {
          notifyToast(r.data?.error || 'Could not apply fixes', true);
        }
      };
    });

    drawer.querySelectorAll('[data-apply-one-fix]').forEach((btn) => {
      btn.onclick = async () => {
        const msgId = btn.dataset.fixMsgId;
        const idx = Number(btn.dataset.applyOneFix);
        const item = findCopilotMsgResult(msgId);
        const fix = item?.proposed_fixes?.[idx];
        if (!fix) return;
        const ok = await askConfirm('Apply ERP Fix?', `${fix.label || fix.type}: set ${fix.field} to ${JSON.stringify(fix.new_value)}?`, 'Apply Fix');
        if (!ok) return;
        const r = await sentinelFetch('/api/ai/gemini/apply-fixes', {
          method: 'POST',
          body: { month: item.active_month, fixes: [fix] }
        });
        if (r.ok && r.data?.ok) {
          notifyToast(`Applied fix: ${fix.label || fix.type}`);
          if (typeof window.HRMS_V2?.reloadStore === 'function') await window.HRMS_V2.reloadStore();
          await refreshGeminiMeta();
          await runScan({ triggerPopups: false, recordLearning: true });
          syncCopilotUI();
        } else {
          notifyToast(r.data?.error || 'Could not apply fix', true);
        }
      };
    });

    drawer.querySelectorAll('[data-hub-jump]').forEach((btn) => {
      btn.onclick = () => {
        closeCopilot();
        jumpToModule(btn.dataset.hubJump);
      };
    });
  }

  window.AI_SENTINEL = {
    start,
    scan: runScan,
    openPanel,
    closePanel,
    openCopilot,
    closeCopilot,
    toggleCopilot,
    onViewChanged,
    openGeminiModal,
    closeGeminiModal,
    loadHubData,
    renderHubView,
    wireHubView,
    getLastResult: () => uiState.lastResult
  };
})();
