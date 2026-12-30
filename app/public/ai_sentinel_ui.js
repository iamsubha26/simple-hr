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
      b.onclick = () => { uiState.activeTab = b.dataset.aiTab; renderPanel(); };
    });
    const rescanBtn = panel.querySelector('#btn-ai-rescan');
    if (rescanBtn) rescanBtn.onclick = () => runScan({ triggerPopups: false, recordLearning: true });

    const readAllBtn = panel.querySelector('#btn-ai-read-all');
    if (readAllBtn) {
      readAllBtn.onclick = async () => {
        const ids = (res.findings || []).map((f) => f.id);
        await sendFeedback({ action: 'read_all', ids });
        await runScan({ triggerPopups: false, recordLearning: false });
      };
    }

    const restoreBtn = panel.querySelector('#btn-ai-restore-dismissed');
    if (restoreBtn) {
      restoreBtn.onclick = async () => {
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
      b.onclick = async () => {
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
      document.addEventListener('click', (e) => {
        if (uiState.panelOpen && wrap && !wrap.contains(e.target)) closePanel();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && uiState.panelOpen) closePanel();
      });
    }

    runScan({ triggerPopups: true, recordLearning: true });
    if (uiState.pollTimer) clearInterval(uiState.pollTimer);
    uiState.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        runScan({ triggerPopups: true, recordLearning: false });
      }
    }, 45000);
  }

  window.AI_SENTINEL = {
    start,
    scan: runScan,
    openPanel,
    closePanel,
    getLastResult: () => uiState.lastResult
  };
})();
