'use strict';

// ============================================================================
// Simple HR v2.16 — Unified Cloud Sync UI (Direct Google Drive OAuth + Folder Sync)
// Zero inline event handlers · Zero native alert/confirm/prompt · Accessible & Theme-Aware
// ============================================================================

window.HRMS_CLOUD_SYNC = (() => {
  const csState = {
    loaded: false,
    loading: false,
    busyAction: '',
    config: null,
    detectedFolders: [],
    redirectUri: '',
    folderInspect: null,
    driveInspect: null
  };

  function escHtml(s) {
    return typeof window.esc === 'function'
      ? window.esc(s)
      : String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toast(msg) {
    if (typeof window.showToast === 'function') window.showToast(msg);
  }

  async function api(url, opts = {}) {
    if (window.HRMS_V2 && typeof window.HRMS_V2.apiFetch === 'function') {
      return window.HRMS_V2.apiFetch(url, opts);
    }
    const headers = { ...(opts.headers || {}) };
    if (opts.body && typeof opts.body === 'object') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(url, { ...opts, headers });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return { ok: res.ok, status: res.status, data };
  }

  function fmtBytes(b) {
    const n = Number(b || 0);
    if (!n) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function fmtDate(iso) {
    if (!iso) return 'Never';
    try {
      return new Date(iso).toLocaleString('en-IN');
    } catch (_err) {
      return String(iso);
    }
  }

  async function loadStatus(silent = false) {
    csState.loading = true;
    try {
      const r = await api('/api/cloud-sync/status');
      if (r.ok && r.data.ok) {
        csState.config = r.data.config;
        csState.detectedFolders = r.data.detected_folders || [];
        csState.redirectUri = r.data.redirect_uri || '';
        csState.loaded = true;
      } else if (!silent && r.status === 403) {
        csState.config = null;
        csState.loaded = true;
      }
    } catch (err) {
      console.warn('[SimpleHR:cloud_sync_ui] Status fetch warning:', err?.message || err);
    } finally {
      csState.loading = false;
    }
  }

  // Listen for OAuth popup completion postMessage
  window.addEventListener('message', async (ev) => {
    if (ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || msg.type !== 'simplehr_google_oauth') return;
    if (msg.ok) {
      toast(`Google Drive connected (${msg.email || 'Google Account'})!`);
      await loadStatus(true);
      if (typeof window.render === 'function') window.render();
    } else {
      toast(msg.error || 'Google sign-in failed');
    }
  });

  function renderRemotePreviewBox(inspectData, label) {
    if (!inspectData) return '';
    if (!inspectData.exists || !inspectData.remote) {
      return `<div class="cs-remote-box"><span class="muted">No encrypted vault found in ${escHtml(label)} yet. Click <strong>Push</strong> to create the first encrypted snapshot.</span></div>`;
    }
    const rm = inspectData.remote;
    const hasConflict = inspectData.conflict?.conflict || inspectData.pull_conflict?.conflict;
    return `
      <div class="cs-remote-box ${hasConflict ? 'is-warn' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>Remote Vault: ${escHtml(rm.company_name || 'Simple HR')}</strong>
          <span class="badge ${hasConflict ? 'badge-warn' : 'badge-pass'}">Rev ${rm.sync_revision || 0} · ${fmtBytes(rm.vault_bytes)}</span>
        </div>
        <div class="cs-remote-meta">
          From <strong>${escHtml(rm.device_name || 'Unknown')}</strong> · ${rm.employees_count || 0} staff · Updated ${escHtml(fmtDate(rm.created_at))}
        </div>
        ${inspectData.conflict?.conflict ? `<div class="cs-conflict-note">${escHtml(inspectData.conflict.reason)}</div>` : ''}
      </div>
    `;
  }

  function renderTab() {
    const userRole = window.HRMS_V2?.v2State?.user?.role || '';
    if (userRole && userRole !== 'super_admin') {
      return `
        <div class="card" style="margin-top:14px">
          <h2>Cloud Sync (Google Drive &amp; Encrypted Sync Folder)</h2>
          <p class="sub">Cloud Sync &amp; Vault Restore requires the <strong>Super Admin</strong> role (<code>manage_backups</code> permission).</p>
        </div>
      `;
    }

    if (!csState.loaded && csState.loading) {
      return `<div class="card" style="margin-top:14px;padding:24px;text-align:center;color:var(--muted)">Loading Cloud Sync status…</div>`;
    }

    const cfg = csState.config || {
      device_name: 'This Workstation',
      local_revision: 0,
      last_synced_revision: 0,
      last_synced_at: null,
      last_synced_provider: null,
      has_saved_passphrase: false,
      folder_sync: { enabled: false, folder_path: '', auto_sync_on_save: false },
      google_drive: { client_id: '', has_client_secret: false, connected: false, account_email: '', account_name: '', auto_sync_on_save: false },
      history: []
    };
    const gd = cfg.google_drive || {};
    const fsCfg = cfg.folder_sync || {};
    const pendingChanges = Math.max(0, Number(cfg.local_revision || 0) - Number(cfg.last_synced_revision || 0));
    const busy = Boolean(csState.busyAction);
    const defaultRedirect = `${window.location.origin}/api/cloud-sync/google/callback`;

    return `
      <div class="cs-wrap" style="margin-top:14px;display:grid;gap:14px">
        <div class="card cs-hero-card">
          <div class="toolbar" style="margin-bottom:12px">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h2 style="margin:0">Unified Cloud Sync — Google Drive &amp; Encrypted Sync Folder</h2>
                <span class="badge badge-pass">AES-256-GCM + scrypt</span>
                <span class="badge badge-info">Zero-Knowledge Vault</span>
              </div>
              <p class="sub" style="margin:4px 0 0">Every company, employee, payroll ledger, PII key, and audit log is encrypted on your device before syncing to Google Drive or your cloud folder.</p>
            </div>
            <button type="button" class="btn btn-sm" id="btn-cs-refresh" ${busy ? 'disabled' : ''}>Refresh Status</button>
          </div>

          <div class="summary-strip" style="margin:0">
            <div>
              <div class="summary-item-label">Vault Encryption</div>
              <div class="summary-item-val" style="color:${cfg.has_saved_passphrase ? '#0f766e' : 'var(--warn-ink)'}">${cfg.has_saved_passphrase ? 'Ready (AES-256)' : 'Passphrase Needed'}</div>
            </div>
            <div>
              <div class="summary-item-label">Google Drive Login</div>
              <div class="summary-item-val" style="color:${gd.connected ? '#0f766e' : 'var(--muted)'}">${gd.connected ? 'Connected' : 'Not Connected'}</div>
            </div>
            <div>
              <div class="summary-item-label">Sync Folder</div>
              <div class="summary-item-val" style="color:${fsCfg.enabled ? '#0f766e' : 'var(--muted)'}">${fsCfg.enabled ? 'Configured' : 'Not Set'}</div>
            </div>
            <div>
              <div class="summary-item-label">Sync Revision</div>
              <div class="summary-item-val mono">Rev ${cfg.last_synced_revision || 0}${pendingChanges > 0 ? ` (+${pendingChanges} local)` : ''}</div>
            </div>
            <div>
              <div class="summary-item-label">Last Synced</div>
              <div class="summary-item-val" style="font-size:13px">${escHtml(fmtDate(cfg.last_synced_at))}</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="toolbar" style="margin-bottom:10px">
            <div>
              <h3 style="margin:0">Step 1 — Vault Encryption Passphrase &amp; Device Identity</h3>
              <p class="sub" style="margin:2px 0 0">Use the same passphrase on all your office computers so they can decrypt each other's synced vault. Stored locally encrypted inside <code>data/cloud_sync_config.json</code>.</p>
            </div>
            <span class="badge ${cfg.has_saved_passphrase ? 'badge-pass' : 'badge-warn'}">${cfg.has_saved_passphrase ? 'Passphrase Saved' : 'Required Before Sync'}</span>
          </div>
          <form id="cs-vault-form" class="cs-inline-form">
            <div class="field">
              <label for="cs-device-name">This Computer Name</label>
              <input id="cs-device-name" name="device_name" value="${escHtml(cfg.device_name || '')}" placeholder="e.g. Office MacBook Air" />
            </div>
            <div class="field">
              <label for="cs-passphrase">Sync Encryption Passphrase (min 6 chars)</label>
              <input id="cs-passphrase" name="passphrase" type="password" autocomplete="new-password" placeholder="${cfg.has_saved_passphrase ? '•••••••• (leave blank to keep saved)' : 'Enter strong company sync passphrase'}" />
            </div>
            <div class="field" style="align-self:end">
              <button type="submit" class="btn btn-primary btn-sm" id="btn-cs-save-vault" ${busy ? 'disabled' : ''}>Save Vault Settings</button>
            </div>
          </form>
        </div>

        <div class="grid-2" style="align-items:start">
          <div class="card cs-provider-card">
            <div class="toolbar" style="margin-bottom:10px">
              <div>
                <h3 style="margin:0">Option 1 — Direct Google Drive Login (In-App)</h3>
                <p class="sub" style="margin:2px 0 0">Sign in with Google directly inside Simple HR using OAuth 2.0 PKCE. Uses narrow <code>drive.file</code> scope (only accesses its own <code>Simple HR Sync</code> folder).</p>
              </div>
              <span class="badge ${gd.connected ? 'badge-pass' : 'badge-info'}">${gd.connected ? 'Connected' : 'OAuth 2.0 PKCE'}</span>
            </div>

            ${gd.connected ? `
              <div class="cs-connected-banner">
                <div>
                  <div style="font-weight:700;font-size:13.5px">${escHtml(gd.account_name || 'Google Account')}</div>
                  <div style="font-size:12px;color:var(--muted)">${escHtml(gd.account_email || '')} · Folder: <code>${escHtml(gd.folder_name || 'Simple HR Sync')}</code></div>
                </div>
                <button type="button" class="btn btn-danger btn-sm" id="btn-cs-google-disconnect" ${busy ? 'disabled' : ''}>Disconnect</button>
              </div>

              <div class="cs-actions-row">
                <button type="button" class="btn btn-primary btn-sm" id="btn-cs-google-push" ${busy ? 'disabled' : ''}>${csState.busyAction === 'google_push' ? 'Uploading…' : '↑ Push Encrypted Vault to Drive'}</button>
                <button type="button" class="btn btn-sm" id="btn-cs-google-pull" ${busy ? 'disabled' : ''}>${csState.busyAction === 'google_pull' ? 'Restoring…' : '↓ Pull &amp; Restore from Drive'}</button>
                <button type="button" class="btn btn-sm" id="btn-cs-google-inspect" ${busy ? 'disabled' : ''}>Check Remote Vault</button>
              </div>

              <label class="cs-toggle-row">
                <input type="checkbox" id="cs-google-autosync" ${gd.auto_sync_on_save ? 'checked' : ''} />
                <span>Auto-sync to Google Drive after saving payroll/employee changes</span>
              </label>

              ${renderRemotePreviewBox(csState.driveInspect, 'Google Drive')}
            ` : `
              <details class="cs-setup-guide" ${!gd.client_id ? 'open' : ''}>
                <summary>One-Time Google Cloud Setup (2 minutes, Free)</summary>
                <ol class="cs-steps">
                  <li>Open <strong>Google Cloud Console</strong> → create a project (e.g. <code>Simple HR Sync</code>) and enable <strong>Google Drive API</strong>.</li>
                  <li>Go to <strong>Google Auth Platform / OAuth consent screen</strong> → choose <em>External</em> → add your Gmail under <em>Test Users</em>.</li>
                  <li>Go to <strong>Credentials → Create Credentials → OAuth Client ID → Desktop app</strong>.</li>
                  <li>Paste your <strong>Client ID</strong> (and optional Client Secret) below, click <strong>Save Credentials</strong>, then click <strong>Sign in with Google</strong>.</li>
                </ol>
                <div class="cs-redirect-row">
                  <span>Loopback Redirect URI:</span>
                  <code>${escHtml(csState.redirectUri || defaultRedirect)}</code>
                </div>
              </details>

              <form id="cs-google-cred-form" style="display:grid;gap:10px;margin-top:10px">
                <div class="field">
                  <label for="cs-google-client-id">Google OAuth Client ID (Desktop App)</label>
                  <input id="cs-google-client-id" name="client_id" value="${escHtml(gd.client_id || '')}" placeholder="Paste Desktop App OAuth Client ID" />
                </div>
                <div class="field">
                  <label for="cs-google-client-secret">Client Secret (Optional for PKCE Desktop Client)</label>
                  <input id="cs-google-client-secret" name="client_secret" type="password" placeholder="${gd.has_client_secret ? '•••••••• (saved encrypted)' : 'Optional OAuth Client Secret'}" />
                </div>
                <div class="cs-actions-row">
                  <button type="submit" class="btn btn-sm" id="btn-cs-save-google-cred" ${busy ? 'disabled' : ''}>Save Credentials</button>
                  <button type="button" class="btn btn-primary btn-sm cs-google-btn" id="btn-cs-google-signin" ${busy ? 'disabled' : ''}>Sign in with Google</button>
                </div>
              </form>
            `}
          </div>

          <div class="card cs-provider-card">
            <div class="toolbar" style="margin-bottom:10px">
              <div>
                <h3 style="margin:0">Option 2 — Zero-Config Encrypted Sync Folder</h3>
                <p class="sub" style="margin:2px 0 0">Recommended for offline reliability. Point to your local Google Drive for Desktop, OneDrive, iCloud Drive, or Dropbox folder — zero API keys needed.</p>
              </div>
              <span class="badge ${fsCfg.enabled ? 'badge-pass' : 'badge-info'}">${fsCfg.enabled ? 'Active' : 'Zero-Config'}</span>
            </div>

            ${csState.detectedFolders.length > 0 ? `
              <div class="cs-detected-wrap">
                <div class="cs-detected-label">Detected Cloud Drive Folders on This Computer:</div>
                <div class="cs-chip-list">
                  ${csState.detectedFolders.map((f, idx) => `
                    <button type="button" class="saved-view-chip" data-cs-pick-folder="${idx}" title="${escHtml(f.suggested_path)}">
                      ${escHtml(f.provider)}${f.vault_exists ? ' (Vault Found ✓)' : ''}
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : `
              <div style="font-size:12px;color:var(--muted);margin-bottom:10px">No local cloud drive client auto-detected. Install Google Drive for Desktop / OneDrive or enter any shared folder path below.</div>
            `}

            <form id="cs-folder-form" style="display:grid;gap:10px">
              <div class="field">
                <label for="cs-folder-path">Encrypted Sync Folder Path</label>
                <input id="cs-folder-path" name="folder_path" value="${escHtml(fsCfg.folder_path || '')}" placeholder="Path to Google Drive / OneDrive / iCloud sync folder" />
              </div>
              <div class="cs-actions-row">
                <button type="submit" class="btn btn-sm" id="btn-cs-save-folder" ${busy ? 'disabled' : ''}>Save Folder Path</button>
                <button type="button" class="btn btn-primary btn-sm" id="btn-cs-folder-push" ${busy ? 'disabled' : ''}>${csState.busyAction === 'folder_push' ? 'Syncing…' : '↑ Push to Folder'}</button>
                <button type="button" class="btn btn-sm" id="btn-cs-folder-pull" ${busy ? 'disabled' : ''}>${csState.busyAction === 'folder_pull' ? 'Restoring…' : '↓ Pull &amp; Restore'}</button>
                <button type="button" class="btn btn-sm" id="btn-cs-folder-inspect" ${busy ? 'disabled' : ''}>Inspect Vault</button>
              </div>
            </form>

            <label class="cs-toggle-row">
              <input type="checkbox" id="cs-folder-autosync" ${fsCfg.auto_sync_on_save ? 'checked' : ''} />
              <span>Auto-sync encrypted vault to this folder after every save</span>
            </label>

            ${renderRemotePreviewBox(csState.folderInspect, 'Sync Folder')}
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 8px">Cloud Sync Activity History (${(cfg.history || []).length})</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Time</th><th>Provider</th><th>Action</th><th>Rev</th><th>Size</th><th>Details</th></tr>
              </thead>
              <tbody>
                ${(cfg.history || []).length === 0
                  ? '<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--muted)">No cloud sync events yet. Set your vault passphrase and push your first encrypted snapshot above.</td></tr>'
                  : (cfg.history || []).map((h) => `
                    <tr>
                      <td class="mono">${escHtml(fmtDate(h.at))}</td>
                      <td><span class="badge badge-info">${escHtml(h.provider === 'google_drive' ? 'Google Drive' : 'Sync Folder')}</span></td>
                      <td><span class="badge ${h.status === 'success' ? 'badge-pass' : 'badge-warn'}">${escHtml(String(h.direction || '').toUpperCase())}</span></td>
                      <td class="mono">${h.revision ? `v${h.revision}` : '—'}</td>
                      <td class="mono">${fmtBytes(h.bytes)}</td>
                      <td style="font-size:12px;color:var(--ink-2)">${escHtml(h.detail || '')}</td>
                    </tr>
                  `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  async function runPushOrPull(endpoint, actionKey, label, extraBody = {}) {
    csState.busyAction = actionKey;
    if (typeof window.render === 'function') window.render();
    try {
      const r = await api(endpoint, { method: 'POST', body: extraBody });
      if (r.status === 409 && r.data?.conflict) {
        const proceed = await window.uiConfirm(
          `${r.data.error}\n\nDo you want to continue anyway?`,
          {
            title: 'Sync Conflict Detected',
            confirmText: actionKey.includes('push') ? 'Overwrite Remote Vault' : 'Pull & Replace Local Data',
            danger: true
          }
        );
        if (!proceed) return;
        const r2 = await api(endpoint, { method: 'POST', body: { ...extraBody, force: true } });
        if (!r2.ok || !r2.data.ok) return toast(r2.data.error || `${label} failed`);
        if (r2.data.csrfToken && window.HRMS_V2?.v2State) window.HRMS_V2.v2State.csrfToken = r2.data.csrfToken;
        if (r2.data.config) csState.config = r2.data.config;
        toast(`${label} completed (Rev ${r2.data.meta?.sync_revision || 'ok'})`);
        if (actionKey.includes('pull') && typeof window.HRMS_LOAD_STORE === 'function') {
          await window.HRMS_LOAD_STORE();
        }
        return;
      }
      if (!r.ok || !r.data.ok) {
        return toast(r.data.error || `${label} failed`);
      }
      if (r.data.csrfToken && window.HRMS_V2?.v2State) window.HRMS_V2.v2State.csrfToken = r.data.csrfToken;
      if (r.data.config) csState.config = r.data.config;
      toast(`${label} completed (Rev ${r.data.meta?.sync_revision || 'ok'})`);
      if (actionKey.includes('pull') && typeof window.HRMS_LOAD_STORE === 'function') {
        await window.HRMS_LOAD_STORE();
      }
    } catch (err) {
      toast(err.message || `${label} error`);
    } finally {
      csState.busyAction = '';
      if (typeof window.render === 'function') window.render();
    }
  }

  function bindEvents() {
    const refreshBtn = document.getElementById('btn-cs-refresh');
    if (refreshBtn) {
      refreshBtn.onclick = async () => {
        await loadStatus(true);
        toast('Cloud Sync status refreshed');
        if (typeof window.render === 'function') window.render();
      };
    }

    const vaultForm = document.getElementById('cs-vault-form');
    if (vaultForm) {
      vaultForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const devName = document.getElementById('cs-device-name')?.value?.trim() || '';
        const pp = document.getElementById('cs-passphrase')?.value || '';
        const payload = { device_name: devName };
        if (pp.trim()) payload.passphrase = pp.trim();
        const r = await api('/api/cloud-sync/settings', { method: 'POST', body: payload });
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Failed to save vault settings');
        csState.config = r.data.config;
        toast('Vault encryption settings saved');
        if (typeof window.render === 'function') window.render();
      };
    }

    const credForm = document.getElementById('cs-google-cred-form');
    if (credForm) {
      credForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const cid = document.getElementById('cs-google-client-id')?.value?.trim() || '';
        const csec = document.getElementById('cs-google-client-secret')?.value?.trim() || '';
        const gdPatch = { client_id: cid };
        if (csec) gdPatch.client_secret = csec;
        const r = await api('/api/cloud-sync/settings', { method: 'POST', body: { google_drive: gdPatch } });
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Failed to save Google credentials');
        csState.config = r.data.config;
        toast('Google OAuth credentials saved');
        if (typeof window.render === 'function') window.render();
      };
    }

    const signInBtn = document.getElementById('btn-cs-google-signin');
    if (signInBtn) {
      signInBtn.onclick = async () => {
        const cid = document.getElementById('cs-google-client-id')?.value?.trim() || '';
        const csec = document.getElementById('cs-google-client-secret')?.value?.trim() || '';
        if (cid) {
          const gdPatch = { client_id: cid };
          if (csec) gdPatch.client_secret = csec;
          await api('/api/cloud-sync/settings', { method: 'POST', body: { google_drive: gdPatch } });
        }
        const r = await api('/api/cloud-sync/google/auth-url', { method: 'POST', body: {} });
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Could not start Google Sign-In');
        const pop = window.open(r.data.auth_url, 'SimpleHRGoogleOAuth', 'width=520,height=660,noopener=no');
        if (!pop) {
          window.location.href = r.data.auth_url;
        }
      };
    }

    const discBtn = document.getElementById('btn-cs-google-disconnect');
    if (discBtn) {
      discBtn.onclick = async () => {
        const ok = await window.uiConfirm(
          'Disconnect this Google Drive account from Simple HR? Your local data and remote Drive vault file will remain untouched.',
          { title: 'Disconnect Google Drive', confirmText: 'Disconnect', danger: true }
        );
        if (!ok) return;
        const r = await api('/api/cloud-sync/google/disconnect', { method: 'POST', body: {} });
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Disconnect failed');
        csState.config = r.data.config;
        csState.driveInspect = null;
        toast('Google Drive disconnected');
        if (typeof window.render === 'function') window.render();
      };
    }

    const gdAuto = document.getElementById('cs-google-autosync');
    if (gdAuto) {
      gdAuto.onchange = async () => {
        const r = await api('/api/cloud-sync/settings', { method: 'POST', body: { google_drive: { auto_sync_on_save: gdAuto.checked } } });
        if (r.ok && r.data.ok) {
          csState.config = r.data.config;
          toast(gdAuto.checked ? 'Auto-sync to Google Drive enabled' : 'Auto-sync to Google Drive paused');
        }
      };
    }

    const gdInspect = document.getElementById('btn-cs-google-inspect');
    if (gdInspect) {
      gdInspect.onclick = async () => {
        const r = await api('/api/cloud-sync/google/inspect');
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Could not inspect Google Drive');
        csState.driveInspect = r.data;
        toast(r.data.exists ? `Found Drive vault (Rev ${r.data.remote?.sync_revision || 0})` : 'No vault file on Google Drive yet');
        if (typeof window.render === 'function') window.render();
      };
    }

    const gdPush = document.getElementById('btn-cs-google-push');
    if (gdPush) {
      gdPush.onclick = () => runPushOrPull('/api/cloud-sync/google/push', 'google_push', 'Google Drive Push');
    }

    const gdPull = document.getElementById('btn-cs-google-pull');
    if (gdPull) {
      gdPull.onclick = async () => {
        const ok = await window.uiConfirm(
          'Pull the encrypted vault from Google Drive and restore it on this device? An automatic pre-restore safety backup will be saved in data/backups/ first.',
          { title: 'Pull & Restore from Google Drive', confirmText: 'Pull & Restore', danger: true }
        );
        if (!ok) return;
        await runPushOrPull('/api/cloud-sync/google/pull', 'google_pull', 'Google Drive Pull');
      };
    }

    // Folder Sync controls
    document.querySelectorAll('[data-cs-pick-folder]').forEach((btn) => {
      btn.onclick = () => {
        const item = csState.detectedFolders[Number(btn.dataset.csPickFolder)];
        const inp = document.getElementById('cs-folder-path');
        if (item && inp) {
          inp.value = item.suggested_path;
          toast(`Selected ${item.provider} — click Save Folder Path or Push`);
        }
      };
    });

    const folderForm = document.getElementById('cs-folder-form');
    if (folderForm) {
      folderForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const fp = document.getElementById('cs-folder-path')?.value?.trim() || '';
        const r = await api('/api/cloud-sync/settings', { method: 'POST', body: { folder_sync: { folder_path: fp, enabled: Boolean(fp) } } });
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Failed to save sync folder');
        csState.config = r.data.config;
        toast(fp ? 'Sync folder path saved' : 'Sync folder cleared');
        if (typeof window.render === 'function') window.render();
      };
    }

    const fsAuto = document.getElementById('cs-folder-autosync');
    if (fsAuto) {
      fsAuto.onchange = async () => {
        const r = await api('/api/cloud-sync/settings', { method: 'POST', body: { folder_sync: { auto_sync_on_save: fsAuto.checked } } });
        if (r.ok && r.data.ok) {
          csState.config = r.data.config;
          toast(fsAuto.checked ? 'Auto-sync to folder enabled' : 'Auto-sync to folder paused');
        }
      };
    }

    const fsInspect = document.getElementById('btn-cs-folder-inspect');
    if (fsInspect) {
      fsInspect.onclick = async () => {
        const fp = document.getElementById('cs-folder-path')?.value?.trim() || '';
        const r = await api(`/api/cloud-sync/folder/inspect?folder_path=${encodeURIComponent(fp)}`);
        if (!r.ok || !r.data.ok) return toast(r.data.error || 'Could not inspect sync folder');
        csState.folderInspect = r.data;
        toast(r.data.exists ? `Found encrypted vault (Rev ${r.data.remote?.sync_revision || 0})` : 'No vault file in that folder yet');
        if (typeof window.render === 'function') window.render();
      };
    }

    const fsPush = document.getElementById('btn-cs-folder-push');
    if (fsPush) {
      fsPush.onclick = () => {
        const fp = document.getElementById('cs-folder-path')?.value?.trim() || '';
        runPushOrPull('/api/cloud-sync/folder/push', 'folder_push', 'Sync Folder Push', { folder_path: fp });
      };
    }

    const fsPull = document.getElementById('btn-cs-folder-pull');
    if (fsPull) {
      fsPull.onclick = async () => {
        const fp = document.getElementById('cs-folder-path')?.value?.trim() || '';
        const ok = await window.uiConfirm(
          'Pull the encrypted vault from this sync folder and restore it on this device? An automatic pre-restore safety backup will be saved in data/backups/ first.',
          { title: 'Pull & Restore from Sync Folder', confirmText: 'Pull & Restore', danger: true }
        );
        if (!ok) return;
        await runPushOrPull('/api/cloud-sync/folder/pull', 'folder_pull', 'Sync Folder Pull', { folder_path: fp });
      };
    }
  }

  return {
    loadStatus,
    renderTab,
    bindEvents
  };
})();
