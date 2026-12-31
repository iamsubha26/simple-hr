// Simple HR — Dedicated Biometric Device & Punch Management Hub (v3.7 Final Build)
// 100% On-Device · Zero External Dependencies · Zero Inline Handlers · Zero Native Dialogs
(function () {
  'use strict';

  const bhState = {
    tab: 'devices', // 'devices' | 'punches' | 'matrix' | 'ai_sync' | 'individual'
    month: '',
    dateFilter: '',
    employeeFilter: '',
    deviceFilter: '',
    searchFilter: '',
    punchView: 'inout', // 'inout' (1st=IN, Last=OUT) | 'raw'
    summaryMode: 'monthwise', // 'daywise' | 'datewise' | 'monthwise' | 'all'
    summaryDate: new Date().toISOString().slice(0, 10),
    summaryFrom: '',
    summaryTo: '',
    summaryBranch: 'ALL',
    summaryData: null,
    indBranch: 'ALL',
    indEmployeeId: '',
    indPinQuery: '',
    indMode: 'monthwise', // 'daywise' | 'datewise' | 'monthwise' | 'all'
    indDate: new Date().toISOString().slice(0, 10),
    indFrom: '',
    indTo: '',
    indMonth: '',
    indData: null,
    pullDeviceId: 'ALL',
    pullMode: 'all',
    pullDate: new Date().toISOString().slice(0, 10),
    pullFrom: '',
    pullTo: '',
    pullMonth: '',
    pullEmployeeId: '',
    pullPin: '',
    importBranch: 'AUTO',
    lastImportResult: null,
    showSetupDrawer: false,
    autoRefresh: true,
    autoRefreshTimer: null,
    loading: false,
    devices: [],
    pendingDevices: [],
    unmappedPins: [],
    liveBoard: null,
    recentPunches: [],
    trafficLog: [],
    network: null,
    lanScanResults: [],
    punches: [],
    punchTotal: 0,
    dailyGrid: null,
    aiAudit: null,
    syncPreview: null,
    onlyWithBioData: true
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getActiveMonth() {
    if (bhState.month) return bhState.month;
    const m = window.HRMS_ACTIVE_MONTH?.() || window.state?.selectedMonth || new Date().toISOString().slice(0, 7);
    bhState.month = m;
    return m;
  }

  function getCsrf() {
    return window.HRMS_V2?.state?.csrfToken || '';
  }

  function showToast(msg, type = 'ok') {
    if (typeof window.toast === 'function') window.toast(msg, type);
    else console.log(`[Biometric Hub] ${msg}`);
  }

  async function apiJson(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.method && opts.method !== 'GET') {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      if (getCsrf()) headers['X-CSRF-Token'] = getCsrf();
    }
    const res = await fetch(url, { ...opts, headers });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return { status: res.status, ok: res.ok && data.ok !== false, data };
  }

  function openModal(title, htmlBody, onBind) {
    const existing = document.getElementById('bio-hub-modal-backdrop');
    if (existing) existing.remove();
    const bd = document.createElement('div');
    bd.id = 'bio-hub-modal-backdrop';
    bd.className = 'modal-backdrop';
    bd.innerHTML = `
      <div class="modal-card bio-hub-modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head">
          <h3>${esc(title)}</h3>
          <button type="button" class="btn btn-sm" id="bio-hub-modal-close" aria-label="Close dialog">✕</button>
        </div>
        <div class="modal-body">${htmlBody}</div>
      </div>`;
    document.body.appendChild(bd);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close();
    };
    const close = () => {
      document.removeEventListener('keydown', onKeyDown);
      bd.remove();
    };
    document.addEventListener('keydown', onKeyDown);
    bd.addEventListener('click', (e) => { if (e.target === bd) close(); });
    bd.querySelector('#bio-hub-modal-close')?.addEventListener('click', close);
    bd.querySelectorAll('[data-modal-cancel]').forEach((btn) => btn.addEventListener('click', close));
    if (typeof onBind === 'function') onBind(bd, close);
  }

  function buildSummaryQueryParams() {
    const ym = getActiveMonth();
    const qs = new URLSearchParams({ mode: bhState.summaryMode || 'monthwise', month: ym });
    if (bhState.summaryMode === 'daywise' && bhState.summaryDate) qs.set('date', bhState.summaryDate);
    if (bhState.summaryMode === 'datewise') {
      if (bhState.summaryFrom) qs.set('from_date', bhState.summaryFrom);
      if (bhState.summaryTo) qs.set('to_date', bhState.summaryTo);
    }
    if (bhState.summaryBranch && bhState.summaryBranch !== 'ALL') qs.set('branch', bhState.summaryBranch);
    if (bhState.employeeFilter) qs.set('employee_id', bhState.employeeFilter);
    if (bhState.deviceFilter) qs.set('device_id', bhState.deviceFilter);
    if (bhState.searchFilter) qs.set('search', bhState.searchFilter);
    return qs;
  }

  function buildIndividualQueryParams() {
    const ym = bhState.indMonth || getActiveMonth();
    const qs = new URLSearchParams({ mode: bhState.indMode || 'monthwise', month: ym });
    if (bhState.indEmployeeId) qs.set('employee_id', bhState.indEmployeeId);
    if (bhState.indPinQuery) qs.set('pin', bhState.indPinQuery);
    if (bhState.indMode === 'daywise' && bhState.indDate) qs.set('date', bhState.indDate);
    if (bhState.indMode === 'datewise') {
      if (bhState.indFrom) qs.set('from_date', bhState.indFrom);
      if (bhState.indTo) qs.set('to_date', bhState.indTo);
    }
    return qs;
  }

  async function loadData(forceAll = false) {
    bhState.loading = true;
    const ym = getActiveMonth();
    const today = new Date().toISOString().slice(0, 10);
    if (!bhState.summaryFrom) bhState.summaryFrom = `${ym}-01`;
    if (!bhState.summaryTo) bhState.summaryTo = today;
    if (!bhState.indFrom) bhState.indFrom = `${ym}-01`;
    if (!bhState.indTo) bhState.indTo = today;
    if (!bhState.indMonth) bhState.indMonth = ym;
    try {
      const qs = new URLSearchParams({ month: ym, limit: '500' });
      if (bhState.dateFilter) qs.set('date', bhState.dateFilter);
      if (bhState.employeeFilter) qs.set('employee_id', bhState.employeeFilter);
      if (bhState.deviceFilter) qs.set('device_id', bhState.deviceFilter);
      if (bhState.searchFilter) qs.set('search', bhState.searchFilter);

      const tasks = [
        apiJson(`/api/biometric/devices?date=${encodeURIComponent(today)}`),
        apiJson(`/api/biometric/punches?${qs.toString()}`)
      ];
      if (forceAll || bhState.tab === 'matrix' || !bhState.dailyGrid) {
        tasks.push(apiJson(`/api/biometric/daily-grid?month=${encodeURIComponent(ym)}`));
      } else {
        tasks.push(Promise.resolve(null));
      }
      if (forceAll || bhState.tab === 'ai_sync' || !bhState.syncPreview) {
        tasks.push(apiJson(`/api/biometric/sync-attendance/preview?month=${encodeURIComponent(ym)}`));
      } else {
        tasks.push(Promise.resolve(null));
      }
      if (forceAll || bhState.tab === 'punches' || !bhState.summaryData) {
        tasks.push(apiJson(`/api/biometric/summary?${buildSummaryQueryParams().toString()}`));
      } else {
        tasks.push(Promise.resolve(null));
      }
      if ((forceAll || bhState.tab === 'individual') && (bhState.indEmployeeId || bhState.indPinQuery)) {
        tasks.push(apiJson(`/api/biometric/individual?${buildIndividualQueryParams().toString()}`));
      } else {
        tasks.push(Promise.resolve(null));
      }

      const [devRes, punchRes, gridRes, syncRes, sumRes, indRes] = await Promise.all(tasks);
      if (devRes?.ok) {
        bhState.devices = devRes.data.devices || [];
        bhState.pendingDevices = devRes.data.pending_devices || [];
        bhState.unmappedPins = devRes.data.unmapped_pins || [];
        bhState.liveBoard = devRes.data.live_board || null;
        bhState.recentPunches = devRes.data.recent_punches || [];
        bhState.trafficLog = devRes.data.traffic_log || [];
        bhState.network = devRes.data.network || null;
      }
      if (punchRes?.ok) {
        bhState.punches = punchRes.data.punches || [];
        bhState.punchTotal = Number(punchRes.data.total || bhState.punches.length);
      }
      if (gridRes?.ok) {
        bhState.dailyGrid = gridRes.data;
      }
      if (syncRes?.ok) {
        bhState.syncPreview = syncRes.data;
      }
      if (sumRes?.ok) {
        bhState.summaryData = sumRes.data;
      }
      if (indRes?.ok) {
        bhState.indData = indRes.data;
      }
    } catch (err) {
      console.warn('[Biometric Hub] Load error:', err.message);
      showToast(`Biometric Hub load failed: ${err.message}`, 'err');
    } finally {
      bhState.loading = false;
    }
  }

  function stopAutoRefresh() {
    if (bhState.autoRefreshTimer) {
      clearInterval(bhState.autoRefreshTimer);
      bhState.autoRefreshTimer = null;
    }
  }

  function syncAutoRefreshTimer() {
    stopAutoRefresh();
    if (!bhState.autoRefresh) return;
    if (window.state?.view !== 'biometric' || bhState.tab !== 'devices') return;
    bhState.autoRefreshTimer = setInterval(async () => {
      if (window.state?.view !== 'biometric' || bhState.tab !== 'devices' || !bhState.autoRefresh) {
        stopAutoRefresh();
        return;
      }
      if (document.getElementById('bio-hub-modal-backdrop')) return;
      await loadData(false);
      if (window.state?.view === 'biometric') window.render();
    }, 5000);
  }

  function renderMonthOptions() {
    const months = Object.keys(window.state?.store?.payroll_months || {}).sort().reverse();
    const ym = getActiveMonth();
    if (!months.includes(ym)) months.unshift(ym);
    return months.map((m) => `<option value="${esc(m)}" ${m === ym ? 'selected' : ''}>${esc(m)}</option>`).join('');
  }

  function renderEmployeeOptions(selectedId = '') {
    const emps = (window.state?.store?.employees || []).filter((e) => (e.status || 'active') === 'active');
    return emps.map((e) => `<option value="${esc(e.id)}" ${e.id === selectedId ? 'selected' : ''}>${esc(e.name)} (${esc(e.code || e.id)})</option>`).join('');
  }

  function renderDevicesTab() {
    const devs = bhState.devices || [];
    const pending = bhState.pendingDevices || [];
    const unmapped = bhState.unmappedPins || [];
    const net = bhState.network || {};
    const lanIp = net.primary_ip || '127.0.0.1';
    const recent = bhState.recentPunches || [];

    const formatProtocolBadge = (d) => {
      const p = String(d.protocol || '').toLowerCase();
      const m = `${d.model || ''} ${d.firmware || ''}`.toLowerCase();
      if (p === 'sbxpc_sfb4k' || (Number(d.port) === 5005 && /(s-?fb4k|s-?fb3k|m61|sbxpc|smack|realand)/.test(m))) {
        return '<span class="badge badge-info">SBXPC · Live 5005 + USB/Win Bridge</span>';
      }
      if (p === 'fk_tcp_pull') return '<span class="badge badge-info">FKAttend TCP 5005</span>';
      if (p === 'ebkn_ws') return '<span class="badge badge-info">EBKN WebSocket 8089</span>';
      if (p === 'ebkn_logclient') return '<span class="badge badge-info">EBKN LogClient 5005</span>';
      if (p === 'zkteco_adms') return '<span class="badge badge-info">ZKTeco ADMS</span>';
      return '<span class="badge badge-info">FkWeb HTTP 8080</span>';
    };

    const devRows = devs.length
      ? devs.map((d) => {
          const online = d.last_ping_ok === true;
          const badge = !d.active
            ? '<span class="badge badge-warn">PAUSED</span>'
            : (online ? `<span class="badge badge-pass">ONLINE${d.last_ping_ms ? ` · ${d.last_ping_ms}ms` : ''}</span>` : '<span class="badge badge-risk">OFFLINE / IDLE</span>');
          return `
            <tr>
              <td>
                <strong>${esc(d.name)}</strong>
                <div class="muted small">${esc(d.model || 'Biometric Terminal')} · ${esc(d.branch || 'HQ')} ${formatProtocolBadge(d)}</div>
              </td>
              <td><code>${esc(d.serial_number || d.id)}</code></td>
              <td><code>${esc(d.ip || 'Push Only')}${d.port ? `:${esc(d.port)}` : ''}</code></td>
              <td>${badge}</td>
              <td>${esc(d.total_punches || 0)}</td>
              <td class="small muted">${esc(d.last_seen_at ? d.last_seen_at.replace('T', ' ').slice(0, 19) : 'Never')}</td>
              <td>
                <div class="bio-hub-actions">
                  <button type="button" class="btn btn-sm btn-primary bh-btn-pull" data-id="${esc(d.id)}">⬇ Download Punches</button>
                  <button type="button" class="btn btn-sm bh-btn-ping" data-id="${esc(d.id)}">Ping</button>
                  <button type="button" class="btn btn-sm bh-btn-edit-dev" data-id="${esc(d.id)}">Edit</button>
                  <button type="button" class="btn btn-sm bh-btn-toggle-dev" data-id="${esc(d.id)}" data-active="${d.active ? '1' : '0'}">${d.active ? 'Pause' : 'Resume'}</button>
                  <button type="button" class="btn btn-sm bh-btn-rotate-dev" data-id="${esc(d.id)}">Rotate Key</button>
                  <button type="button" class="btn btn-sm btn-danger bh-btn-del-dev" data-id="${esc(d.id)}">Revoke</button>
                </div>
              </td>
            </tr>`;
        }).join('')
      : '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">No biometric devices registered yet. Click <strong>+ Register Device</strong> or <strong>Scan LAN</strong> to connect your terminal.</td></tr>';

    const pendingBlock = pending.length ? `
      <div class="card bio-hub-card" style="border-left:4px solid var(--warn-ink);">
        <div class="card-head">
          <h3>Quarantined LAN Devices Waiting Approval (${pending.length})</h3>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Serial Number</th><th>IP Address</th><th>Protocol</th><th>Last Seen</th><th>Action</th></tr></thead>
            <tbody>
              ${pending.map((p) => `
                <tr>
                  <td><code>${esc(p.serial_number)}</code></td>
                  <td><code>${esc(p.ip || 'Unknown')}</code></td>
                  <td>${esc(p.protocol || 'ebkn_fkweb')}</td>
                  <td class="small muted">${esc((p.last_seen_at || '').replace('T', ' ').slice(0, 19))}</td>
                  <td>
                    <button type="button" class="btn btn-sm btn-primary bh-btn-approve-pending" data-sn="${esc(p.serial_number)}">Approve</button>
                    <button type="button" class="btn btn-sm btn-danger bh-btn-dismiss-pending" data-sn="${esc(p.serial_number)}">Dismiss</button>
                  </td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : '';

    const lanResultsBlock = bhState.lanScanResults.length ? `
      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>LAN Scan Discoveries (${bhState.lanScanResults.length})</h3>
          <button type="button" class="btn btn-sm" id="bh-clear-lan-res">Clear</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>IP Address</th><th>Open Ports</th><th>Latency</th><th>Action</th></tr></thead>
            <tbody>
              ${bhState.lanScanResults.map((h) => `
                <tr>
                  <td><code>${esc(h.ip)}</code></td>
                  <td>${esc((h.open_ports || [h.port]).filter(Boolean).join(', '))}</td>
                  <td>${esc(h.latency_ms || 0)} ms</td>
                  <td><button type="button" class="btn btn-sm btn-primary bh-btn-add-from-lan" data-ip="${esc(h.ip)}" data-port="${esc((h.open_ports && h.open_ports[0]) || h.port || 5005)}">Register</button></td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>` : '';

    const ym = getActiveMonth();
    const today = new Date().toISOString().slice(0, 10);
    const pMode = bhState.pullMode || 'all';
    const pFrom = bhState.pullFrom || `${ym}-01`;
    const pTo = bhState.pullTo || today;
    const pMonth = bhState.pullMonth || ym;
    const pDate = bhState.pullDate || today;
    const activeDevs = devs.filter((d) => d.active !== false);
    const allEmps = (window.state?.store?.employees || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const branchSet = new Set();
    (window.state?.store?.policies?.branches || []).forEach((b) => {
      const n = typeof b === 'string' ? b : (b?.name || b?.branch || '');
      if (String(n).trim()) branchSet.add(String(n).trim());
    });
    allEmps.forEach((e) => { if (String(e.branch || '').trim()) branchSet.add(String(e.branch).trim()); });
    devs.forEach((d) => { if (String(d.branch || '').trim()) branchSet.add(String(d.branch).trim()); });
    const branchList = [...branchSet].sort((a, b) => a.localeCompare(b));
    const lastImp = bhState.lastImportResult;
    const importBannerHtml = lastImp ? `
      <div style="margin-top:12px;padding:12px 14px;border-radius:10px;border:1px solid ${lastImp.ok ? 'var(--ok, #16a34a)' : 'var(--danger, #dc2626)'};background:${lastImp.ok ? 'rgba(22,163,74,0.08)' : 'rgba(220,38,38,0.08)'};display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div style="line-height:1.5;">
          <div style="font-weight:600;">${lastImp.ok ? '✓ File Imported Successfully' : '⚠ File Import Failed'} — ${esc(lastImp.filename || '')}</div>
          <div class="small muted">${esc(lastImp.message || lastImp.error || '')}</div>
          ${lastImp.ok ? `<div class="small" style="margin-top:4px;display:flex;gap:10px;flex-wrap:wrap;">
            <span><strong>Branch:</strong> ${esc(lastImp.detected_branch || lastImp.branch || 'ALL')}</span>
            ${lastImp.detected_month ? `<span><strong>Month:</strong> ${esc(lastImp.detected_month)}</span>` : ''}
            <span><strong>Staff:</strong> ${Number(lastImp.employees_count || 0)}</span>
            <span><strong>New Punches:</strong> ${Number(lastImp.imported || 0)}</span>
            <span><strong>Matched:</strong> ${Number(lastImp.matched_punches || 0)}</span>
            ${Number(lastImp.duplicates_skipped || 0) > 0 ? `<span><strong>Already Synced:</strong> ${Number(lastImp.duplicates_skipped)}</span>` : ''}
            ${Number(lastImp.unmapped_punches || 0) > 0 ? `<span style="color:var(--warn, #d97706);"><strong>Unmapped:</strong> ${Number(lastImp.unmapped_punches)}</span>` : ''}
          </div>` : ''}
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${lastImp.ok ? '<button type="button" class="btn btn-primary btn-sm" id="bh-import-view-report">View In/Out Report →</button>' : ''}
          <button type="button" class="btn btn-sm" id="bh-import-dismiss">Dismiss</button>
        </div>
      </div>` : '';

    return `
      <div class="bio-hub-toolbar card">
        <div class="bio-hub-toolbar-left">
          <button type="button" class="btn btn-primary" id="bh-btn-add-device">+ Register Device</button>
          <button type="button" class="btn" id="bh-btn-scan-lan">Scan LAN</button>
          <button type="button" class="btn" id="bh-btn-pin-mapper">Employee PIN Mapper${unmapped.length ? ` (${unmapped.length} Unmapped)` : ''}</button>
          <button type="button" class="btn ${bhState.showSetupDrawer ? 'btn-primary' : ''}" id="bh-toggle-setup">⚙ Device Settings &amp; Traffic${(bhState.trafficLog || []).length ? ` (${bhState.trafficLog.length})` : ''}</button>
        </div>
        <div class="bio-hub-toolbar-right">
          <label class="bio-toggle-pill">
            <input type="checkbox" id="bh-chk-autorefresh" ${bhState.autoRefresh ? 'checked' : ''} />
            <span>Live Auto-Refresh (5s)</span>
          </label>
          <button type="button" class="btn btn-sm" id="bh-btn-refresh-now">↻ Refresh</button>
        </div>
      </div>

      <div class="card bio-pull-studio">
        <div class="bio-pull-studio-head">
          <div>
            <h3 style="margin:0 0 2px;">1. Upload Device / ONtime Excel or USB File</h3>
            <div class="muted small">Directly reads ONtime <code>.xls</code> / <code>.xlsx</code> / <code>.csv</code> Monthly Attendance Reports and Secureye USB U-Disk <code>GLOG_*.txt</code> / <code>.dat</code> logs. Auto-detects Month &amp; Branch.</div>
          </div>
          <span class="badge badge-pass">Works on Mac · Windows · Linux</span>
        </div>
        <div style="display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-top:10px;">
          <label style="min-width:220px;">Branch Override (Optional)
            <select id="bh-import-branch">
              <option value="AUTO" ${bhState.importBranch === 'AUTO' ? 'selected' : ''}>Auto-Detect from File</option>
              ${branchList.map((b) => `<option value="${esc(b)}" ${bhState.importBranch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
          </label>
          <label class="btn btn-primary" style="cursor:pointer;margin:0;">⬆ Choose Excel (.xls/.xlsx) or USB File<input type="file" id="bh-import-file-input" accept=".xls,.xlsx,.csv,.tsv,.txt,.dat,.log" style="display:none" /></label>
        </div>
        ${importBannerHtml}
      </div>

      <div class="card bio-pull-studio">
        <div class="bio-pull-studio-head">
          <div>
            <h3 style="margin:0 0 2px;">2. Live LAN Device Pull &amp; Windows Bridge</h3>
            <div class="muted small">Pull directly over LAN (or use the Windows 11 SBXPCDLL Bridge for Secureye S-FB4K / M61 historical punches). 1st Punch = Check-In, Last Punch = Check-Out.</div>
          </div>
          <span class="badge ${net.bio_lan_enabled ? 'badge-pass' : 'badge-warn'}">${net.bio_lan_enabled ? `LAN RECEIVER ON · ${esc(lanIp)}:${esc(net.ebkn_tcp_port || 5005)}` : 'RECEIVER OFF'}</span>
        </div>
        <div class="bio-pull-studio-grid">
          <label>Target Device
            <select id="bh-ps-dev">
              <option value="ALL" ${bhState.pullDeviceId === 'ALL' ? 'selected' : ''}>All Active Devices (${activeDevs.length})</option>
              ${devs.map((d) => `<option value="${esc(d.id)}" ${bhState.pullDeviceId === d.id ? 'selected' : ''}>${esc(d.name)} · ${esc(d.branch || 'HQ')} (${esc(d.ip || d.serial_number || '')})</option>`).join('')}
            </select>
          </label>
          <label>Pull Option
            <select id="bh-ps-mode">
              <option value="all" ${pMode === 'all' ? 'selected' : ''}>Pull Total Saved Data (All History)</option>
              <option value="datewise" ${pMode === 'datewise' ? 'selected' : ''}>Specific Date Range Pull</option>
              <option value="monthwise" ${pMode === 'monthwise' ? 'selected' : ''}>Monthly Data Pull</option>
              <option value="daywise" ${pMode === 'daywise' ? 'selected' : ''}>Daywise Data Pull</option>
              <option value="individual" ${pMode === 'individual' ? 'selected' : ''}>Individual Employee Data Pull</option>
            </select>
          </label>
          ${pMode === 'datewise' ? `
            <label>From Date<input type="date" id="bh-ps-from" value="${esc(pFrom)}" /></label>
            <label>To Date<input type="date" id="bh-ps-to" value="${esc(pTo)}" /></label>
          ` : ''}
          ${pMode === 'monthwise' ? `
            <label>Month<input type="month" id="bh-ps-month" value="${esc(pMonth)}" /></label>
          ` : ''}
          ${pMode === 'daywise' ? `
            <label>Date<input type="date" id="bh-ps-date" value="${esc(pDate)}" /></label>
          ` : ''}
          ${pMode === 'individual' ? `
            <label>Employee
              <select id="bh-ps-emp">
                <option value="">— Choose Employee —</option>
                ${allEmps.map((e) => `<option value="${esc(e.id)}" ${bhState.pullEmployeeId === e.id ? 'selected' : ''}>${esc(e.name)} (${esc(e.code)}${e.biometric_pin ? ` · PIN ${esc(e.biometric_pin)}` : ''} · ${esc(e.branch || '')})</option>`).join('')}
              </select>
            </label>
            <label>Or PIN / Code<input type="text" id="bh-ps-pin" placeholder="e.g. 15" value="${esc(bhState.pullPin)}" /></label>
            <label>From (Optional)<input type="date" id="bh-ps-from" value="${esc(bhState.pullFrom)}" /></label>
            <label>To (Optional)<input type="date" id="bh-ps-to" value="${esc(bhState.pullTo)}" /></label>
          ` : ''}
          <div style="display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="bh-ps-run">⬇ Pull Saved Data Now</button>
            <button type="button" class="btn" id="bh-ps-win-bridge" title="Download pre-configured Windows 11 SBXPCDLL LAN Pull Bridge">🪟 Windows SBXPC LAN Bridge</button>
          </div>
        </div>
      </div>

      ${bhState.showSetupDrawer ? `
        <div class="card bio-setup-drawer">
          <div class="card-head">
            <h3>Device Settings, Keypad Guide &amp; Live Receiver Traffic</h3>
            <div class="bio-hub-actions">
              <button type="button" class="btn btn-sm" id="bh-dl-sample-xlsx">⬇ Sample Biometric Excel</button>
              <button type="button" class="btn btn-sm" id="bh-close-setup">Hide Settings</button>
            </div>
          </div>
          <div class="bio-hub-receiver-banner" style="margin-bottom:12px;">
            <div>
              <strong>LAN Receiver Endpoints (${esc(lanIp)}):</strong>
              TCP LogClient <code>${esc(lanIp)}:${esc(net.ebkn_tcp_port || 5005)}</code> ·
              FkWeb HTTP <code>${esc(lanIp)}:${esc(net.ebkn_http_port || 8080)}</code> ·
              WebSocket <code>ws://${esc(lanIp)}:${esc(net.ebkn_ws_port || 8089)}</code>
            </div>
            <span class="badge badge-pass">Branch-Isolated PIN Matching</span>
          </div>
          <div class="small" style="line-height:1.65;margin-bottom:14px;">
            <strong>Secureye S-FB4K / S-FB3K Keypad (Menu → Communication):</strong><br/>
            • <strong>TCP LogClient (Recommended):</strong> Event Transfer Mode = <strong>TCP/IP</strong> · Host PC Addr = <code>${esc(lanIp)}</code> · Host PC Port = <code>${esc(net.ebkn_tcp_port || 5005)}</code><br/>
            • <strong>FkWeb HTTP Push:</strong> Server IP <code>${esc(lanIp)}</code> · Server Port <code>${esc(net.ebkn_http_port || 8080)}</code> · Enable Push = <strong>ON</strong><br/>
            • <strong>Employee PINs:</strong> Use <strong>Employee PIN Mapper</strong> above (PIN <code>1</code> auto-matches <code>00000001</code> within the device's branch).
          </div>
          <h4 style="margin:0 0 8px;font-size:13px;">Live Receiver Traffic Inspector (${(bhState.trafficLog || []).length} Recent Packets)</h4>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Time</th><th>Source IP</th><th>Port</th><th>Protocol</th><th>Command</th><th>Serial</th><th>Bytes</th><th>Punches</th><th>Status</th></tr>
              </thead>
              <tbody>
                ${(bhState.trafficLog && bhState.trafficLog.length) ? bhState.trafficLog.slice(0, 12).map((t) => `
                  <tr>
                    <td class="small"><code>${esc((t.time || '').replace('T', ' ').slice(11, 19))}</code></td>
                    <td><code>${esc(t.ip || '—')}</code></td>
                    <td><code>${esc(t.port || '')}</code></td>
                    <td class="small">${esc(t.protocol || '')}</td>
                    <td><code>${esc(t.request_code || t.path || '/')}</code></td>
                    <td><code>${esc(t.device_sn || '—')}</code></td>
                    <td class="small">${esc(t.bytes || 0)}</td>
                    <td><strong>${esc(t.punches || 0)}</strong></td>
                    <td><span class="badge ${t.status === 'ok' || t.status === 'cmd_sent' || t.status === 'connected' ? 'badge-pass' : 'badge-warn'}">${esc((t.status || 'ok').toUpperCase())}</span></td>
                  </tr>`).join('') : '<tr><td colspan="9" class="muted" style="text-align:center;padding:14px;">Waiting for incoming packets on ports 5005 / 8080 / 8089.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${pendingBlock}
      ${lanResultsBlock}

      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>Registered Biometric Terminals (${devs.length})</h3>
          <button type="button" class="btn btn-sm" id="bh-btn-pull-all">⬇ Quick Pull All</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Device &amp; Branch</th>
                <th>Serial Number</th>
                <th>IP : Port</th>
                <th>Status</th>
                <th>Total Punches</th>
                <th>Last Seen</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>${devRows}</tbody>
          </table>
        </div>
      </div>

      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>Live Punch Stream (Latest ${recent.length})</h3>
          <button type="button" class="btn btn-sm" id="bh-jump-punches">Manage All Punches →</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Date &amp; Time</th><th>Employee</th><th>PIN</th><th>Mode</th><th>Punctuality</th><th>Device</th><th>Remark</th></tr>
            </thead>
            <tbody>
              ${recent.length ? recent.slice(0, 20).map((p) => `
                <tr>
                  <td><code>${esc(p.date || '')} ${esc(p.time || '')}</code></td>
                  <td><strong>${esc(p.employee_name || 'Unmapped PIN')}</strong> <span class="muted small">${esc(p.employee_code || '')}</span></td>
                  <td><code>${esc(p.pin)}</code></td>
                  <td><span class="badge ${Number(p.in_out_mode) === 1 ? 'badge-warn' : 'badge-pass'}">${Number(p.in_out_mode) === 1 ? 'OUT' : 'IN'}</span></td>
                  <td><span class="badge ${p.status === 'late' ? 'badge-risk' : 'badge-pass'}">${esc((p.status || 'on_time').toUpperCase())}</span></td>
                  <td class="small">${esc(p.device_name || p.device_id || 'Terminal')}${p.branch ? ` <span class="badge badge-info">${esc(p.branch)}</span>` : ''}</td>
                  <td class="small muted">${esc(p.remark || (p.manual ? 'Manual Entry' : '—'))}</td>
                </tr>`).join('') : '<tr><td colspan="7" class="muted" style="text-align:center;padding:18px;">No live punches recorded yet. Punch on your device, click <strong>Download Punches</strong>, or add a manual punch.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderPunchesTab() {
    const ym = getActiveMonth();
    const punches = bhState.punches || [];
    const devs = bhState.devices || [];
    const branches = window.getActiveBranches ? window.getActiveBranches() : [];
    const sum = bhState.summaryData || { summary: {}, rows: [], monthly_rollup: [] };
    const sumRows = sum.rows || [];
    const sMeta = sum.summary || {};
    const isInOut = bhState.punchView !== 'raw';

    const inOutRowsHtml = sumRows.length
      ? sumRows.map((r) => `
          <tr>
            <td>
              <code>${esc(r.date)}</code>
              <div class="muted small">${esc(r.day_name || '')}</div>
            </td>
            <td>
              <strong>${esc(r.employee_name)}</strong>
              <div class="muted small">${esc(r.employee_code)} · PIN <code>${esc(r.pin)}</code></div>
            </td>
            <td class="small">
              <span class="badge badge-info">${esc(r.branch)}</span>
              <div class="muted small">${esc(r.department)}</div>
            </td>
            <td><span class="badge badge-pass" style="font-family:monospace;font-size:12px">IN ${esc(r.first_in || '—')}</span></td>
            <td>${r.last_out
              ? `<span class="badge badge-warn" style="font-family:monospace;font-size:12px">OUT ${esc(r.last_out)}</span>`
              : '<span class="badge badge-risk">Single Punch (No Out)</span>'}</td>
            <td class="mono"><strong>${esc(r.duration_hhmm || '—')}</strong></td>
            <td class="small">
              <strong>${r.punch_count}</strong>
              <div class="muted small">${(r.all_punches || []).map((p) => esc(p.time)).join(', ')}</div>
            </td>
            <td><span class="badge ${r.single_punch ? 'badge-warn' : (r.punctuality === 'late' ? 'badge-risk' : 'badge-pass')}">${r.single_punch ? 'SINGLE' : (r.punctuality === 'late' ? `LATE +${r.late_minutes}m` : 'ON TIME')}</span></td>
            <td class="small">
              <div>${esc((r.device_names || []).join(', ') || 'Terminal')}</div>
              ${r.remark ? `<div class="muted small">${esc(r.remark)}</div>` : ''}
            </td>
            <td>
              <button type="button" class="btn btn-sm bh-btn-inspect-ind" data-emp-id="${esc(r.employee_id || '')}" data-pin="${esc(r.pin || '')}">Inspect</button>
            </td>
          </tr>`).join('')
      : '<tr><td colspan="10" class="muted" style="text-align:center;padding:24px;">No biometric records match this Datewise / Monthwise / Daywise filter. Click <strong>Pull Saved Data from Device</strong> or switch scope to <strong>All History</strong>.</td></tr>';

    const rawRowsHtml = punches.length
      ? punches.map((p) => `
          <tr>
            <td><code>${esc(p.date || '')}</code></td>
            <td><code>${esc(p.time || '')}</code></td>
            <td>
              <strong>${esc(p.employee_name || 'Unmapped PIN')}</strong>
              <div class="muted small">${esc(p.employee_code || '')} ${p.manual ? '· Manual' : ''}</div>
            </td>
            <td><code>${esc(p.pin || '')}</code></td>
            <td><span class="badge ${Number(p.in_out_mode) === 1 ? 'badge-warn' : 'badge-pass'}">${Number(p.in_out_mode) === 1 ? 'CHECK-OUT' : 'CHECK-IN'}</span></td>
            <td><span class="badge ${p.status === 'late' ? 'badge-risk' : 'badge-pass'}">${esc((p.status || 'on_time').toUpperCase())}</span></td>
            <td class="small">${esc(p.device_name || p.device_id || 'Terminal')}${p.branch ? ` <span class="badge badge-info">${esc(p.branch)}</span>` : ''}</td>
            <td class="small">${esc(p.remark || '—')}</td>
            <td>
              <div class="bio-hub-actions">
                <button type="button" class="btn btn-sm bh-btn-edit-punch" data-id="${esc(p.id)}">Edit</button>
                <button type="button" class="btn btn-sm btn-danger bh-btn-del-punch" data-id="${esc(p.id)}">Delete</button>
              </div>
            </td>
          </tr>`).join('')
      : '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px;">No raw punches match the current filters. Click <strong>+ Add Manual Punch</strong> or download punches from a device.</td></tr>';

    return `
      <div class="card bio-hub-toolbar">
        <div class="bio-hub-toolbar-left">
          <button type="button" class="btn ${isInOut ? 'btn-primary' : ''}" id="bh-view-inout">1st-In / Last-Out Report</button>
          <button type="button" class="btn ${!isInOut ? 'btn-primary' : ''}" id="bh-view-raw">Raw Punch Log (Edit/Delete)</button>
          <button type="button" class="btn btn-primary" id="bh-btn-pull-saved">⬇ Pull Total Saved Data</button>
          <button type="button" class="btn" id="bh-btn-add-punch">+ Add Manual Punch</button>
          ${isInOut ? `
            <button type="button" class="btn" id="bh-exp-sum-xlsx">⬇ Export In/Out Excel</button>
            <button type="button" class="btn" id="bh-exp-sum-csv">⬇ Export In/Out CSV</button>
          ` : `
            <button type="button" class="btn" id="bh-exp-xlsx">⬇ Export Raw Excel</button>
            <button type="button" class="btn" id="bh-exp-csv">⬇ Export Raw CSV</button>
            <button type="button" class="btn" id="bh-exp-json">⬇ Export JSON</button>
          `}
        </div>
        <div class="bio-hub-toolbar-right small muted">
          ${isInOut
            ? `<strong>${sumRows.length}</strong> daily record(s) · <strong>${sMeta.total_punches || 0}</strong> punches · 1st Punch = Check-In, Last Punch = Check-Out`
            : `Showing <strong>${punches.length}</strong> of <strong>${bhState.punchTotal}</strong> raw punches (${esc(ym)})`}
        </div>
      </div>

      ${isInOut ? `
        <div class="bio-hub-kpi-grid" style="margin-bottom:12px">
          <div class="kpi-card"><div class="kpi-label">Staff-Days Recorded</div><div class="kpi-val">${sMeta.total_records || 0}</div><div class="kpi-sub">${sMeta.unique_employees || 0} staff · ${sMeta.total_days || 0} day(s)</div></div>
          <div class="kpi-card"><div class="kpi-label">Total Punches</div><div class="kpi-val">${sMeta.total_punches || 0}</div><div class="kpi-sub">${sMeta.date_min ? `${esc(sMeta.date_min)} → ${esc(sMeta.date_max)}` : 'No range'}</div></div>
          <div class="kpi-card"><div class="kpi-label">On-Time / Late</div><div class="kpi-val">${sMeta.on_time_count || 0} / <span style="color:var(--risk-ink)">${sMeta.late_count || 0}</span></div><div class="kpi-sub">Based on 1st punch check-in</div></div>
          <div class="kpi-card"><div class="kpi-label">Avg Work Hours</div><div class="kpi-val">${esc(sMeta.avg_work_hhmm || '00:00')}</div><div class="kpi-sub">${sMeta.single_punch_count || 0} single-punch alerts</div></div>
        </div>

        <div class="card bio-hub-filters">
          <label>View Mode
            <select id="bh-sum-mode">
              <option value="daywise" ${bhState.summaryMode === 'daywise' ? 'selected' : ''}>Daywise (Single Day)</option>
              <option value="datewise" ${bhState.summaryMode === 'datewise' ? 'selected' : ''}>Datewise (Date Range)</option>
              <option value="monthwise" ${bhState.summaryMode === 'monthwise' ? 'selected' : ''}>Monthwise (${esc(ym)})</option>
              <option value="all" ${bhState.summaryMode === 'all' ? 'selected' : ''}>All Saved History</option>
            </select>
          </label>
          ${bhState.summaryMode === 'daywise' ? `
            <label>Date<input type="date" id="bh-sum-date" value="${esc(bhState.summaryDate)}" /></label>
          ` : ''}
          ${bhState.summaryMode === 'datewise' ? `
            <label>From Date<input type="date" id="bh-sum-from" value="${esc(bhState.summaryFrom)}" /></label>
            <label>To Date<input type="date" id="bh-sum-to" value="${esc(bhState.summaryTo)}" /></label>
          ` : ''}
          <label>Branch
            <select id="bh-sum-branch">
              <option value="ALL">All Branches</option>
              ${branches.map((b) => `<option value="${esc(b)}" ${bhState.summaryBranch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
          </label>
          <label>Device
            <select id="bh-flt-dev">
              <option value="">All Devices</option>
              <option value="MANUAL-ENTRY" ${bhState.deviceFilter === 'MANUAL-ENTRY' ? 'selected' : ''}>Manual Entry</option>
              ${devs.map((d) => `<option value="${esc(d.id)}" ${bhState.deviceFilter === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
            </select>
          </label>
          <label>Search
            <input type="text" id="bh-flt-search" placeholder="Name, Code, PIN..." value="${esc(bhState.searchFilter)}" />
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="bh-sum-apply">Apply</button>
          <button type="button" class="btn btn-sm" id="bh-flt-reset">Reset</button>
        </div>

        ${(sum.monthly_rollup || []).length > 1 ? `
          <div class="card" style="padding:10px 14px;margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <strong class="small">Saved Months:</strong>
            ${(sum.monthly_rollup || []).map((m) => `<button type="button" class="btn btn-sm bh-pick-month" data-ym="${esc(m.month)}">${esc(m.month)} (${m.records_count}d · ${m.total_punches} punches)</button>`).join('')}
          </div>
        ` : ''}

        <div class="card bio-hub-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Date / Day</th>
                  <th>Employee</th>
                  <th>Branch / Dept</th>
                  <th>1st Punch (Check-In)</th>
                  <th>Last Punch (Check-Out)</th>
                  <th>Work Hours</th>
                  <th>Punches</th>
                  <th>Status</th>
                  <th>Device / Remark</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>${inOutRowsHtml}</tbody>
            </table>
          </div>
        </div>
      ` : `
        <div class="card bio-hub-filters">
          <label>Date
            <input type="date" id="bh-flt-date" value="${esc(bhState.dateFilter)}" />
          </label>
          <label>Employee
            <select id="bh-flt-emp">
              <option value="">All Employees</option>
              ${renderEmployeeOptions(bhState.employeeFilter)}
            </select>
          </label>
          <label>Device
            <select id="bh-flt-dev">
              <option value="">All Devices</option>
              <option value="MANUAL-ENTRY" ${bhState.deviceFilter === 'MANUAL-ENTRY' ? 'selected' : ''}>Manual Entry</option>
              ${devs.map((d) => `<option value="${esc(d.id)}" ${bhState.deviceFilter === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}
            </select>
          </label>
          <label>Search
            <input type="text" id="bh-flt-search" placeholder="Name, PIN, remark..." value="${esc(bhState.searchFilter)}" />
          </label>
          <button type="button" class="btn btn-sm" id="bh-flt-apply">Apply</button>
          <button type="button" class="btn btn-sm" id="bh-flt-reset">Reset</button>
        </div>

        <div class="card bio-hub-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Employee</th>
                  <th>PIN</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th>Device</th>
                  <th>Remark</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>${rawRowsHtml}</tbody>
            </table>
          </div>
        </div>
      `}`;
  }

  function renderIndividualTab() {
    const ym = bhState.indMonth || getActiveMonth();
    const branches = window.getActiveBranches ? window.getActiveBranches() : [];
    const allEmps = (window.state?.store?.employees || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    const filteredEmps = bhState.indBranch && bhState.indBranch !== 'ALL'
      ? allEmps.filter((e) => String(e.branch || '').toLowerCase() === bhState.indBranch.toLowerCase())
      : allEmps;
    const data = bhState.indData;
    const emp = data?.employee || null;
    const k = data?.kpis || {};
    const days = data?.days || [];

    return `
      <div class="card bio-hub-filters">
        <label>Branch
          <select id="bh-ind-branch">
            <option value="ALL">All Branches</option>
            ${branches.map((b) => `<option value="${esc(b)}" ${bhState.indBranch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </label>
        <label>Select Employee
          <select id="bh-ind-emp">
            <option value="">— Choose Employee —</option>
            ${filteredEmps.map((e) => `<option value="${esc(e.id)}" ${bhState.indEmployeeId === e.id ? 'selected' : ''}>${esc(e.name)} (${esc(e.code)}${e.biometric_pin ? ` · PIN ${esc(e.biometric_pin)}` : ''} · ${esc(e.branch || '')})</option>`).join('')}
          </select>
        </label>
        <label>Or Search by PIN / Code
          <input type="text" id="bh-ind-pin" placeholder="e.g. 15 or TML-045" value="${esc(bhState.indPinQuery)}" />
        </label>
        <label>Period
          <select id="bh-ind-mode">
            <option value="daywise" ${bhState.indMode === 'daywise' ? 'selected' : ''}>Daywise (Single Day)</option>
            <option value="datewise" ${bhState.indMode === 'datewise' ? 'selected' : ''}>Datewise (Date Range)</option>
            <option value="monthwise" ${bhState.indMode === 'monthwise' ? 'selected' : ''}>Monthwise</option>
            <option value="all" ${bhState.indMode === 'all' ? 'selected' : ''}>All Saved History</option>
          </select>
        </label>
        ${bhState.indMode === 'daywise' ? `<label>Date<input type="date" id="bh-ind-date" value="${esc(bhState.indDate)}" /></label>` : ''}
        ${bhState.indMode === 'datewise' ? `
          <label>From<input type="date" id="bh-ind-from" value="${esc(bhState.indFrom)}" /></label>
          <label>To<input type="date" id="bh-ind-to" value="${esc(bhState.indTo)}" /></label>
        ` : ''}
        ${bhState.indMode === 'monthwise' ? `<label>Month<select id="bh-ind-month">${renderMonthOptions()}</select></label>` : ''}
        <button type="button" class="btn btn-primary btn-sm" id="bh-ind-find">Find Punch Details</button>
      </div>

      ${!bhState.indEmployeeId && !bhState.indPinQuery ? `
        <div class="card" style="padding:28px;text-align:center">
          <h3 style="margin:0 0 6px">Individual Employee Punch Finder</h3>
          <p class="muted small" style="margin:0">Select an employee (or enter a Biometric PIN / Emp Code) and choose <strong>Daywise</strong>, <strong>Datewise</strong>, <strong>Monthwise</strong>, or <strong>All History</strong> to inspect their exact 1st Check-In, Last Check-Out, working hours, and full punch timeline.</p>
        </div>
      ` : `
        <div class="card bio-hub-toolbar">
          <div>
            <h3 style="margin:0 0 4px">${esc(emp ? `${emp.name} (${emp.code})` : `PIN / Code: ${bhState.indPinQuery}`)}</h3>
            <div class="muted small">
              ${emp ? `<span class="badge badge-info">${esc(emp.branch)}</span> · ${esc(emp.department)} · Biometric PIN: <code>${esc(emp.biometric_pin || 'Unmapped')}</code> · Shift: <code>${esc(emp.shift_start)}</code> (Grace: <code>${esc(emp.grace_cutoff)}</code>)` : 'Showing unmapped PIN punches'}
            </div>
          </div>
          <div class="bio-hub-toolbar-left">
            ${emp ? `<button type="button" class="btn btn-sm" id="bh-ind-add-punch">+ Add Manual Punch</button>` : ''}
            <button type="button" class="btn btn-sm" id="bh-ind-exp-xlsx">⬇ Export Excel</button>
            <button type="button" class="btn btn-sm" id="bh-ind-exp-csv">⬇ Export CSV</button>
          </div>
        </div>

        <div class="bio-hub-kpi-grid" style="margin-bottom:12px">
          <div class="kpi-card"><div class="kpi-label">Days Present</div><div class="kpi-val">${k.days_present || 0}</div><div class="kpi-sub">${k.total_punches || 0} total punches</div></div>
          <div class="kpi-card"><div class="kpi-label">On-Time / Late</div><div class="kpi-val">${k.on_time_days || 0} / <span style="color:var(--risk-ink)">${k.late_days || 0}</span></div><div class="kpi-sub">Earliest In: ${esc(k.earliest_in || '—')}</div></div>
          <div class="kpi-card"><div class="kpi-label">Total Work Hours</div><div class="kpi-val">${esc(k.total_work_hhmm || '00:00')}</div><div class="kpi-sub">Avg: ${esc(k.avg_work_hhmm || '00:00')} / day</div></div>
          <div class="kpi-card"><div class="kpi-label">Single-Punch Alerts</div><div class="kpi-val">${k.single_punch_days || 0}</div><div class="kpi-sub">Latest Out: ${esc(k.latest_out || '—')}</div></div>
        </div>

        <div class="card bio-hub-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Date / Day</th>
                  <th>1st Punch (Check-In)</th>
                  <th>Last Punch (Check-Out)</th>
                  <th>Work Hours</th>
                  <th>Count</th>
                  <th>All Punches (Timeline)</th>
                  <th>Punctuality</th>
                  <th>Remark</th>
                </tr>
              </thead>
              <tbody>
                ${days.length ? days.map((d) => `
                  <tr>
                    <td><code>${esc(d.date)}</code> <span class="muted small">${esc(d.day_name || '')}</span></td>
                    <td><span class="badge badge-pass" style="font-family:monospace;font-size:12px">IN ${esc(d.first_in || '—')}</span></td>
                    <td>${d.last_out
                      ? `<span class="badge badge-warn" style="font-family:monospace;font-size:12px">OUT ${esc(d.last_out)}</span>`
                      : '<span class="badge badge-risk">Missing Check-Out</span>'}</td>
                    <td class="mono"><strong>${esc(d.duration_hhmm || '—')}</strong></td>
                    <td class="mono">${d.punch_count}</td>
                    <td class="small">
                      ${(d.all_punches || []).map((p, idx) => `<span class="badge ${idx === 0 ? 'badge-pass' : (idx === d.all_punches.length - 1 && d.all_punches.length > 1 ? 'badge-warn' : 'badge-info')}" style="margin:1px 3px 1px 0;font-family:monospace">${esc(p.time)}${p.manual ? ' (M)' : ''}</span>`).join('')}
                    </td>
                    <td><span class="badge ${d.single_punch ? 'badge-warn' : (d.punctuality === 'late' ? 'badge-risk' : 'badge-pass')}">${d.single_punch ? 'SINGLE PUNCH' : (d.punctuality === 'late' ? `LATE +${d.late_minutes}m` : 'ON TIME')}</span></td>
                    <td class="small muted">${esc(d.remark || '—')}</td>
                  </tr>`).join('') : '<tr><td colspan="8" class="muted" style="text-align:center;padding:22px;">No biometric punches found for this employee in the selected period.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `}`;
  }

  function renderMatrixTab() {
    const grid = bhState.dailyGrid;
    const ym = getActiveMonth();
    if (!grid || !Array.isArray(grid.rows)) {
      return '<div class="card bio-hub-card"><p class="muted">Loading Daily Matrix &amp; Cell Remarks...</p></div>';
    }
    const days = Number(grid.total_days || grid.days_in_month || 30);
    const dayHeaders = Array.from({ length: days }, (_, i) => `<th class="bio-day-th">${i + 1}</th>`).join('');

    const bodyRows = grid.rows.length
      ? grid.rows.map((r) => {
          const cellList = Array.isArray(r.cells)
            ? r.cells
            : Array.from({ length: days }, (_, i) => (r.cells && r.cells[i + 1]) || { day: i + 1, date: `${ym}-${String(i + 1).padStart(2, '0')}`, code: '' });
          const cellsHtml = cellList.map((c) => {
            const st = String(c.code || c.status || '').toUpperCase();
            const cls = st === 'P' ? 'bio-st-p'
              : st === 'HD' ? 'bio-st-hd'
              : st === 'A' ? 'bio-st-a'
              : st === 'L' ? 'bio-st-l'
              : st === 'WO' || st === 'H' ? 'bio-st-wo'
              : 'bio-st-empty';
            const dot = c.remark ? '<span class="bio-remark-dot" title="Has Daily Remark"></span>' : '';
            const singleWarn = (Number(c.punch_count || 0) === 1 && !c.status_override) ? '<span class="bio-single-dot" title="Single punch (missing Check-Out)">!</span>' : '';
            const tip = [
              `${r.name} · ${c.date}`,
              c.first_in ? `In: ${c.first_in}` : '',
              c.last_out ? `Out: ${c.last_out}` : '',
              c.remark ? `Remark: ${c.remark}` : 'Click to add daily remark'
            ].filter(Boolean).join(' | ');
            return `
              <td class="bio-cell-td">
                <button type="button" class="bio-cell-btn ${cls}" title="${esc(tip)}"
                  data-emp-id="${esc(r.employee_id)}"
                  data-emp-name="${esc(r.name)}"
                  data-date="${esc(c.date)}"
                  data-remark="${esc(c.remark || '')}"
                  data-override="${esc(c.status_override || '')}"
                  data-in="${esc(c.first_in || '')}"
                  data-out="${esc(c.last_out || '')}">
                  <span>${esc(st || '·')}</span>${dot}${singleWarn}
                </button>
              </td>`;
          }).join('');
          return `
            <tr>
              <td class="bio-emp-col">
                <strong>${esc(r.name)}</strong>
                <div class="muted small">${esc(r.code || '')} · ${esc(r.branch || 'HQ')}</div>
              </td>
              <td class="small"><strong>${esc(r.present_days)}</strong>P / ${esc(r.late_count)}L</td>
              ${cellsHtml}
            </tr>`;
        }).join('')
      : `<tr><td colspan="${days + 2}" class="muted" style="text-align:center;padding:24px;">No active employees found for ${esc(ym)}.</td></tr>`;

    return `
      <div class="card bio-hub-toolbar">
        <div class="bio-hub-toolbar-left">
          <span class="badge badge-pass">P = Present</span>
          <span class="badge badge-warn">HD = Half Day</span>
          <span class="badge badge-risk">A = Absent</span>
          <span class="badge">L = Leave · WO/H = Off/Holiday</span>
          <span class="small muted">Blue dot = Daily Remark · <strong>!</strong> = Single Punch</span>
        </div>
        <div class="bio-hub-toolbar-right small muted">
          Click any daily cell to add/edit a <strong>Daily Remark</strong>, override status, or log a manual punch.
        </div>
      </div>

      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>Daily Attendance Matrix &amp; Cell Remarks — ${esc(ym)} (${grid.total_remarks || 0} remarks · ${grid.total_single_punch_days || 0} single-punch alerts)</h3>
        </div>
        <div class="table-wrap bio-matrix-wrap">
          <table class="data-table bio-matrix-table">
            <thead>
              <tr>
                <th class="bio-emp-col">Employee</th>
                <th>Summary</th>
                ${dayHeaders}
              </tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderAiSyncTab() {
    const ym = getActiveMonth();
    const audit = bhState.aiAudit;
    const prev = bhState.syncPreview;
    const locked = Boolean(prev && (prev.month_status === 'locked' || prev.month_status === 'paid'));

    const auditHtml = audit ? `
      <div class="bio-ai-score-bar">
        <div>
          <div class="small muted">Biometric AI Health Score (${esc(audit.month)})</div>
          <div class="bio-ai-score-val">${esc(audit.score)} / 100 <span class="badge ${audit.score >= 90 ? 'badge-pass' : audit.score >= 70 ? 'badge-warn' : 'badge-risk'}">${esc(audit.status)}</span></div>
        </div>
        <div class="bio-ai-metrics-row">
          <span class="badge">Devices Online: ${esc(audit.metrics.devices_online)}/${esc(audit.metrics.devices_total)}</span>
          <span class="badge">Punches: ${esc(audit.metrics.punches_in_month)}</span>
          <span class="badge">Unmapped PINs: ${esc(audit.metrics.unmapped_pins)}</span>
          <span class="badge">Single-Punch Days: ${esc(audit.metrics.single_punch_days)}</span>
          <span class="badge">Daily Remarks: ${esc(audit.metrics.daily_remarks)}</span>
        </div>
      </div>
      <div class="bio-ai-issues">
        ${(audit.issues && audit.issues.length)
          ? audit.issues.map((iss) => `
              <div class="bio-ai-issue bio-ai-sev-${esc(iss.severity || 'info')}">
                <div class="bio-ai-issue-head">
                  <strong>${esc(iss.title)}</strong>
                  <span class="badge ${iss.severity === 'error' ? 'badge-risk' : iss.severity === 'warning' ? 'badge-warn' : 'badge-pass'}">${esc(iss.category || iss.severity)}</span>
                </div>
                <div class="small">${esc(iss.detail || '')}</div>
                <div class="small muted" style="margin-top:4px;"><strong>AI Recommendation:</strong> ${esc(iss.recommendation || '')}</div>
              </div>`).join('')
          : '<div class="bio-ai-issue bio-ai-sev-ok"><strong>All Biometric Checks Passed</strong><div class="small muted">Zero offline terminals, zero unmapped PINs, zero single-punch anomalies, and Attendance is in sync.</div></div>'}
      </div>`
      : '<p class="muted">Click <strong>Run Biometric AI Check &amp; Sync with AI Hub</strong> to inspect device health, missed check-outs, unmapped PINs, and push alerts directly to the global AI Intelligence Hub &amp; Header Bell.</p>';

    const syncItems = (prev && Array.isArray(prev.items)) ? prev.items : [];
    const syncRows = syncItems.length
      ? syncItems.map((r) => `
          <tr>
            <td><strong>${esc(r.name)}</strong> <span class="muted small">${esc(r.code || '')}</span></td>
            <td>${r.current_present == null ? '—' : `${esc(r.current_present)} P / ${esc(r.current_late || 0)} L`}</td>
            <td><strong>${esc(r.bio_present)} P</strong> / ${esc(r.bio_late)} L</td>
            <td><span class="badge ${r.delta_present !== 0 || r.delta_late !== 0 ? 'badge-warn' : 'badge-pass'}">${r.delta_present >= 0 ? '+' : ''}${esc(r.delta_present)} P</span></td>
            <td>${esc(r.remark_count || 0)}</td>
            <td><span class="badge ${r.needs_sync ? 'badge-warn' : 'badge-pass'}">${r.needs_sync ? 'NEEDS SYNC' : 'IN SYNC'}</span></td>
          </tr>`).join('')
      : '<tr><td colspan="6" class="muted" style="text-align:center;padding:18px;">No payroll/attendance records initialized for this month yet.</td></tr>';

    return `
      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>On-Device Biometric AI Audit &amp; AI Sentinel Sync</h3>
          <div class="bio-hub-actions">
            <button type="button" class="btn btn-primary" id="bh-btn-run-ai">✦ Run Biometric AI Check &amp; Sync with AI Hub</button>
            <button type="button" class="btn btn-sm" id="bh-btn-open-ai-hub">Open AI Intelligence Hub →</button>
          </div>
        </div>
        ${auditHtml}
      </div>

      <div class="card bio-hub-card">
        <div class="card-head">
          <h3>Sync with Attendance Management Module (${esc(ym)})</h3>
          <div class="bio-hub-actions">
            <label class="bio-toggle-pill">
              <input type="checkbox" id="bh-chk-only-bio" ${bhState.onlyWithBioData ? 'checked' : ''} />
              <span>Only staff with biometric/remark data</span>
            </label>
            <button type="button" class="btn btn-primary" id="bh-btn-sync-att" ${locked ? 'disabled' : ''}>⇄ Sync to Attendance Management</button>
            <button type="button" class="btn btn-sm" id="bh-btn-open-att">Open Attendance &amp; Leaves →</button>
          </div>
        </div>
        ${locked ? `<div class="bio-hub-receiver-banner" style="border-color:var(--risk-ink);margin-bottom:12px;"><strong>Month Locked (${esc((prev.month_status || '').toUpperCase())}):</strong> Reopen ${esc(ym)} in Monthly Payroll before syncing attendance changes.</div>` : ''}
        <div class="small muted" style="margin-bottom:10px;">
          ${prev ? `<strong>${esc(prev.employees_needing_sync || 0)}</strong> employee(s) have updated biometric Present Days, Late Counts, or Daily Cell Remarks ready to sync into Attendance Management.` : ''}
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Current Attendance</th>
                <th>Biometric Calculated</th>
                <th>Delta</th>
                <th>Daily Remarks</th>
                <th>Sync Status</th>
              </tr>
            </thead>
            <tbody>${syncRows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function renderView() {
    const ym = getActiveMonth();
    const devs = bhState.devices || [];
    const onlineDevs = devs.filter((d) => d.last_ping_ok === true).length;
    const remarksCount = bhState.dailyGrid?.total_remarks || 0;
    const needSync = bhState.syncPreview?.employees_needing_sync || 0;

    let body = '';
    if (bhState.tab === 'devices') body = renderDevicesTab();
    else if (bhState.tab === 'punches') body = renderPunchesTab();
    else if (bhState.tab === 'matrix') body = renderMatrixTab();
    else if (bhState.tab === 'individual') body = renderIndividualTab();
    else body = renderAiSyncTab();

    return `
      <div class="bio-hub-shell">
        <div class="bio-hub-hero card">
          <div>
            <h2 style="margin:0 0 4px;">Biometric Device &amp; Punch Management Hub</h2>
            <div class="muted small">Manage Secureye/EBKN/ZKTeco terminals, pull total saved data (Daywise / Datewise / Monthwise), view 1st Check-In &amp; Last Check-Out, inspect individual punch details, check with AI, and sync with Attendance Management.</div>
          </div>
          <div class="bio-hub-month-pick">
            <label class="small muted">Active Month
              <select id="bh-month-select">${renderMonthOptions()}</select>
            </label>
          </div>
        </div>

        <div class="bio-hub-kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Registered Devices</div><div class="kpi-val">${devs.length}</div><div class="kpi-sub">${onlineDevs} online now</div></div>
          <div class="kpi-card"><div class="kpi-label">Managed Punches (${esc(ym)})</div><div class="kpi-val">${bhState.punchTotal}</div><div class="kpi-sub">${bhState.unmappedPins.length} unmapped PIN(s)</div></div>
          <div class="kpi-card"><div class="kpi-label">Daily Cell Remarks</div><div class="kpi-val">${remarksCount}</div><div class="kpi-sub">${bhState.dailyGrid?.total_single_punch_days || 0} single-punch alerts</div></div>
          <div class="kpi-card"><div class="kpi-label">Attendance Sync</div><div class="kpi-val">${needSync}</div><div class="kpi-sub">${needSync === 0 ? 'All synced' : 'Pending sync'}</div></div>
        </div>

        <div class="bio-hub-tabs">
          <button type="button" class="bio-tab-btn ${bhState.tab === 'devices' ? 'active' : ''}" data-tab="devices">1. Devices &amp; Data Pull</button>
          <button type="button" class="bio-tab-btn ${bhState.tab === 'punches' ? 'active' : ''}" data-tab="punches">2. Punch Data &amp; In/Out Report</button>
          <button type="button" class="bio-tab-btn ${bhState.tab === 'matrix' ? 'active' : ''}" data-tab="matrix">3. Daily Matrix &amp; Cell Remarks</button>
          <button type="button" class="bio-tab-btn ${bhState.tab === 'ai_sync' ? 'active' : ''}" data-tab="ai_sync">4. AI Check &amp; Attendance Sync</button>
          <button type="button" class="bio-tab-btn ${bhState.tab === 'individual' ? 'active' : ''}" data-tab="individual">5. Individual Punch Finder</button>
        </div>

        ${body}
      </div>`;
  }

  function openDeviceModal(dev = null, prefill = {}) {
    const isEdit = Boolean(dev);
    const branches = window.getActiveBranches ? window.getActiveBranches() : ((window.state?.store?.policies?.branches || []).map((b) => b.name).filter(Boolean));
    if (!branches.length) branches.push('Head Office');
    const curBranch = dev?.branch || prefill.branch || branches[0];
    const html = `
      <form id="bh-dev-form" class="bio-form-grid">
        <label>Device Name
          <input type="text" name="name" required value="${esc(dev?.name || prefill.name || 'Secureye Terminal')}" />
        </label>
        <label>Branch
          <select name="branch">
            ${branches.map((b) => `<option value="${esc(b)}" ${b === curBranch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </label>
        <label>Model
          <input type="text" name="model" value="${esc(dev?.model || 'Secureye / EBKN M61')}" />
        </label>
        <label>Serial Number
          <input type="text" name="serial_number" required value="${esc(dev?.serial_number || '')}" placeholder="e.g. 102022030000365" />
        </label>
        <label>LAN IP Address
          <input type="text" name="ip" value="${esc(dev?.ip || prefill.ip || '')}" placeholder="192.168.x.x" />
        </label>
        <label>Port
          <input type="number" name="port" value="${esc(dev?.port || prefill.port || 5005)}" />
        </label>
        <label>Protocol
          <select name="protocol">
            <option value="sbxpc_sfb4k" ${dev?.protocol === 'sbxpc_sfb4k' ? 'selected' : ''}>Secureye S-FB4K / M61 (SBXPC + LogClient 5005)</option>
            <option value="ebkn_fkweb" ${(dev?.protocol || 'ebkn_fkweb') === 'ebkn_fkweb' ? 'selected' : ''}>Secureye / EBKN FkWeb HTTP (Port 8080)</option>
            <option value="fk_tcp_pull" ${dev?.protocol === 'fk_tcp_pull' ? 'selected' : ''}>Secureye FKAttend / Witeasy TCP Pull (Port 5005)</option>
            <option value="ebkn_ws" ${dev?.protocol === 'ebkn_ws' ? 'selected' : ''}>EBKN F500 WebSocket (Port 8089)</option>
            <option value="ebkn_logclient" ${dev?.protocol === 'ebkn_logclient' ? 'selected' : ''}>EBKN TCP LogClient (Port 5005)</option>
            <option value="zkteco_adms" ${dev?.protocol === 'zkteco_adms' ? 'selected' : ''}>ZKTeco / eSSL ADMS</option>
          </select>
        </label>
        <div class="bio-form-actions">
          <button type="button" class="btn" data-modal-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save Device Changes' : 'Register Device'}</button>
        </div>
      </form>`;
    openModal(isEdit ? `Edit Device — ${dev.name}` : 'Register Biometric Device', html, (bd, close) => {
      bd.querySelector('#bh-dev-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        payload.port = Number(payload.port || 5005);
        const res = isEdit
          ? await apiJson(`/api/biometric/devices/${encodeURIComponent(dev.id)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await apiJson('/api/biometric/devices', { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) return showToast(res.data.error || 'Failed to save device', 'err');
        close();
        showToast(isEdit ? 'Device updated.' : 'Device registered successfully.');
        await loadData(false);
        window.render();
      });
    });
  }

  function openPunchModal(punch = null, prefill = {}) {
    const isEdit = Boolean(punch);
    const defaultDate = punch?.date || prefill.date || new Date().toISOString().slice(0, 10);
    const defaultTime = punch?.time || prefill.time || '09:30:00';
    const html = `
      <form id="bh-punch-form" class="bio-form-grid">
        <label>Employee
          <select name="employee_id" required>
            <option value="">Select Employee...</option>
            ${renderEmployeeOptions(punch?.employee_id || prefill.employee_id || '')}
          </select>
        </label>
        <label>Date
          <input type="date" name="date" required value="${esc(defaultDate)}" />
        </label>
        <label>Time (HH:MM:SS)
          <input type="time" step="1" name="time" required value="${esc(defaultTime.slice(0, 8))}" />
        </label>
        <label>Punch Mode
          <select name="in_out_mode">
            <option value="0" ${Number(punch?.in_out_mode || 0) === 0 ? 'selected' : ''}>Check-In (IN)</option>
            <option value="1" ${Number(punch?.in_out_mode) === 1 ? 'selected' : ''}>Check-Out (OUT)</option>
          </select>
        </label>
        <label style="grid-column:1 / -1;">Remark / Reason
          <input type="text" name="remark" value="${esc(punch?.remark || '')}" placeholder="e.g. Forgot to punch at gate / Field visit" />
        </label>
        <div class="bio-form-actions">
          <button type="button" class="btn" data-modal-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Update Punch' : 'Save Manual Punch'}</button>
        </div>
      </form>`;
    openModal(isEdit ? 'Edit Punch Record' : 'Add Manual Punch', html, (bd, close) => {
      bd.querySelector('#bh-punch-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const dt = String(fd.get('date') || '').trim();
        let tm = String(fd.get('time') || '09:30:00').trim();
        if (tm.length === 5) tm += ':00';
        const payload = {
          employee_id: String(fd.get('employee_id') || ''),
          timestamp: `${dt}T${tm}`,
          in_out_mode: Number(fd.get('in_out_mode') || 0),
          remark: String(fd.get('remark') || '').trim()
        };
        const res = isEdit
          ? await apiJson(`/api/biometric/punches/${encodeURIComponent(punch.id)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await apiJson('/api/biometric/punches', { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) return showToast(res.data.error || 'Punch save failed', 'err');
        close();
        showToast(isEdit ? 'Punch updated.' : 'Manual punch added.');
        await loadData(true);
        window.render();
      });
    });
  }

  function openDailyCellModal(cellInfo) {
    const ym = getActiveMonth();
    const html = `
      <div class="small muted" style="margin-bottom:12px;">
        <strong>${esc(cellInfo.empName)}</strong> · Date: <code>${esc(cellInfo.date)}</code>
        ${cellInfo.firstIn ? ` · In: <code>${esc(cellInfo.firstIn)}</code>` : ''}
        ${cellInfo.lastOut ? ` · Out: <code>${esc(cellInfo.lastOut)}</code>` : ''}
      </div>
      <form id="bh-cell-form" class="bio-form-grid">
        <label style="grid-column:1 / -1;">Daily Cell Remark
          <textarea name="remark" rows="3" placeholder="Enter daily remark (e.g. Client site visit, approved late arrival, half-day medical)...">${esc(cellInfo.remark || '')}</textarea>
        </label>
        <label>Status Override (Optional)
          <select name="status_override">
            <option value="" ${!cellInfo.override ? 'selected' : ''}>Auto (From Punches)</option>
            <option value="P" ${cellInfo.override === 'P' ? 'selected' : ''}>P — Present</option>
            <option value="HD" ${cellInfo.override === 'HD' ? 'selected' : ''}>HD — Half Day</option>
            <option value="A" ${cellInfo.override === 'A' ? 'selected' : ''}>A — Absent</option>
            <option value="L" ${cellInfo.override === 'L' ? 'selected' : ''}>L — Leave</option>
            <option value="WO" ${cellInfo.override === 'WO' ? 'selected' : ''}>WO — Weekly Off</option>
            <option value="H" ${cellInfo.override === 'H' ? 'selected' : ''}>H — Holiday</option>
          </select>
        </label>
        <div class="bio-form-actions" style="justify-content:space-between;">
          <button type="button" class="btn" id="bh-cell-add-punch">+ Add Manual Punch for This Day</button>
          <button type="submit" class="btn btn-primary">Save Daily Cell Remark</button>
        </div>
      </form>`;
    openModal(`Daily Cell — ${cellInfo.empName} (${cellInfo.date})`, html, (bd, close) => {
      bd.querySelector('#bh-cell-add-punch')?.addEventListener('click', () => {
        close();
        openPunchModal(null, { employee_id: cellInfo.empId, date: cellInfo.date });
      });
      bd.querySelector('#bh-cell-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const res = await apiJson('/api/biometric/daily-remark', {
          method: 'PUT',
          body: JSON.stringify({
            month: ym,
            employee_id: cellInfo.empId,
            date: cellInfo.date,
            remark: String(fd.get('remark') || '').trim(),
            status_override: String(fd.get('status_override') || '')
          })
        });
        if (!res.ok) return showToast(res.data.error || 'Failed to save remark', 'err');
        close();
        showToast('Daily cell remark saved.');
        await loadData(true);
        window.render();
      });
    });
  }

  function bindEvents() {
    syncAutoRefreshTimer();

    document.getElementById('bh-month-select')?.addEventListener('change', async (e) => {
      bhState.month = e.target.value;
      await loadData(true);
      window.render();
    });

    document.querySelectorAll('.bio-tab-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        bhState.tab = btn.dataset.tab;
        await loadData(bhState.tab === 'matrix' || bhState.tab === 'ai_sync');
        window.render();
      });
    });

    // Tab 1: Devices & Data Pull
    document.getElementById('bh-btn-add-device')?.addEventListener('click', () => openDeviceModal());
    document.getElementById('bh-btn-pin-mapper')?.addEventListener('click', () => {
      if (window.HRMS_V2?.openPinMapperDrawer) window.HRMS_V2.openPinMapperDrawer();
      else showToast('PIN Mapper is initializing — please reload.', 'warn');
    });
    document.getElementById('bh-toggle-setup')?.addEventListener('click', () => {
      bhState.showSetupDrawer = !bhState.showSetupDrawer;
      window.render();
    });
    document.getElementById('bh-close-setup')?.addEventListener('click', () => {
      bhState.showSetupDrawer = false;
      window.render();
    });
    document.getElementById('bh-dl-sample-xlsx')?.addEventListener('click', () => {
      window.location.href = `/api/biometric/sample-xlsx?month=${encodeURIComponent(getActiveMonth())}`;
    });

    const handleHistoryFileImport = (file) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const b64 = String(reader.result || '').split(',')[1] || '';
        if (!b64) {
          bhState.lastImportResult = { ok: false, filename: file.name, error: 'Unable to read selected biometric file.' };
          showToast('Unable to read selected biometric file.', 'err');
          window.render();
          return;
        }
        showToast(`Importing ${file.name}...`);
        const selectedBranch = document.getElementById('bh-import-branch')?.value || bhState.importBranch || 'AUTO';
        bhState.importBranch = selectedBranch;
        const res = await apiJson('/api/biometric/import-history', {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            file_base64: b64,
            device_id: 'ALL',
            branch: selectedBranch,
            mode: 'all'
          })
        });
        if (!res.ok) {
          bhState.lastImportResult = {
            ok: false,
            filename: file.name,
            error: res.data?.error || 'Biometric file import failed.'
          };
          showToast(bhState.lastImportResult.error, 'err');
          window.render();
          return;
        }
        bhState.lastImportResult = {
          ok: true,
          filename: res.data.filename || file.name,
          detected_format: res.data.detected_format || '',
          detected_month: res.data.detected_month || '',
          detected_branch: res.data.detected_branch || res.data.branch || 'ALL',
          branch: res.data.branch || 'ALL',
          employees_count: Number(res.data.employees_count || 0),
          imported: Number(res.data.imported || 0),
          matched_punches: Number(res.data.matched_punches || 0),
          unmapped_punches: Number(res.data.unmapped_punches || 0),
          duplicates_skipped: Number(res.data.duplicates_skipped || 0),
          message: res.data.message || `Imported ${res.data.imported || 0} punch(es) from ${file.name}.`
        };
        // Auto-sync active month and report filters so clicking "View In/Out Report" lands on the exact imported data — without surprise tab-jumping
        if (res.data.detected_month) {
          bhState.month = res.data.detected_month;
          bhState.summaryMode = 'monthwise';
        } else {
          bhState.summaryMode = 'all';
        }
        if (res.data.detected_branch && res.data.detected_branch !== 'ALL') {
          bhState.summaryBranch = res.data.detected_branch;
        }
        bhState.punchView = 'inout';
        showToast(bhState.lastImportResult.message);
        await loadData(true);
        window.render();
      };
      reader.readAsDataURL(file);
    };

    document.getElementById('bh-import-branch')?.addEventListener('change', (e) => {
      bhState.importBranch = e.target.value || 'AUTO';
    });
    document.getElementById('bh-import-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      handleHistoryFileImport(file);
      e.target.value = '';
    });
    document.getElementById('bh-import-view-report')?.addEventListener('click', async () => {
      bhState.punchView = 'inout';
      bhState.tab = 'punches';
      await loadData(true);
      window.render();
    });
    document.getElementById('bh-import-dismiss')?.addEventListener('click', () => {
      bhState.lastImportResult = null;
      window.render();
    });
    document.getElementById('bh-ps-win-bridge')?.addEventListener('click', () => {
      const devId = document.getElementById('bh-ps-dev')?.value || bhState.pullDeviceId || 'ALL';
      window.location.href = `/api/biometric/windows-bridge?device_id=${encodeURIComponent(devId)}`;
      showToast('Downloading pre-configured Windows 11 SBXPCDLL LAN Pull Bridge...');
    });
    document.getElementById('bh-ps-dev')?.addEventListener('change', (e) => {
      bhState.pullDeviceId = e.target.value || 'ALL';
    });
    document.getElementById('bh-ps-mode')?.addEventListener('change', (e) => {
      bhState.pullMode = e.target.value || 'all';
      window.render();
    });
    document.getElementById('bh-ps-run')?.addEventListener('click', async (e) => {
      const devs = (bhState.devices || []).filter((d) => d.active !== false);
      if (!devs.length) return showToast('Register an active biometric device first.', 'warn');
      const targetDev = document.getElementById('bh-ps-dev')?.value || bhState.pullDeviceId || 'ALL';
      const mode = document.getElementById('bh-ps-mode')?.value || bhState.pullMode || 'all';
      const fromDate = document.getElementById('bh-ps-from')?.value || '';
      const toDate = document.getElementById('bh-ps-to')?.value || '';
      const monthVal = document.getElementById('bh-ps-month')?.value || getActiveMonth();
      const dateVal = document.getElementById('bh-ps-date')?.value || new Date().toISOString().slice(0, 10);
      const empId = document.getElementById('bh-ps-emp')?.value || '';
      const pinVal = (document.getElementById('bh-ps-pin')?.value || '').trim();
      bhState.pullDeviceId = targetDev;
      bhState.pullMode = mode;
      bhState.pullFrom = fromDate;
      bhState.pullTo = toDate;
      bhState.pullMonth = monthVal;
      bhState.pullDate = dateVal;
      bhState.pullEmployeeId = empId;
      bhState.pullPin = pinVal;
      if (mode === 'individual' && !empId && !pinVal) {
        return showToast('Choose an Employee or enter a Biometric PIN / Code for Individual Pull.', 'warn');
      }
      const payload = {
        mode: mode === 'individual' ? (fromDate || toDate ? 'datewise' : 'all') : mode,
        date: dateVal,
        month: monthVal,
        from_date: fromDate,
        to_date: toDate,
        employee_id: mode === 'individual' ? empId : '',
        pin: mode === 'individual' ? pinVal : ''
      };
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Pulling from device...';
      const list = targetDev === 'ALL' ? devs : devs.filter((d) => d.id === targetDev);
      let totalImp = 0;
      let lastMsg = '';
      try {
        for (const d of list) {
          const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(d.id)}/pull`, {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          if (res.ok) {
            totalImp += Number(res.data.imported || 0);
            lastMsg = res.data.message || lastMsg;
          } else {
            lastMsg = res.data.error || lastMsg;
          }
        }
        if (totalImp > 0) {
          if (mode === 'individual') {
            bhState.indEmployeeId = empId;
            bhState.indPinQuery = empId ? '' : pinVal;
            bhState.indMode = fromDate || toDate ? 'datewise' : 'all';
            if (fromDate) bhState.indFrom = fromDate;
            if (toDate) bhState.indTo = toDate;
            bhState.tab = 'individual';
          } else {
            bhState.summaryMode = mode;
            if (mode === 'daywise') bhState.summaryDate = dateVal;
            if (mode === 'datewise') { bhState.summaryFrom = fromDate; bhState.summaryTo = toDate; }
            if (mode === 'monthwise' && monthVal) bhState.month = monthVal;
            bhState.punchView = 'inout';
            bhState.tab = 'punches';
          }
        }
        await loadData(true);
        window.render();
        showToast(totalImp > 0 ? `Pulled ${totalImp} saved punch(es) from ${list.length} device(s).` : (lastMsg || 'No new punches pulled over LAN. Use Upload Excel/USB File above or Windows SBXPC LAN Bridge.'), totalImp > 0 ? 'ok' : 'warn');
      } finally {
        btn.disabled = false;
        btn.textContent = '⬇ Pull Saved Data Now';
      }
    });
    document.getElementById('bh-chk-autorefresh')?.addEventListener('change', (e) => {
      bhState.autoRefresh = Boolean(e.target.checked);
      syncAutoRefreshTimer();
    });
    document.getElementById('bh-btn-refresh-now')?.addEventListener('click', async () => {
      await loadData(false);
      window.render();
      showToast('Live biometric data refreshed.');
    });
    document.getElementById('bh-jump-punches')?.addEventListener('click', async () => {
      bhState.tab = 'punches';
      await loadData(false);
      window.render();
    });

    document.getElementById('bh-btn-scan-lan')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Scanning LAN...';
      try {
        const res = await apiJson('/api/biometric/scan-lan', { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) showToast(res.data.error || 'LAN scan failed', 'err');
        else {
          bhState.lanScanResults = res.data.devices || res.data.hosts || [];
          showToast(`LAN scan complete: ${bhState.lanScanResults.length} biometric port(s) found.`);
          window.render();
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Scan LAN';
      }
    });

    document.getElementById('bh-clear-lan-res')?.addEventListener('click', () => {
      bhState.lanScanResults = [];
      window.render();
    });

    document.querySelectorAll('.bh-btn-add-from-lan').forEach((btn) => {
      btn.addEventListener('click', () => openDeviceModal(null, { ip: btn.dataset.ip, port: Number(btn.dataset.port || 5005) }));
    });

    document.getElementById('bh-btn-pull-all')?.addEventListener('click', async (e) => {
      const activeDevs = (bhState.devices || []).filter((d) => d.active);
      if (!activeDevs.length) return showToast('No active biometric devices to download from.', 'warn');
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Downloading...';
      let totalImported = 0;
      try {
        for (const d of activeDevs) {
          const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(d.id)}/pull`, { method: 'POST', body: JSON.stringify({}) });
          if (res.ok) totalImported += Number(res.data.imported || 0);
        }
        await loadData(true);
        window.render();
        showToast(`Download All finished: ${totalImported} new punch(es) imported across ${activeDevs.length} device(s).`);
      } finally {
        btn.disabled = false;
        btn.textContent = '⬇ Download All Devices';
      }
    });

    document.querySelectorAll('.bh-btn-pull').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = 'Downloading...';
        try {
          const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(id)}/pull`, { method: 'POST', body: JSON.stringify({}) });
          if (!res.ok) showToast(res.data.error || 'Download failed', 'err');
          else {
            showToast(res.data.message || `Downloaded ${res.data.imported || 0} punch(es).`);
            await loadData(true);
            window.render();
          }
        } finally {
          btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('.bh-btn-ping').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(id)}/ping`, { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) showToast(res.data.error || 'Ping failed', 'err');
        else {
          showToast(res.data.reachable ? `Device ONLINE (${res.data.latency_ms}ms)` : 'Device unreachable on LAN', res.data.reachable ? 'ok' : 'warn');
          await loadData(false);
          window.render();
        }
      });
    });

    document.querySelectorAll('.bh-btn-edit-dev').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dev = (bhState.devices || []).find((d) => d.id === btn.dataset.id);
        if (dev) openDeviceModal(dev);
      });
    });

    document.querySelectorAll('.bh-btn-toggle-dev').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextActive = btn.dataset.active !== '1';
        const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(btn.dataset.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ active: nextActive })
        });
        if (!res.ok) return showToast(res.data.error || 'Update failed', 'err');
        showToast(nextActive ? 'Device resumed.' : 'Device paused.');
        await loadData(false);
        window.render();
      });
    });

    document.querySelectorAll('.bh-btn-rotate-dev').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await window.uiConfirm('Rotate Device Secret Key', 'Generate a new authentication token for this biometric terminal? The old token will stop working immediately.');
        if (!ok) return;
        const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(btn.dataset.id)}/rotate-token`, { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) return showToast(res.data.error || 'Key rotation failed', 'err');
        showToast('New device token generated and saved.');
        await loadData(false);
        window.render();
      });
    });

    document.querySelectorAll('.bh-btn-del-dev').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await window.uiConfirm('Revoke Biometric Device', 'Remove this terminal from the registered devices list? Existing punch logs will remain preserved.');
        if (!ok) return;
        const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
        if (!res.ok) return showToast(res.data.error || 'Revoke failed', 'err');
        showToast('Device revoked.');
        await loadData(false);
        window.render();
      });
    });

    document.querySelectorAll('.bh-btn-approve-pending').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await apiJson(`/api/biometric/pending/${encodeURIComponent(btn.dataset.sn)}/approve`, { method: 'POST', body: JSON.stringify({}) });
        if (!res.ok) return showToast(res.data.error || 'Approve failed', 'err');
        showToast(`Approved device ${btn.dataset.sn}.`);
        await loadData(false);
        window.render();
      });
    });

    document.querySelectorAll('.bh-btn-dismiss-pending').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await apiJson(`/api/biometric/pending/${encodeURIComponent(btn.dataset.sn)}`, { method: 'DELETE' });
        if (!res.ok) return showToast(res.data.error || 'Dismiss failed', 'err');
        showToast('Quarantined device dismissed.');
        await loadData(false);
        window.render();
      });
    });

    // Tab 2: Punch Data & First-In/Last-Out Summary
    document.getElementById('bh-view-inout')?.addEventListener('click', async () => {
      bhState.punchView = 'inout';
      await loadData(false);
      window.render();
    });
    document.getElementById('bh-view-raw')?.addEventListener('click', async () => {
      bhState.punchView = 'raw';
      await loadData(false);
      window.render();
    });
    document.getElementById('bh-btn-pull-saved')?.addEventListener('click', () => {
      const devs = (bhState.devices || []).filter((d) => d.active !== false);
      if (!devs.length) return showToast('Register an active biometric device in Tab 1 first.', 'warn');
      const ym = getActiveMonth();
      const today = new Date().toISOString().slice(0, 10);
      openModal('Pull Total Saved Biometric Data from Device', `
        <form id="bh-pull-saved-form" class="bio-form-grid">
          <label>Biometric Device
            <select name="device_id">
              <option value="ALL">All Active Devices (${devs.length})</option>
              ${devs.map((d) => `<option value="${esc(d.id)}">${esc(d.name)} · ${esc(d.branch || '')} (${esc(d.ip || d.serial_number || '')})</option>`).join('')}
            </select>
          </label>
          <label>Download Scope
            <select name="mode" id="bh-pull-mode">
              <option value="all" selected>All Saved Data on Device (Full History)</option>
              <option value="monthwise">Monthwise (${esc(ym)})</option>
              <option value="datewise">Datewise (Custom Date Range)</option>
              <option value="daywise">Daywise (Single Day)</option>
            </select>
          </label>
          <label>Date (for Daywise)<input type="date" name="date" value="${esc(today)}" /></label>
          <label>Month (for Monthwise)<input type="month" name="month" value="${esc(ym)}" /></label>
          <label>From Date (for Datewise)<input type="date" name="from_date" value="${esc(ym)}-01" /></label>
          <label>To Date (for Datewise)<input type="date" name="to_date" value="${esc(today)}" /></label>
          <div class="bio-form-actions">
            <button type="button" class="btn" data-modal-cancel="1">Cancel</button>
            <button type="submit" class="btn btn-primary" id="bh-pull-submit">⬇ Pull Saved Data Now</button>
          </div>
        </form>`, (bd, close) => {
        bd.querySelector('#bh-pull-saved-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const fd = new FormData(ev.currentTarget);
          const targetDev = String(fd.get('device_id') || 'ALL');
          const payload = {
            mode: String(fd.get('mode') || 'all'),
            date: String(fd.get('date') || ''),
            month: String(fd.get('month') || ''),
            from_date: String(fd.get('from_date') || ''),
            to_date: String(fd.get('to_date') || '')
          };
          const btn = bd.querySelector('#bh-pull-submit');
          if (btn) { btn.disabled = true; btn.textContent = 'Pulling from device...'; }
          const list = targetDev === 'ALL' ? devs : devs.filter((d) => d.id === targetDev);
          let totalImp = 0;
          let lastMsg = '';
          for (const d of list) {
            const res = await apiJson(`/api/biometric/devices/${encodeURIComponent(d.id)}/pull`, { method: 'POST', body: JSON.stringify(payload) });
            if (res.ok) {
              totalImp += Number(res.data.imported || 0);
              lastMsg = res.data.message || lastMsg;
            }
          }
          close();
          bhState.summaryMode = payload.mode;
          if (payload.mode === 'daywise' && payload.date) bhState.summaryDate = payload.date;
          if (payload.mode === 'datewise') { bhState.summaryFrom = payload.from_date; bhState.summaryTo = payload.to_date; }
          if (payload.mode === 'monthwise' && payload.month) bhState.month = payload.month;
          await loadData(true);
          window.render();
          showToast(totalImp > 0 ? `Pulled ${totalImp} saved punch(es) from ${list.length} device(s).` : (lastMsg || 'Pull command completed.'));
        });
      });
    });
    document.getElementById('bh-sum-mode')?.addEventListener('change', async (e) => {
      bhState.summaryMode = e.target.value;
      await loadData(false);
      window.render();
    });
    document.getElementById('bh-sum-apply')?.addEventListener('click', async () => {
      bhState.summaryMode = document.getElementById('bh-sum-mode')?.value || bhState.summaryMode;
      bhState.summaryDate = document.getElementById('bh-sum-date')?.value || bhState.summaryDate;
      bhState.summaryFrom = document.getElementById('bh-sum-from')?.value || bhState.summaryFrom;
      bhState.summaryTo = document.getElementById('bh-sum-to')?.value || bhState.summaryTo;
      bhState.summaryBranch = document.getElementById('bh-sum-branch')?.value || 'ALL';
      bhState.deviceFilter = document.getElementById('bh-flt-dev')?.value || '';
      bhState.searchFilter = document.getElementById('bh-flt-search')?.value.trim() || '';
      await loadData(false);
      window.render();
    });
    document.querySelectorAll('.bh-pick-month').forEach((btn) => {
      btn.addEventListener('click', async () => {
        bhState.month = btn.dataset.ym;
        bhState.summaryMode = 'monthwise';
        await loadData(true);
        window.render();
      });
    });
    document.querySelectorAll('.bh-btn-inspect-ind').forEach((btn) => {
      btn.addEventListener('click', async () => {
        bhState.indEmployeeId = btn.dataset.empId || '';
        bhState.indPinQuery = bhState.indEmployeeId ? '' : (btn.dataset.pin || '');
        bhState.indMode = bhState.summaryMode;
        bhState.indDate = bhState.summaryDate;
        bhState.indFrom = bhState.summaryFrom;
        bhState.indTo = bhState.summaryTo;
        bhState.indMonth = getActiveMonth();
        bhState.tab = 'individual';
        await loadData(false);
        window.render();
      });
    });
    document.getElementById('bh-exp-sum-xlsx')?.addEventListener('click', () => {
      const qs = buildSummaryQueryParams();
      qs.set('format', 'xlsx');
      window.location.href = `/api/biometric/export-summary?${qs.toString()}`;
    });
    document.getElementById('bh-exp-sum-csv')?.addEventListener('click', () => {
      const qs = buildSummaryQueryParams();
      qs.set('format', 'csv');
      window.location.href = `/api/biometric/export-summary?${qs.toString()}`;
    });
    document.getElementById('bh-btn-add-punch')?.addEventListener('click', () => openPunchModal());
    const triggerExport = (fmt) => {
      const ym = getActiveMonth();
      window.location.href = `/api/biometric/export-punches?month=${encodeURIComponent(ym)}&format=${encodeURIComponent(fmt)}`;
    };
    document.getElementById('bh-exp-xlsx')?.addEventListener('click', () => triggerExport('xlsx'));
    document.getElementById('bh-exp-csv')?.addEventListener('click', () => triggerExport('csv'));
    document.getElementById('bh-exp-json')?.addEventListener('click', () => triggerExport('json'));

    document.getElementById('bh-flt-apply')?.addEventListener('click', async () => {
      bhState.dateFilter = document.getElementById('bh-flt-date')?.value || '';
      bhState.employeeFilter = document.getElementById('bh-flt-emp')?.value || '';
      bhState.deviceFilter = document.getElementById('bh-flt-dev')?.value || '';
      bhState.searchFilter = document.getElementById('bh-flt-search')?.value.trim() || '';
      await loadData(false);
      window.render();
    });
    document.getElementById('bh-flt-reset')?.addEventListener('click', async () => {
      bhState.dateFilter = '';
      bhState.employeeFilter = '';
      bhState.deviceFilter = '';
      bhState.searchFilter = '';
      await loadData(false);
      window.render();
    });

    document.querySelectorAll('.bh-btn-edit-punch').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = (bhState.punches || []).find((x) => x.id === btn.dataset.id);
        if (p) openPunchModal(p);
      });
    });

    document.querySelectorAll('.bh-btn-del-punch').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await window.uiConfirm('Delete Punch Record', 'Permanently delete this punch log from biometric history?');
        if (!ok) return;
        const res = await apiJson(`/api/biometric/punches/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
        if (!res.ok) return showToast(res.data.error || 'Delete failed', 'err');
        showToast('Punch deleted.');
        await loadData(true);
        window.render();
      });
    });

    // Tab 3: Daily Matrix & Cell Remarks
    document.querySelectorAll('.bio-cell-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        openDailyCellModal({
          empId: btn.dataset.empId,
          empName: btn.dataset.empName,
          date: btn.dataset.date,
          remark: btn.dataset.remark,
          override: btn.dataset.override,
          firstIn: btn.dataset.in,
          lastOut: btn.dataset.out
        });
      });
    });

    // Tab 4: AI Check & Attendance Sync
    document.getElementById('bh-btn-run-ai')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Running AI Check...';
      try {
        const ym = getActiveMonth();
        const res = await apiJson('/api/biometric/ai-audit', {
          method: 'POST',
          body: JSON.stringify({ month: ym })
        });
        if (!res.ok) return showToast(res.data.error || 'Biometric AI check failed', 'err');
        bhState.aiAudit = res.data.audit;
        if (window.AI_SENTINEL?.refresh) {
          try { await window.AI_SENTINEL.refresh(); } catch (err) { console.warn('[Biometric Hub] AI Sentinel bell refresh warning:', err.message); }
        }
        showToast(`Biometric AI Check complete (${bhState.aiAudit.score}/100) and synced with AI Hub.`);
        window.render();
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('bh-btn-open-ai-hub')?.addEventListener('click', () => {
      if (window.HRMS_V2?.jumpView) window.HRMS_V2.jumpView('ai');
      else { window.state.view = 'ai'; window.render(); }
    });

    document.getElementById('bh-btn-open-att')?.addEventListener('click', () => {
      if (window.HRMS_V2?.jumpView) window.HRMS_V2.jumpView('attendance');
      else { window.state.view = 'attendance'; window.render(); }
    });

    document.getElementById('bh-chk-only-bio')?.addEventListener('change', (e) => {
      bhState.onlyWithBioData = Boolean(e.target.checked);
    });

    document.getElementById('bh-btn-sync-att')?.addEventListener('click', async () => {
      const ym = getActiveMonth();
      const ok = await window.uiConfirm(
        'Sync Biometric Data to Attendance Management',
        `Sync calculated Present Days, Late Counts, and Daily Cell Remarks for ${ym} into Attendance Management and recalculate monthly records?`
      );
      if (!ok) return;
      const res = await apiJson('/api/biometric/sync-attendance', {
        method: 'POST',
        body: JSON.stringify({ month: ym, only_with_bio_data: bhState.onlyWithBioData })
      });
      if (!res.ok) return showToast(res.data.error || 'Attendance sync failed', 'err');
      showToast(`Synced ${res.data.synced_employees || 0} employee(s) into Attendance Management (${ym}).`);
      if (window.HRMS_LOAD_STORE) await window.HRMS_LOAD_STORE();
      await loadData(true);
      if (window.AI_SENTINEL?.refresh) {
        try { await window.AI_SENTINEL.refresh(); } catch (err) { console.warn('[Biometric Hub] AI refresh warning:', err.message); }
      }
      window.render();
    });

    // Tab 5: Individual Punch Finder
    document.getElementById('bh-ind-branch')?.addEventListener('change', (e) => {
      bhState.indBranch = e.target.value || 'ALL';
      window.render();
    });
    document.getElementById('bh-ind-mode')?.addEventListener('change', async (e) => {
      bhState.indMode = e.target.value || 'monthwise';
      if (bhState.indEmployeeId || bhState.indPinQuery) await loadData(false);
      window.render();
    });
    document.getElementById('bh-ind-emp')?.addEventListener('change', async (e) => {
      bhState.indEmployeeId = e.target.value || '';
      if (bhState.indEmployeeId) bhState.indPinQuery = '';
      if (bhState.indEmployeeId) await loadData(false);
      window.render();
    });
    document.getElementById('bh-ind-find')?.addEventListener('click', async () => {
      bhState.indBranch = document.getElementById('bh-ind-branch')?.value || 'ALL';
      bhState.indEmployeeId = document.getElementById('bh-ind-emp')?.value || '';
      bhState.indPinQuery = document.getElementById('bh-ind-pin')?.value.trim() || '';
      bhState.indMode = document.getElementById('bh-ind-mode')?.value || 'monthwise';
      bhState.indDate = document.getElementById('bh-ind-date')?.value || bhState.indDate;
      bhState.indFrom = document.getElementById('bh-ind-from')?.value || bhState.indFrom;
      bhState.indTo = document.getElementById('bh-ind-to')?.value || bhState.indTo;
      bhState.indMonth = document.getElementById('bh-ind-month')?.value || bhState.indMonth;
      if (!bhState.indEmployeeId && !bhState.indPinQuery) {
        return showToast('Select an employee or enter a Biometric PIN / Emp Code.', 'warn');
      }
      await loadData(false);
      window.render();
    });
    document.getElementById('bh-ind-add-punch')?.addEventListener('click', () => {
      openPunchModal(null, { employee_id: bhState.indEmployeeId });
    });
    document.getElementById('bh-ind-exp-xlsx')?.addEventListener('click', () => {
      const qs = buildIndividualQueryParams();
      qs.set('format', 'xlsx');
      window.location.href = `/api/biometric/export-summary?${qs.toString()}`;
    });
    document.getElementById('bh-ind-exp-csv')?.addEventListener('click', () => {
      const qs = buildIndividualQueryParams();
      qs.set('format', 'csv');
      window.location.href = `/api/biometric/export-summary?${qs.toString()}`;
    });
  }

  window.BIOMETRIC_HUB = {
    state: bhState,
    loadData,
    renderView,
    bindEvents,
    setTab(tab) {
      bhState.tab = tab;
      loadData(true).then(() => window.render());
    }
  };
})();
