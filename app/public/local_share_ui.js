// Simple HR v3.7 Final Build — Local Share UI (Zero-Config One-Click hr.local + Live Activity & Log History)
// Zero external dependencies · Strict CSP (zero inline on*=) · Custom modals only

(function initLocalShareUI() {
  const lsState = {
    status: null,
    loading: false,
    toggling: false,
    activeTab: 'live', // 'live' | 'history' | 'sessions'
    livePaused: false,
    search: '',
    category: 'ALL',
    pollTimer: null,
    lastRefreshedAt: null
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  function getCsrfToken() {
    return window.HRMS_V2?.state?.csrfToken || '';
  }

  async function refreshCsrfToken() {
    try {
      const r = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const data = await r.json().catch(() => ({}));
      if (data && data.csrfToken && window.HRMS_V2?.state) {
        window.HRMS_V2.state.csrfToken = data.csrfToken;
        return data.csrfToken;
      }
    } catch (err) {
      console.warn('[LocalShare] CSRF refresh skipped:', err.message);
    }
    return getCsrfToken();
  }

  async function lsFetch(url, opts = {}, _retried = false) {
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { ...(opts.headers || {}) };
    if (opts.body && typeof opts.body !== 'string') {
      headers['Content-Type'] = 'application/json';
    }
    if (method !== 'GET' && method !== 'HEAD') {
      let token = getCsrfToken();
      if (!token) token = await refreshCsrfToken();
      if (token) headers['X-CSRF-Token'] = token;
    }
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: opts.body ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : undefined,
        credentials: 'same-origin'
      });
      const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (res.status === 403 && !_retried && String(data.error || '').toLowerCase().includes('csrf')) {
        await refreshCsrfToken();
        return lsFetch(url, opts, true);
      }
      return { ok: res.ok && data.ok !== false, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { ok: false, error: err.message || 'Network error' } };
    }
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    } catch (err) {
      return String(iso).slice(11, 19);
    }
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    } catch (err) {
      return String(iso).slice(0, 19).replace('T', ' ');
    }
  }

  function fmtUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }

  function fmtDurationBetween(startIso, endIso) {
    const a = Date.parse(startIso || '');
    const b = endIso ? Date.parse(endIso) : Date.now();
    if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return '—';
    return fmtUptime(Math.floor((b - a) / 1000));
  }

  function categoryBadge(cat, status) {
    const c = String(cat || 'view').toLowerCase();
    if (c === 'error' || Number(status) >= 400) return '<span class="ls-badge ls-badge-err">Error</span>';
    if (c === 'auth') return '<span class="ls-badge ls-badge-auth">Auth</span>';
    if (c === 'write') return '<span class="ls-badge ls-badge-write">Change</span>';
    if (c === 'export') return '<span class="ls-badge ls-badge-export">Export</span>';
    if (c === 'system') return '<span class="ls-badge ls-badge-sys">System</span>';
    return '<span class="ls-badge ls-badge-view">View</span>';
  }

  async function copyText(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      toast(`Copied ${label || 'URL'}: ${text}`);
    } catch (err) {
      toast(`Copy failed — please copy manually: ${text}`);
    }
  }

  function stopPolling() {
    if (lsState.pollTimer) {
      clearInterval(lsState.pollTimer);
      lsState.pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    if (lsState.livePaused) return;
    lsState.pollTimer = setInterval(async () => {
      if (window.state?.view !== 'local_share' || lsState.livePaused || lsState.toggling) return;
      const activeEl = document.activeElement;
      const typingInSearch = activeEl && activeEl.id === 'ls-log-search';
      const r = await lsFetch('/api/local-share/status');
      if (r.ok && r.data.status) {
        lsState.status = r.data.status;
        lsState.lastRefreshedAt = new Date().toISOString();
        if (!typingInSearch) {
          patchLiveSections();
        }
      }
    }, 2000);
  }

  function filterEvents(events) {
    const q = String(lsState.search || '').trim().toLowerCase();
    const cat = String(lsState.category || 'ALL').toLowerCase();
    return (events || []).filter((ev) => {
      if (cat !== 'all' && String(ev.category || '').toLowerCase() !== cat) return false;
      if (!q) return true;
      return [ev.ip, ev.device, ev.user, ev.role, ev.action, ev.path, ev.method, String(ev.status)]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }

  function renderEventsRows(events, emptyText) {
    if (!events.length) {
      return `<tr><td colspan="7" class="ls-empty-cell">${esc(emptyText)}</td></tr>`;
    }
    return events.map((ev) => `
      <tr class="${ev.status >= 400 ? 'ls-row-err' : ''}">
        <td class="mono ls-col-time" title="${esc(ev.ts)}">${esc(fmtDateTime(ev.ts))}</td>
        <td>
          <div class="ls-dev-main">${esc(ev.device)}</div>
          <div class="ls-dev-sub mono">${esc(ev.ip)}</div>
        </td>
        <td>
          <div class="ls-user-main">${esc(ev.user)}</div>
          <div class="ls-dev-sub">${esc(String(ev.role || 'guest').toUpperCase())}</div>
        </td>
        <td>${categoryBadge(ev.category, ev.status)}</td>
        <td>
          <div class="ls-act-main">${esc(ev.action)}</div>
          <div class="ls-dev-sub mono">${ev.protocol === 'https' ? '🔒 HTTPS · ' : ''}${esc(ev.method)} ${esc(ev.path)}</div>
        </td>
        <td class="num mono"><span class="ls-status-code ${ev.status >= 400 ? 'err' : 'ok'}">${esc(ev.status)}</span></td>
        <td class="num mono">${esc(ev.duration_ms)} ms</td>
      </tr>
    `).join('');
  }

  function renderDevicesHtml(st) {
    const devices = st.connected_devices || [];
    if (!st.enabled) {
      return `<div class="ls-devices-empty">Turn on <strong>Local Share</strong> above to see connected phones, tablets, and computers on your Wi-Fi/LAN in real time.</div>`;
    }
    if (!devices.length) {
      return `<div class="ls-devices-empty">Waiting for devices to open <strong class="mono">${esc(st.primary_url)}</strong> on your Wi-Fi/LAN…</div>`;
    }
    return `
      <div class="ls-devices-grid">
        ${devices.map((d) => `
          <div class="ls-device-card ${d.online ? 'online' : ''}">
            <div class="ls-device-head">
              <span class="ls-dot ${d.online ? 'live' : 'idle'}"></span>
              <strong class="ls-device-name">${esc(d.device)}</strong>
              <span class="ls-device-reqs">${esc(d.requests)} req</span>
            </div>
            <div class="ls-device-meta mono">${esc(d.ip)} · ${esc(d.last_user)}</div>
            <div class="ls-device-act">${esc(d.last_action)} · ${esc(fmtTime(d.last_seen))}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function patchLiveSections() {
    const st = lsState.status;
    if (!st) return;
    const uptimeEl = document.getElementById('ls-uptime-val');
    if (uptimeEl) uptimeEl.textContent = st.enabled ? fmtUptime(st.uptime_sec) : 'Off';
    const devCountEl = document.getElementById('ls-stat-devices');
    if (devCountEl) devCountEl.textContent = String(st.stats?.active_devices_now ?? 0);
    const reqCountEl = document.getElementById('ls-stat-reqs');
    if (reqCountEl) reqCountEl.textContent = String(st.stats?.session_requests ?? 0);
    const totalCountEl = document.getElementById('ls-stat-total');
    if (totalCountEl) totalCountEl.textContent = String(st.stats?.total_logged_events ?? 0);
    const errCountEl = document.getElementById('ls-stat-errors');
    if (errCountEl) errCountEl.textContent = String(st.stats?.errors_count ?? 0);
    const devWrap = document.getElementById('ls-devices-wrap');
    if (devWrap) devWrap.innerHTML = renderDevicesHtml(st);
    const tbody = document.getElementById('ls-events-tbody');
    if (tbody && (lsState.activeTab === 'live' || lsState.activeTab === 'history')) {
      const filtered = filterEvents(st.recent_events || []);
      tbody.innerHTML = renderEventsRows(
        filtered,
        st.enabled
          ? 'No matching activity yet. Open the hr.local URL from any device on the same Wi-Fi to see live activity here.'
          : 'Local Share is currently off. Historical logs will appear here once devices connect.'
      );
    }
    const syncStamp = document.getElementById('ls-sync-stamp');
    if (syncStamp && lsState.lastRefreshedAt) {
      syncStamp.textContent = `Updated ${fmtTime(lsState.lastRefreshedAt)}`;
    }
  }

  async function loadData() {
    lsState.loading = true;
    const r = await lsFetch('/api/local-share/status');
    lsState.loading = false;
    if (r.ok && r.data.status) {
      lsState.status = r.data.status;
      lsState.lastRefreshedAt = new Date().toISOString();
    }
    startPolling();
  }

  function onViewChanged(view) {
    if (view === 'local_share') {
      startPolling();
    } else {
      stopPolling();
    }
  }

  function renderView() {
    const st = lsState.status || {
      enabled: false,
      hostname: 'hr.local',
      lan_ip: '',
      lan_port: 4321,
      primary_url: 'http://hr.local:4321',
      fallback_url: '',
      mdns_active: false,
      mdns_method: 'none',
      mdns_note: '',
      uptime_sec: 0,
      connected_devices: [],
      stats: { session_requests: 0, total_logged_events: 0, total_sessions: 0, active_devices_now: 0, known_devices_total: 0, requests_last_5m: 0, errors_count: 0 },
      recent_events: [],
      sessions: []
    };

    const enabled = Boolean(st.enabled);
    const filteredEvents = filterEvents(st.recent_events || []);

    return `
      <section class="ls-shell">
        <!-- HERO ONE-CLICK ZERO-CONFIG CONTROL CARD -->
        <div class="card ls-hero-card ${enabled ? 'ls-hero-on' : 'ls-hero-off'}">
          <div class="ls-hero-top">
            <div class="ls-hero-info">
              <div class="ls-status-pill ${enabled ? 'on' : 'off'}">
                <span class="ls-dot ${enabled ? 'live' : 'off'}"></span>
                <span>${enabled ? 'LIVE ON LOCAL NETWORK' : 'PRIVATE — THIS COMPUTER ONLY'}</span>
              </div>
              <h2 class="ls-hero-title">Local Share — One-Click LAN Access</h2>
              <p class="ls-hero-sub">
                ${enabled
                  ? 'Anyone on the same Wi-Fi or office LAN can open Simple HR right now using the link below. Every device visit, sign-in, change, and export is tracked live.'
                  : 'Zero setup required. Click once to share Simple HR on your local Wi-Fi/LAN with a friendly <strong>hr.local</strong> address and full live activity monitoring.'}
              </p>
            </div>
            <div class="ls-hero-cta">
              <button type="button" id="ls-btn-toggle" class="btn ls-toggle-btn ${enabled ? 'btn-danger' : 'btn-primary'}" ${lsState.toggling ? 'disabled' : ''}>
                ${lsState.toggling
                  ? (enabled ? 'Disabling…' : 'Enabling…')
                  : (enabled ? 'Disable Local Share' : 'Enable Local Share (hr.local)')}
              </button>
              <div class="ls-cta-hint">
                ${enabled ? '1 click immediately disconnects all LAN devices' : '1 click turns on hr.local · turns off cleanly anytime'}
              </div>
            </div>
          </div>

          ${enabled ? `
            <div class="ls-url-strip">
              <div class="ls-url-box ls-url-primary">
                <div class="ls-url-lbl">${st.https_active ? '🔒 Encrypted HTTPS URL (Recommended)' : 'Friendly Network URL (Zero-Config mDNS)'}</div>
                <div class="ls-url-row">
                  <a href="${esc(st.primary_url)}" target="_blank" rel="noopener noreferrer" class="ls-url-link mono">${esc(st.primary_url)}</a>
                  <div style="display:flex;gap:6px">
                    <button type="button" class="btn btn-sm btn-primary" data-ls-copy="${esc(st.primary_url)}" data-ls-copy-label="HTTPS URL">Copy URL</button>
                    ${st.https_active ? `<button type="button" class="btn btn-sm" id="ls-btn-download-ca" title="Optional: Install once on phone/PC for green padlock with zero warning">Trust CA (.crt)</button>` : ''}
                  </div>
                </div>
                <div class="ls-url-meta">
                  ${st.https_active ? '🔒 TLS Encrypted (iOS/Android 365d compliant) · On iPhone after installing Trust CA, turn ON <strong>Settings → General → About → Certificate Trust Settings → Simple HR Local Share Root CA</strong>' : ''}
                  ${st.https_active ? '<br />' : ''}
                  ${st.mdns_active ? `✓ ${esc(st.mdns_note || st.mdns_method)}` : `⚠ ${esc(st.mdns_note || 'Use Direct IP URL below if router blocks .local')}`}
                  ${st.https_active && st.http_url ? ` · HTTP fallback: <span class="mono">${esc(st.http_url)}</span>` : ''}
                </div>
              </div>
              ${(st.all_urls && st.all_urls.length ? st.all_urls : (st.fallback_url ? [{ iface: st.lan_interface || 'LAN', ip: st.lan_ip, is_default: true, https_url: st.https_active ? `https://${st.lan_ip}:${st.https_port}` : '', http_url: `http://${st.lan_ip}:${st.lan_port}` }] : [])).map((u) => `
                <div class="ls-url-box">
                  <div class="ls-url-lbl">${u.is_default ? `Direct LAN IP — ${esc(u.iface)} (Active Router · Recommended)` : `Secondary Network — ${esc(u.iface)} (Other Subnet)`}</div>
                  <div class="ls-url-row">
                    <a href="${esc(st.https_active ? u.https_url : u.http_url)}" target="_blank" rel="noopener noreferrer" class="ls-url-link mono">${esc(st.https_active ? u.https_url : u.http_url)}</a>
                    <button type="button" class="btn btn-sm" data-ls-copy="${esc(st.https_active ? u.https_url : u.http_url)}" data-ls-copy-label="LAN IP URL">Copy</button>
                  </div>
                  <div class="ls-url-meta">
                    ${st.https_active ? `HTTP: <span class="mono">${esc(u.http_url)}</span> · ` : ''}${u.is_default ? 'Works on every phone/PC on your main Wi-Fi router' : 'Only for devices connected to this secondary subnet'}
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `
            <div class="ls-ready-strip">
              <span><strong>Active Network:</strong> ${st.lan_ip ? `<span class="mono">${esc(st.lan_ip)}</span> (${esc(st.lan_interface || 'LAN')}${st.interfaces?.length > 1 ? ` + ${st.interfaces.length - 1} more` : ''})` : 'Waiting for Wi-Fi / Ethernet'}</span>
              <span><strong>Target HTTPS:</strong> <span class="mono">https://hr.local:${esc(st.https_port || 4343)}</span></span>
              <span><strong>Target HTTP:</strong> <span class="mono">http://hr.local:${esc(st.lan_port || 4321)}</span></span>
              <span><strong>Security:</strong> Auto-generated local TLS encryption + full login, RBAC &amp; CSRF protection.</span>
            </div>
          `}

          <div class="ls-kpi-row">
            <div class="ls-kpi">
              <div class="ls-kpi-lbl">Session Uptime</div>
              <div class="ls-kpi-val mono" id="ls-uptime-val">${enabled ? fmtUptime(st.uptime_sec) : 'Off'}</div>
            </div>
            <div class="ls-kpi">
              <div class="ls-kpi-lbl">Active Devices (5m)</div>
              <div class="ls-kpi-val" id="ls-stat-devices">${st.stats?.active_devices_now ?? 0}</div>
            </div>
            <div class="ls-kpi">
              <div class="ls-kpi-lbl">Current Session Hits</div>
              <div class="ls-kpi-val" id="ls-stat-reqs">${st.stats?.session_requests ?? 0}</div>
            </div>
            <div class="ls-kpi">
              <div class="ls-kpi-lbl">Total Logged Events</div>
              <div class="ls-kpi-val" id="ls-stat-total">${st.stats?.total_logged_events ?? 0}</div>
            </div>
            <div class="ls-kpi">
              <div class="ls-kpi-lbl">Denied / Errors</div>
              <div class="ls-kpi-val ${Number(st.stats?.errors_count || 0) > 0 ? 'ls-val-err' : ''}" id="ls-stat-errors">${st.stats?.errors_count ?? 0}</div>
            </div>
          </div>
        </div>

        <!-- CONNECTED DEVICES STRIP -->
        <div class="card ls-devices-card">
          <div class="ls-section-head">
            <div>
              <h3>Connected Devices on Local Network</h3>
              <p class="ls-section-sub">Automatically detected phones, laptops, and browsers accessing Simple HR over LAN</p>
            </div>
            <div class="ls-live-controls">
              <span class="ls-sync-stamp" id="ls-sync-stamp">${lsState.lastRefreshedAt ? `Updated ${fmtTime(lsState.lastRefreshedAt)}` : ''}</span>
              <button type="button" class="btn btn-sm ${lsState.livePaused ? '' : 'btn-primary'}" id="ls-btn-pause">
                ${lsState.livePaused ? '▶ Resume Live Feed' : '● Live (2s) · Pause'}
              </button>
              <button type="button" class="btn btn-sm" id="ls-btn-refresh">Refresh</button>
            </div>
          </div>
          <div id="ls-devices-wrap">${renderDevicesHtml(st)}</div>
        </div>

        <!-- TABS: LIVE MONITOR / LOG HISTORY / SESSIONS -->
        <div class="card ls-logs-card">
          <div class="ls-tabs-bar">
            <div class="ls-tabs">
              <button type="button" class="ls-tab ${lsState.activeTab === 'live' ? 'active' : ''}" data-ls-tab="live">Live Activity Monitor</button>
              <button type="button" class="ls-tab ${lsState.activeTab === 'history' ? 'active' : ''}" data-ls-tab="history">Log History (${st.stats?.total_logged_events ?? 0})</button>
              <button type="button" class="ls-tab ${lsState.activeTab === 'sessions' ? 'active' : ''}" data-ls-tab="sessions">Share Sessions (${st.stats?.total_sessions ?? 0})</button>
            </div>
            <div class="ls-log-actions">
              <button type="button" class="btn btn-sm" id="ls-btn-export">Export CSV</button>
              <button type="button" class="btn btn-sm" id="ls-btn-clear">Clear Logs</button>
            </div>
          </div>

          ${lsState.activeTab === 'sessions' ? `
            <div class="table-wrap">
              <table class="ls-table" aria-label="Local Share Sessions">
                <thead>
                  <tr>
                    <th>Started</th>
                    <th>Ended</th>
                    <th>Duration</th>
                    <th>Network URL</th>
                    <th>Discovery</th>
                    <th>Enabled By</th>
                    <th class="num">Requests</th>
                  </tr>
                </thead>
                <tbody>
                  ${(st.sessions || []).length ? st.sessions.map((s) => `
                    <tr>
                      <td class="mono">${esc(fmtDateTime(s.started_at))}</td>
                      <td class="mono">${s.ended_at ? esc(fmtDateTime(s.ended_at)) : '<span class="ls-badge ls-badge-write">Active Now</span>'}</td>
                      <td class="mono">${esc(fmtDurationBetween(s.started_at, s.ended_at))}</td>
                      <td class="mono">${esc(s.primary_url || '')}<div class="ls-dev-sub">${esc(s.fallback_url || '')}</div></td>
                      <td>${esc(s.mdns_method || '—')}</td>
                      <td>${esc(s.started_by || '—')}${s.ended_by ? `<div class="ls-dev-sub">Off by ${esc(s.ended_by)}</div>` : ''}</td>
                      <td class="num mono">${esc(s.requests ?? 0)}</td>
                    </tr>
                  `).join('') : `<tr><td colspan="7" class="ls-empty-cell">No Local Share sessions recorded yet.</td></tr>`}
                </tbody>
              </table>
            </div>
          ` : `
            <div class="ls-filter-bar">
              <input type="search" id="ls-log-search" class="ls-search-input" placeholder="Filter by IP, device, user, action, or path…" value="${esc(lsState.search)}" />
              <select id="ls-log-cat" class="ls-cat-select" aria-label="Filter log category">
                <option value="ALL" ${lsState.category === 'ALL' ? 'selected' : ''}>All Activity</option>
                <option value="auth" ${lsState.category === 'auth' ? 'selected' : ''}>Logins &amp; Auth</option>
                <option value="view" ${lsState.category === 'view' ? 'selected' : ''}>Views &amp; Reads</option>
                <option value="write" ${lsState.category === 'write' ? 'selected' : ''}>Changes &amp; Saves</option>
                <option value="export" ${lsState.category === 'export' ? 'selected' : ''}>Exports &amp; Payslips</option>
                <option value="error" ${lsState.category === 'error' ? 'selected' : ''}>Errors &amp; Denied</option>
                <option value="system" ${lsState.category === 'system' ? 'selected' : ''}>System Events</option>
              </select>
            </div>
            <div class="table-wrap">
              <table class="ls-table" aria-label="Local Share Activity Logs">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Device &amp; IP</th>
                    <th>User</th>
                    <th>Type</th>
                    <th>Activity</th>
                    <th class="num">Status</th>
                    <th class="num">Speed</th>
                  </tr>
                </thead>
                <tbody id="ls-events-tbody">
                  ${renderEventsRows(
                    filteredEvents,
                    enabled
                      ? 'No matching activity yet. Open the hr.local URL from any device on the same Wi-Fi to see live activity here.'
                      : 'Local Share is currently off. Enable Local Share above to start sharing & tracking activity.'
                  )}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </section>
    `;
  }

  function bindEvents() {
    const rerender = () => {
      if (typeof window.render === 'function') window.render();
    };

    const toggleBtn = document.getElementById('ls-btn-toggle');
    if (toggleBtn) {
      toggleBtn.onclick = async () => {
        if (lsState.toggling) return;
        const currentlyOn = Boolean(lsState.status?.enabled);
        lsState.toggling = true;
        rerender();
        const endpoint = currentlyOn ? '/api/local-share/disable' : '/api/local-share/enable';
        const r = await lsFetch(endpoint, { method: 'POST', body: {} });
        lsState.toggling = false;
        if (r.ok && r.data.status) {
          lsState.status = r.data.status;
          lsState.lastRefreshedAt = new Date().toISOString();
          toast(currentlyOn
            ? 'Local Share disabled — network access closed immediately'
            : `Local Share enabled on ${r.data.status.primary_url}`);
        } else {
          toast(r.data?.error || 'Could not update Local Share state');
        }
        rerender();
      };
    }

    document.querySelectorAll('[data-ls-copy]').forEach((btn) => {
      btn.onclick = () => copyText(btn.dataset.lsCopy || '', btn.dataset.lsCopyLabel || 'URL');
    });

    const caBtn = document.getElementById('ls-btn-download-ca');
    if (caBtn) {
      caBtn.onclick = () => {
        window.open('/local-share/ca.crt', '_blank', 'noopener');
        toast('Downloading SimpleHR-Local-CA.crt — install & trust once on your phone/PC for zero HTTPS warnings');
      };
    }

    const pauseBtn = document.getElementById('ls-btn-pause');
    if (pauseBtn) {
      pauseBtn.onclick = () => {
        lsState.livePaused = !lsState.livePaused;
        if (lsState.livePaused) stopPolling();
        else startPolling();
        rerender();
      };
    }

    const refreshBtn = document.getElementById('ls-btn-refresh');
    if (refreshBtn) {
      refreshBtn.onclick = async () => {
        const r = await lsFetch('/api/local-share/status');
        if (r.ok && r.data.status) {
          lsState.status = r.data.status;
          lsState.lastRefreshedAt = new Date().toISOString();
          rerender();
          toast('Local Share monitor refreshed');
        }
      };
    }

    document.querySelectorAll('[data-ls-tab]').forEach((btn) => {
      btn.onclick = () => {
        lsState.activeTab = btn.dataset.lsTab || 'live';
        rerender();
      };
    });

    const searchInput = document.getElementById('ls-log-search');
    if (searchInput) {
      searchInput.oninput = () => {
        lsState.search = searchInput.value;
        patchLiveSections();
      };
    }

    const catSelect = document.getElementById('ls-log-cat');
    if (catSelect) {
      catSelect.onchange = () => {
        lsState.category = catSelect.value || 'ALL';
        patchLiveSections();
      };
    }

    const exportBtn = document.getElementById('ls-btn-export');
    if (exportBtn) {
      exportBtn.onclick = () => {
        window.open('/api/local-share/logs/export', '_blank', 'noopener');
      };
    }

    const clearBtn = document.getElementById('ls-btn-clear');
    if (clearBtn) {
      clearBtn.onclick = async () => {
        const ok = typeof window.uiConfirm === 'function'
          ? await window.uiConfirm('Clear all saved Local Share activity logs and past sessions? This cannot be undone.', {
              title: 'Clear Local Share Logs',
              confirmText: 'Clear Logs',
              danger: true
            })
          : true;
        if (!ok) return;
        const r = await lsFetch('/api/local-share/logs/clear', { method: 'POST', body: {} });
        if (r.ok && r.data.status) {
          lsState.status = r.data.status;
          lsState.lastRefreshedAt = new Date().toISOString();
          toast('Local Share logs cleared');
          rerender();
        } else {
          toast(r.data?.error || 'Failed to clear logs');
        }
      };
    }
  }

  window.LOCAL_SHARE_UI = {
    loadData,
    renderView,
    bindEvents,
    onViewChanged,
    getStatus: () => lsState.status
  };
})();
