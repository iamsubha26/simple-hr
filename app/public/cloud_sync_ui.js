/* ============================================================================
   Simple HR — Beginner-Friendly Google Drive & Cloud Sync UI
   Two easy paths:
     1) 1-Click Cloud Folder (Google Drive for Desktop / iCloud / OneDrive) — Zero setup
     2) Direct Google Sign-In (Browser OAuth) — Guided 3-step wizard + Auto-Find JSON
   Zero external libraries · Zero inline HTML handlers · Zero native dialogs
   ============================================================================ */
(function initCloudSyncUI() {
  const csState = {
    loading: false,
    busyAction: '',
    config: null,
    detectedFolders: [],
    redirectUri: '',
    showSetupWizard: false,
    showManualCreds: false,
    dragOverDropzone: false,
    lastMessage: '',
    lastMessageType: 'info'
  };

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function fmtDate(iso) {
    if (!iso) return 'Not synced yet';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function fmtBytes(bytes) {
    const n = Number(bytes || 0);
    if (!n) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function folderPathOf(d) {
    return String(d?.path || d?.suggested_path || '').trim();
  }

  function folderLabelOf(d) {
    return String(d?.label || d?.provider || 'Cloud Sync Folder').trim();
  }

  function getCsrfToken() {
    return window.HRMS_V2?.v2State?.csrfToken || '';
  }

  async function api(url, opts = {}) {
    const method = (opts.method || 'GET').toUpperCase();
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (method !== 'GET' && method !== 'HEAD') {
      headers['x-csrf-token'] = getCsrfToken();
    }
    const resp = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    let data = {};
    try {
      data = await resp.json();
    } catch (parseErr) {
      data = { ok: false, error: `Unexpected server response (${resp.status}): ${parseErr.message}` };
    }
    return { status: resp.status, ok: resp.ok, data };
  }

  function notify(msg, type = 'info') {
    csState.lastMessage = msg;
    csState.lastMessageType = type;
    if (typeof window.toast === 'function') {
      window.toast(msg, type === 'error' ? 'err' : type === 'success' ? 'ok' : 'info');
    } else if (typeof window.showToast === 'function') {
      window.showToast(msg, type === 'error');
    }
  }

  async function copyText(text, label = 'Copied') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        notify(`${label} copied to clipboard.`, 'success');
        return;
      }
    } catch (_err) {
      // Fallback below
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      notify(`${label} copied to clipboard.`, 'success');
    } catch (_err) {
      notify('Could not copy automatically — please select and copy the text.', 'error');
    } finally {
      ta.remove();
    }
  }

  async function loadStatus(silent = false) {
    if (!silent) {
      csState.loading = true;
      window.render?.();
    }
    try {
      const res = await api('/api/cloud-sync/status');
      if (res.ok && res.data.ok) {
        csState.config = res.data.config || null;
        csState.detectedFolders = Array.isArray(res.data.detected_folders) ? res.data.detected_folders : [];
        csState.redirectUri = res.data.redirect_uri || `${window.location.origin}/api/cloud-sync/google/callback`;
      } else if (!silent) {
        notify(res.data.error || 'Unable to load Cloud Sync status.', 'error');
      }
    } catch (err) {
      if (!silent) notify(err.message || 'Failed to load Cloud Sync status.', 'error');
    } finally {
      csState.loading = false;
      window.render?.();
    }
  }

  async function triggerGoogleSignIn() {
    csState.busyAction = 'google_auth';
    window.render?.();
    try {
      const res = await api('/api/cloud-sync/google/auth-url', { method: 'POST', body: {} });
      if (!res.ok || !res.data.ok || !res.data.auth_url) {
        notify(res.data.error || 'Could not start Google Sign-In.', 'error');
        return;
      }
      const popup = window.open(res.data.auth_url, 'simplehr_google_oauth', 'width=540,height=680,menubar=no,toolbar=no,status=no');
      if (!popup) {
        notify('Pop-up blocked by your browser. Please allow pop-ups for Simple HR and click Sign in with Google again.', 'error');
        return;
      }
      notify('Finish signing in inside the Google popup window…', 'info');
    } catch (err) {
      notify(err.message || 'Google Sign-In failed to start.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  window.addEventListener('message', async (ev) => {
    if (ev.origin !== window.location.origin) return;
    if (!ev.data || ev.data.type !== 'simplehr_google_oauth') return;
    if (ev.data.ok) {
      csState.showSetupWizard = false;
      notify(`Connected to Google Drive (${ev.data.email || 'Google Account'}). Auto-Sync is ON!`, 'success');
      await loadStatus(true);
      await runSmartGoogleSync(true);
    } else {
      notify(ev.data.error || 'Google Sign-In was cancelled.', 'error');
    }
  });

  async function runSmartGoogleSync(silentStart = false) {
    csState.busyAction = 'google_sync';
    window.render?.();
    try {
      const res = await api('/api/cloud-sync/google/sync', { method: 'POST', body: {} });
      if (res.status === 409 && res.data.conflict) {
        const remote = res.data.remote || {};
        const keepLocal = await window.uiConfirm?.({
          title: 'Sync Conflict — Choose Which Copy to Keep',
          message: `Google Drive has newer data from "${remote.device_name || 'another PC'}" (${fmtDate(remote.created_at)}), and this PC also has unsynced edits.`,
          confirmText: 'Keep This PC (Upload)',
          cancelText: 'Use Google Drive (Download)'
        });
        if (keepLocal) {
          const forced = await api('/api/cloud-sync/google/push', { method: 'POST', body: { force: true } });
          if (forced.ok && forced.data.ok) {
            csState.config = forced.data.config || csState.config;
            notify('Uploaded this PC to Google Drive.', 'success');
          } else {
            notify(forced.data.error || 'Upload failed.', 'error');
          }
        } else {
          const pulled = await api('/api/cloud-sync/google/pull', { method: 'POST', body: { force: true } });
          if (pulled.ok && pulled.data.ok) {
            csState.config = pulled.data.config || csState.config;
            notify('Downloaded latest company data from Google Drive. Reloading…', 'success');
            if (typeof window.boot === 'function') await window.boot();
          } else {
            notify(pulled.data.error || 'Download failed.', 'error');
          }
        }
        return;
      }
      if (res.ok && res.data.ok) {
        csState.config = res.data.config || csState.config;
        if (res.data.action === 'pulled' && typeof window.boot === 'function') {
          await window.boot();
        }
        notify(res.data.message || 'Synced with Google Drive.', 'success');
      } else if (!silentStart) {
        notify(res.data.error || 'Google Drive sync failed.', 'error');
      }
    } catch (err) {
      if (!silentStart) notify(err.message || 'Google Drive sync failed.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  async function runSmartFolderSync(folderPathOverride = '') {
    const fp = folderPathOverride || csState.config?.folder_sync?.folder_path || '';
    if (!fp) {
      notify('Please connect a Sync Folder first.', 'error');
      return;
    }
    csState.busyAction = 'folder_sync';
    window.render?.();
    try {
      const res = await api('/api/cloud-sync/folder/sync', { method: 'POST', body: { folder_path: fp } });
      if (res.status === 409 && res.data.conflict) {
        const remote = res.data.remote || {};
        const keepLocal = await window.uiConfirm?.({
          title: 'Sync Conflict — Choose Which Copy to Keep',
          message: `Your Sync Folder has newer data from "${remote.device_name || 'another PC'}" (${fmtDate(remote.created_at)}), and this PC also has unsynced edits.`,
          confirmText: 'Keep This PC (Upload)',
          cancelText: 'Use Folder Copy (Download)'
        });
        if (keepLocal) {
          const forced = await api('/api/cloud-sync/folder/push', { method: 'POST', body: { folder_path: fp, force: true } });
          if (forced.ok && forced.data.ok) {
            csState.config = forced.data.config || csState.config;
            notify('Uploaded this PC to your Sync Folder.', 'success');
          } else {
            notify(forced.data.error || 'Upload failed.', 'error');
          }
        } else {
          const pulled = await api('/api/cloud-sync/folder/pull', { method: 'POST', body: { folder_path: fp, force: true } });
          if (pulled.ok && pulled.data.ok) {
            csState.config = pulled.data.config || csState.config;
            notify('Downloaded latest company data from your Sync Folder. Reloading…', 'success');
            if (typeof window.boot === 'function') await window.boot();
          } else {
            notify(pulled.data.error || 'Download failed.', 'error');
          }
        }
        return;
      }
      if (res.ok && res.data.ok) {
        csState.config = res.data.config || csState.config;
        if (res.data.action === 'pulled' && typeof window.boot === 'function') {
          await window.boot();
        }
        notify(res.data.message || 'Synced with your Cloud Folder.', 'success');
      } else {
        notify(res.data.error || 'Folder sync failed.', 'error');
      }
    } catch (err) {
      notify(err.message || 'Folder sync failed.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  async function importCredentialsFile(file) {
    if (!file) return;
    csState.busyAction = 'import_cred';
    window.render?.();
    try {
      const text = await file.text();
      const res = await api('/api/cloud-sync/google/import-credentials', {
        method: 'POST',
        body: { credentials: text }
      });
      if (res.ok && res.data.ok) {
        csState.config = res.data.config || csState.config;
        csState.showSetupWizard = false;
        notify('Google key file connected! Opening Sign in with Google…', 'success');
        window.render?.();
        await triggerGoogleSignIn();
      } else {
        notify(res.data.error || 'That file does not look like a valid Google credentials JSON.', 'error');
      }
    } catch (err) {
      notify(err.message || 'Could not read that JSON file.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  async function autoFindCredentialsInDownloads() {
    csState.busyAction = 'scan_cred';
    window.render?.();
    try {
      const res = await api('/api/cloud-sync/google/scan-downloads', {
        method: 'POST',
        body: { auto_import: true }
      });
      if (res.ok && res.data.ok && res.data.imported) {
        csState.config = res.data.config || csState.config;
        csState.showSetupWizard = false;
        notify(`Found "${res.data.filename}" in ${res.data.dir_label}! Opening Sign in with Google…`, 'success');
        window.render?.();
        await triggerGoogleSignIn();
      } else if (res.ok && res.data.ok && !res.data.found) {
        notify('No Google key file found in Downloads or Desktop yet. Download the JSON in Step 1 first, then click again.', 'info');
      } else {
        notify(res.data.error || 'Could not scan Downloads folder.', 'error');
      }
    } catch (err) {
      notify(err.message || 'Could not scan Downloads folder.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  async function oneClickConnectFolder(folderPath, label) {
    if (!folderPath) {
      notify('Could not detect folder path. Please try Re-Scan Folders or enter a path in Advanced Options.', 'error');
      return;
    }
    csState.busyAction = 'folder_connect';
    window.render?.();
    try {
      const saveRes = await api('/api/cloud-sync/settings', {
        method: 'POST',
        body: { folder_sync: { folder_path: folderPath, enabled: true, auto_sync_on_save: true } }
      });
      if (!saveRes.ok || !saveRes.data.ok) {
        notify(saveRes.data.error || 'Could not connect sync folder.', 'error');
        return;
      }
      csState.config = saveRes.data.config || csState.config;
      const pushRes = await api('/api/cloud-sync/folder/push', { method: 'POST', body: { folder_path: folderPath } });
      if (pushRes.status === 409 && pushRes.data.conflict) {
        const pullIt = await window.uiConfirm?.({
          title: 'Existing Simple HR Backup Found',
          message: `Found existing Simple HR data in ${label || folderPath} from "${pushRes.data.remote?.device_name || 'another PC'}". Download it to this PC?`,
          confirmText: 'Download Backup to This PC',
          cancelText: 'Keep This PC & Overwrite Folder'
        });
        if (pullIt) {
          const p = await api('/api/cloud-sync/folder/pull', { method: 'POST', body: { folder_path: folderPath, force: true } });
          if (p.ok && p.data.ok) {
            csState.config = p.data.config || csState.config;
            notify(`Connected & restored from ${label || 'Cloud Folder'}!`, 'success');
            if (typeof window.boot === 'function') await window.boot();
          } else {
            notify(p.data.error || 'Download failed.', 'error');
          }
        } else {
          const f = await api('/api/cloud-sync/folder/push', { method: 'POST', body: { folder_path: folderPath, force: true } });
          if (f.ok && f.data.ok) {
            csState.config = f.data.config || csState.config;
            notify(`Connected & backed up to ${label || 'Cloud Folder'}! Auto-Sync is ON.`, 'success');
          } else {
            notify(f.data.error || 'Backup upload failed.', 'error');
          }
        }
      } else if (pushRes.ok && pushRes.data.ok) {
        csState.config = pushRes.data.config || csState.config;
        notify(`Connected to ${label || 'Cloud Folder'}! Auto-Sync is ON.`, 'success');
      } else {
        notify(pushRes.data.error || 'Initial folder sync failed.', 'error');
      }
    } catch (err) {
      notify(err.message || 'Folder connection failed.', 'error');
    } finally {
      csState.busyAction = '';
      window.render?.();
    }
  }

  function googleIconSvg() {
    return `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;
  }

  function renderTab() {
    const user = window.HRMS_V2?.v2State?.user;
    if (user && user.role !== 'super_admin') {
      return `
        <div class="card cs-simple-card" style="margin-top:14px">
          <h2>Google Drive Sync</h2>
          <p class="sub">Only the <strong>Super Admin</strong> can connect or sync company data to Google Drive.</p>
        </div>
      `;
    }

    if (csState.loading && !csState.config) {
      return `<div class="card cs-simple-card" style="margin-top:14px"><p class="sub">Loading Google Drive Sync…</p></div>`;
    }

    const cfg = csState.config || {
      device_name: 'This Computer',
      local_revision: 0,
      last_synced_revision: 0,
      last_synced_at: null,
      has_saved_passphrase: false,
      folder_sync: { enabled: false, folder_path: '', auto_sync_on_save: false },
      google_drive: { connected: false, is_ready: false, account_email: '', client_id: '', auto_sync_on_save: true },
      history: []
    };

    const g = cfg.google_drive || {};
    const f = cfg.folder_sync || {};
    const busy = Boolean(csState.busyAction);
    const unsyncedCount = Math.max(0, Number(cfg.local_revision || 0) - Number(cfg.last_synced_revision || 0));
    const isFolderConnected = Boolean(f.enabled && f.folder_path);
    const isGoogleConnected = Boolean(g.connected);
    const isAnyConnected = isGoogleConnected || isFolderConnected;
    const hasGDriveFolder = csState.detectedFolders.some((d) => /google/i.test(folderLabelOf(d)));

    return `
      <div class="cs-wrap">
        ${isAnyConnected ? `
          <!-- CONNECTED STATUS CARD -->
          <div class="card cs-simple-card">
            ${isGoogleConnected ? `
              <div class="cs-connected-banner">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="badge badge-pass">Google Drive Connected</span>
                    <strong style="font-size:15px">${esc(g.account_email || 'Google Account')}</strong>
                    <span class="badge ${unsyncedCount === 0 ? 'badge-pass' : 'badge-warn'}">${unsyncedCount === 0 ? 'All Changes Synced' : `${unsyncedCount} Unsynced Change${unsyncedCount === 1 ? '' : 's'}`}</span>
                  </div>
                  <div class="sub" style="margin-top:4px">
                    Encrypted folder: <code>Simple HR Sync</code> · Last synced: <strong>${esc(fmtDate(cfg.last_synced_at))}</strong>
                  </div>
                </div>
                <label class="cs-toggle-row">
                  <input type="checkbox" id="cs-google-autosync" ${g.auto_sync_on_save ? 'checked' : ''} />
                  <span>Auto-Sync on Save</span>
                </label>
              </div>
              <div class="cs-simple-actions">
                <button type="button" class="btn btn-primary" id="cs-google-smart-sync" ${busy ? 'disabled' : ''}>
                  ${csState.busyAction === 'google_sync' ? 'Syncing…' : 'Sync Now'}
                </button>
                <button type="button" class="btn btn-ghost" id="cs-google-disconnect" ${busy ? 'disabled' : ''}>Disconnect Google Account</button>
              </div>
            ` : ''}

            ${isFolderConnected ? `
              <div class="cs-connected-banner" style="${isGoogleConnected ? 'margin-top:14px' : ''}">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <span class="badge badge-pass">Cloud Folder Sync Active</span>
                    <span class="badge ${unsyncedCount === 0 ? 'badge-pass' : 'badge-warn'}">${unsyncedCount === 0 ? 'All Changes Synced' : `${unsyncedCount} Unsynced Change${unsyncedCount === 1 ? '' : 's'}`}</span>
                  </div>
                  <div class="sub" style="margin-top:4px">
                    Folder: <code class="mono">${esc(f.folder_path)}</code> · Last synced: <strong>${esc(fmtDate(cfg.last_synced_at))}</strong>
                  </div>
                </div>
                <label class="cs-toggle-row">
                  <input type="checkbox" id="cs-folder-autosync-top" ${f.auto_sync_on_save ? 'checked' : ''} />
                  <span>Auto-Sync on Save</span>
                </label>
              </div>
              <div class="cs-simple-actions">
                <button type="button" class="btn btn-primary" id="cs-folder-smart-sync" ${busy ? 'disabled' : ''}>
                  ${csState.busyAction === 'folder_sync' ? 'Syncing…' : 'Sync Now'}
                </button>
                <button type="button" class="btn btn-ghost" id="cs-folder-disconnect" ${busy ? 'disabled' : ''}>Disconnect Folder</button>
              </div>
            ` : ''}
          </div>
        ` : `
          <!-- BEGINNER-FRIENDLY 2-OPTION SETUP -->
          <div class="card cs-simple-card">
            <div class="cs-simple-hero" style="padding-bottom:6px">
              <div class="cs-simple-icon">${googleIconSvg()}</div>
              <h2 style="margin:0;font-size:20px">Back Up &amp; Sync with Google Drive</h2>
              <p class="sub" style="max-width:540px;margin:6px auto 0">
                Keep your entire payroll &amp; employee data automatically encrypted and synced across your Mac and Windows PCs. Pick the option that feels easiest:
              </p>
            </div>

            <div class="cs-method-grid">
              <!-- OPTION 1: EASIEST 1-CLICK CLOUD FOLDER -->
              <div class="cs-method-card cs-method-recommended">
                <div class="cs-method-head">
                  <span class="badge badge-pass">Easiest · 1-Click · No Setup</span>
                  <h3>Google Drive Desktop / Cloud Folder</h3>
                  <p class="sub">Uses the Google Drive (or iCloud / OneDrive) app already on your computer. No developer console or keys needed.</p>
                </div>

                ${csState.detectedFolders.length ? `
                  <div class="cs-detected-list">
                    ${csState.detectedFolders.map((d) => {
                      const fp = folderPathOf(d);
                      const lbl = folderLabelOf(d);
                      return `
                        <button type="button" class="btn ${/google/i.test(lbl) ? 'btn-primary' : ''} cs-folder-connect-btn" data-connect-path="${esc(fp)}" data-connect-label="${esc(lbl)}" ${busy ? 'disabled' : ''}>
                          <span>${csState.busyAction === 'folder_connect' ? 'Connecting…' : `Connect ${esc(lbl)}`}</span>
                          ${d.vault_exists ? '<span class="badge badge-pass" style="margin-left:auto">Existing Backup Found</span>' : '<span style="margin-left:auto;opacity:0.8">1-Click →</span>'}
                        </button>
                      `;
                    }).join('')}
                  </div>
                ` : `
                  <div class="cs-empty-folder-tip">
                    <strong>No cloud drive folder detected yet.</strong>
                    <p class="sub" style="margin:4px 0 10px">Install the free <strong>Google Drive for Desktop</strong> app, sign in once, then click Re-Scan below.</p>
                  </div>
                `}

                <div class="cs-method-footer">
                  ${!hasGDriveFolder ? `
                    <a class="btn btn-sm" href="https://www.google.com/drive/download/" target="_blank" rel="noopener noreferrer">Get Google Drive for Desktop ↗</a>
                  ` : ''}
                  <button type="button" class="btn btn-sm btn-ghost" id="cs-rescan-folders" ${busy ? 'disabled' : ''}>Re-Scan Folders</button>
                </div>
              </div>

              <!-- OPTION 2: DIRECT GOOGLE SIGN-IN -->
              <div class="cs-method-card">
                <div class="cs-method-head">
                  <span class="badge badge-info">Direct Browser Login</span>
                  <h3>Sign in with Google Account</h3>
                  <p class="sub">Sync directly to Google Drive in your browser without installing any desktop app.</p>
                </div>

                <div class="cs-method-body">
                  ${g.is_ready ? `
                    <button type="button" class="btn btn-primary cs-google-btn cs-google-btn-lg" id="cs-google-signin" ${busy ? 'disabled' : ''} style="width:100%">
                      ${googleIconSvg()}
                      <span>${csState.busyAction === 'google_auth' ? 'Opening Google…' : 'Sign in with Google'}</span>
                    </button>
                    <p class="sub" style="margin:10px 0 0;font-size:12px">Google app key is ready — just click above to sign in.</p>
                  ` : `
                    <button type="button" class="btn btn-primary cs-google-btn cs-google-btn-lg" id="cs-google-signin-setup" ${busy ? 'disabled' : ''} style="width:100%">
                      ${googleIconSvg()}
                      <span>${csState.showSetupWizard ? 'Hide Setup Steps' : 'Set Up Google Login (3 Easy Steps)'}</span>
                    </button>
                    <p class="sub" style="margin:10px 0 0;font-size:12px">One-time 60-second setup because Simple HR is 100% private with no middleman server.</p>
                  `}
                </div>
              </div>
            </div>

            ${!g.is_ready && csState.showSetupWizard ? `
              <!-- 3-STEP BEGINNER WIZARD -->
              <div class="cs-wizard-box">
                <div class="cs-wizard-title">3 Easy Steps to Connect Direct Google Login (One-Time Only)</div>

                <div class="cs-wizard-step">
                  <div class="cs-step-num">1</div>
                  <div class="cs-step-body">
                    <div class="cs-step-heading">Download your free Google Desktop Key file</div>
                    <p class="sub" style="margin:2px 0 8px">
                      Open Google Cloud Credentials → click <strong>+ Create Credentials</strong> → <strong>OAuth client ID</strong> → choose <strong>Desktop app</strong> → click <strong>Create</strong> → click <strong>Download JSON</strong>.
                    </p>
                    <div class="cs-actions-row">
                      <a class="btn btn-sm btn-primary" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Open Google Cloud Credentials ↗</a>
                      <button type="button" class="btn btn-sm btn-ghost" id="cs-copy-redirect">Copy Redirect URI</button>
                    </div>
                  </div>
                </div>

                <div class="cs-wizard-step">
                  <div class="cs-step-num">2</div>
                  <div class="cs-step-body">
                    <div class="cs-step-heading">Import the downloaded file in 1 click</div>
                    <div class="cs-actions-row" style="margin-top:6px">
                      <button type="button" class="btn btn-primary btn-sm" id="cs-auto-find-cred" ${busy ? 'disabled' : ''}>
                        ${csState.busyAction === 'scan_cred' ? 'Searching Downloads…' : 'Auto-Find Downloaded Key File'}
                      </button>
                      <label class="btn btn-sm" for="cs-cred-file-input" style="cursor:pointer">
                        ${csState.busyAction === 'import_cred' ? 'Importing…' : 'Choose JSON File…'}
                      </label>
                      <input type="file" id="cs-cred-file-input" accept=".json,application/json" style="display:none" />
                    </div>
                    <div id="cs-cred-dropzone" class="cs-dropzone ${csState.dragOverDropzone ? 'drag-over' : ''}">
                      Or drag &amp; drop your <code>client_secret_….json</code> / <code>credentials.json</code> file right here
                    </div>
                    <div style="margin-top:8px">
                      <button type="button" class="btn btn-sm btn-ghost" id="cs-toggle-manual-creds">
                        ${csState.showManualCreds ? 'Hide Manual Client ID Fields' : 'Or paste Client ID manually'}
                      </button>
                    </div>
                    ${csState.showManualCreds ? `
                      <form id="cs-google-cred-form" class="cs-inline-creds" style="margin-top:8px">
                        <input type="text" id="cs-google-client-id" class="input" value="${esc(g.client_id || '')}" placeholder="Google Client ID (….apps.googleusercontent.com)" />
                        <input type="password" id="cs-google-client-secret" class="input" placeholder="Client Secret (optional)" />
                        <button type="submit" class="btn btn-sm btn-primary" ${busy ? 'disabled' : ''}>Save &amp; Sign In</button>
                      </form>
                    ` : ''}
                  </div>
                </div>

                <div class="cs-wizard-step">
                  <div class="cs-step-num">3</div>
                  <div class="cs-step-body">
                    <div class="cs-step-heading">Sign in &amp; forget it</div>
                    <p class="sub" style="margin:2px 0 0">
                      As soon as the file is imported, Google Sign-In opens automatically, turns <strong>Auto-Sync ON</strong>, and saves your encrypted payroll backup to <code>Simple HR Sync</code>.
                    </p>
                  </div>
                </div>
              </div>
            ` : ''}
          </div>
        `}

        <!-- COLLAPSED ADVANCED OPTIONS -->
        <details class="card cs-advanced">
          <summary class="cs-advanced-summary">
            <span>Advanced Options (Custom Folder Path, Lock Password &amp; Sync History)</span>
            <span class="badge badge-info">${(cfg.history || []).length} events</span>
          </summary>

          <div class="cs-advanced-body">
            <!-- Custom Sync Folder -->
            <div class="cs-adv-section">
              <h3 style="margin:0 0 6px;font-size:14px">Custom Sync Folder (Google Drive Desktop / OneDrive / iCloud / Dropbox / USB)</h3>
              ${csState.detectedFolders.length ? `
                <div class="cs-chip-list" style="margin-bottom:8px">
                  ${csState.detectedFolders.map((d) => `
                    <button type="button" class="btn btn-sm cs-pick-folder" data-path="${esc(folderPathOf(d))}">${esc(folderLabelOf(d))}</button>
                  `).join('')}
                </div>
              ` : ''}
              <form id="cs-folder-form" class="cs-actions-row">
                <input type="text" id="cs-folder-path" class="input" style="flex:1;min-width:220px" value="${esc(f.folder_path || '')}" placeholder="Folder path (e.g. Google Drive/Simple HR Sync)" />
                <button type="submit" class="btn btn-sm" ${busy ? 'disabled' : ''}>Save Folder</button>
                <button type="button" class="btn btn-sm btn-primary" id="cs-folder-push" ${busy || !f.folder_path ? 'disabled' : ''}>Force Push</button>
                <button type="button" class="btn btn-sm" id="cs-folder-pull" ${busy || !f.folder_path ? 'disabled' : ''}>Force Pull</button>
              </form>
              <label class="cs-toggle-row" style="margin-top:8px">
                <input type="checkbox" id="cs-folder-autosync" ${f.auto_sync_on_save ? 'checked' : ''} ${!f.folder_path ? 'disabled' : ''} />
                <span>Auto-sync to folder on save</span>
              </label>
            </div>

            <!-- Optional Custom Encryption Passphrase & Device Name -->
            <div class="cs-adv-section">
              <h3 style="margin:0 0 6px;font-size:14px">Encryption &amp; Device Name (Optional)</h3>
              <p class="sub" style="margin:0 0 8px">
                Your data is already encrypted automatically with <strong>AES-256-GCM</strong>. Set a custom password below only if you want an extra lock password.
              </p>
              <form id="cs-vault-form" class="cs-actions-row">
                <input type="text" id="cs-device-name" class="input" style="flex:1;min-width:160px" value="${esc(cfg.device_name || '')}" placeholder="Device Name (e.g. Office Mac)" />
                <input type="password" id="cs-passphrase" class="input" style="flex:1;min-width:180px" placeholder="${cfg.has_saved_passphrase ? 'Custom password set (leave blank to keep)' : 'Optional custom vault password'}" />
                <button type="submit" class="btn btn-sm" ${busy ? 'disabled' : ''}>Save</button>
              </form>
            </div>

            ${isGoogleConnected ? `
              <div class="cs-adv-section">
                <h3 style="margin:0 0 6px;font-size:14px">Manual Google Drive Controls</h3>
                <div class="cs-actions-row">
                  <button type="button" class="btn btn-sm" id="cs-google-push" ${busy ? 'disabled' : ''}>Force Push to Drive</button>
                  <button type="button" class="btn btn-sm" id="cs-google-pull" ${busy ? 'disabled' : ''}>Force Pull from Drive</button>
                </div>
              </div>
            ` : ''}

            <!-- Sync History -->
            <div class="cs-adv-section">
              <h3 style="margin:0 0 6px;font-size:14px">Recent Sync History</h3>
              ${(cfg.history || []).length === 0 ? `
                <p class="sub" style="margin:0">No sync events yet.</p>
              ` : `
                <div class="table-wrap">
                  <table>
                    <thead><tr><th>Time</th><th>Provider</th><th>Action</th><th>Device</th><th>Size</th></tr></thead>
                    <tbody>
                      ${(cfg.history || []).slice(0, 12).map((h) => `
                        <tr>
                          <td class="mono">${esc(fmtDate(h.ts))}</td>
                          <td><span class="badge badge-info">${esc(h.provider === 'google_drive' ? 'Google Drive' : 'Sync Folder')}</span></td>
                          <td><span class="badge ${h.status === 'ok' ? 'badge-pass' : 'badge-warn'}">${esc(h.action || '')}</span></td>
                          <td>${esc(h.device_name || '-')}</td>
                          <td class="mono">${esc(fmtBytes(h.bytes))}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              `}
            </div>
          </div>
        </details>
      </div>
    `;
  }

  function bindEvents() {
    const signInBtn = document.getElementById('cs-google-signin');
    if (signInBtn) {
      signInBtn.onclick = () => triggerGoogleSignIn();
    }

    const setupBtn = document.getElementById('cs-google-signin-setup');
    if (setupBtn) {
      setupBtn.onclick = () => {
        csState.showSetupWizard = !csState.showSetupWizard;
        window.render?.();
      };
    }

    const rescanBtn = document.getElementById('cs-rescan-folders');
    if (rescanBtn) {
      rescanBtn.onclick = async () => {
        await loadStatus(false);
        notify(`Found ${csState.detectedFolders.length} cloud folder(s) on this computer.`, 'info');
      };
    }

    document.querySelectorAll('.cs-folder-connect-btn').forEach((btn) => {
      btn.onclick = () => oneClickConnectFolder(btn.dataset.connectPath || '', btn.dataset.connectLabel || '');
    });

    const copyRedirectBtn = document.getElementById('cs-copy-redirect');
    if (copyRedirectBtn) {
      copyRedirectBtn.onclick = () => copyText(csState.redirectUri, 'Redirect URI');
    }

    const autoFindBtn = document.getElementById('cs-auto-find-cred');
    if (autoFindBtn) {
      autoFindBtn.onclick = () => autoFindCredentialsInDownloads();
    }

    const credFileInput = document.getElementById('cs-cred-file-input');
    if (credFileInput) {
      credFileInput.onchange = (e) => {
        const file = e.target.files?.[0];
        if (file) importCredentialsFile(file);
      };
    }

    const dropzone = document.getElementById('cs-cred-dropzone');
    if (dropzone) {
      dropzone.ondragover = (e) => {
        e.preventDefault();
        if (!csState.dragOverDropzone) {
          csState.dragOverDropzone = true;
          dropzone.classList.add('drag-over');
        }
      };
      dropzone.ondragleave = () => {
        csState.dragOverDropzone = false;
        dropzone.classList.remove('drag-over');
      };
      dropzone.ondrop = (e) => {
        e.preventDefault();
        csState.dragOverDropzone = false;
        dropzone.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        if (file) importCredentialsFile(file);
      };
    }

    const toggleManualBtn = document.getElementById('cs-toggle-manual-creds');
    if (toggleManualBtn) {
      toggleManualBtn.onclick = () => {
        csState.showManualCreds = !csState.showManualCreds;
        window.render?.();
      };
    }

    const googleCredForm = document.getElementById('cs-google-cred-form');
    if (googleCredForm) {
      googleCredForm.onsubmit = async (e) => {
        e.preventDefault();
        const clientId = document.getElementById('cs-google-client-id')?.value.trim() || '';
        const clientSecret = document.getElementById('cs-google-client-secret')?.value.trim() || '';
        if (!clientId) {
          notify('Please paste your Google Client ID or upload the JSON file.', 'error');
          return;
        }
        const patch = { google_drive: { client_id: clientId } };
        if (clientSecret) patch.google_drive.client_secret = clientSecret;
        const res = await api('/api/cloud-sync/settings', { method: 'POST', body: patch });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          csState.showSetupWizard = false;
          window.render?.();
          await triggerGoogleSignIn();
        } else {
          notify(res.data.error || 'Could not save Google Client ID.', 'error');
        }
      };
    }

    const smartSyncBtn = document.getElementById('cs-google-smart-sync');
    if (smartSyncBtn) {
      smartSyncBtn.onclick = () => runSmartGoogleSync(false);
    }

    const folderSmartSyncBtn = document.getElementById('cs-folder-smart-sync');
    if (folderSmartSyncBtn) {
      folderSmartSyncBtn.onclick = () => runSmartFolderSync();
    }

    const googleAuto = document.getElementById('cs-google-autosync');
    if (googleAuto) {
      googleAuto.onchange = async (e) => {
        const res = await api('/api/cloud-sync/settings', {
          method: 'POST',
          body: { google_drive: { auto_sync_on_save: Boolean(e.target.checked) } }
        });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify(e.target.checked ? 'Google Drive Auto-Sync is ON.' : 'Google Drive Auto-Sync is OFF.', 'info');
        }
      };
    }

    const googleDisconnect = document.getElementById('cs-google-disconnect');
    if (googleDisconnect) {
      googleDisconnect.onclick = async () => {
        const ok = await window.uiConfirm?.({
          title: 'Disconnect Google Drive?',
          message: 'Your local data and existing Google Drive backup stay completely safe. You can reconnect anytime in 1 click.',
          confirmText: 'Disconnect',
          cancelText: 'Cancel'
        });
        if (!ok) return;
        const res = await api('/api/cloud-sync/google/disconnect', { method: 'POST', body: {} });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Disconnected from Google Drive.', 'info');
          window.render?.();
        } else {
          notify(res.data.error || 'Could not disconnect Google Drive.', 'error');
        }
      };
    }

    const folderDisconnect = document.getElementById('cs-folder-disconnect');
    if (folderDisconnect) {
      folderDisconnect.onclick = async () => {
        const ok = await window.uiConfirm?.({
          title: 'Disconnect Cloud Sync Folder?',
          message: 'Your local data and backup files inside the folder will remain untouched.',
          confirmText: 'Disconnect',
          cancelText: 'Cancel'
        });
        if (!ok) return;
        const res = await api('/api/cloud-sync/settings', {
          method: 'POST',
          body: { folder_sync: { enabled: false, auto_sync_on_save: false } }
        });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Disconnected Cloud Sync Folder.', 'info');
          window.render?.();
        } else {
          notify(res.data.error || 'Could not disconnect folder.', 'error');
        }
      };
    }

    document.querySelectorAll('.cs-pick-folder').forEach((btn) => {
      btn.onclick = () => {
        const inp = document.getElementById('cs-folder-path');
        if (inp) inp.value = btn.dataset.path || '';
      };
    });

    const folderForm = document.getElementById('cs-folder-form');
    if (folderForm) {
      folderForm.onsubmit = async (e) => {
        e.preventDefault();
        const fp = document.getElementById('cs-folder-path')?.value.trim() || '';
        const res = await api('/api/cloud-sync/settings', {
          method: 'POST',
          body: { folder_sync: { folder_path: fp, enabled: Boolean(fp), auto_sync_on_save: Boolean(fp) } }
        });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify(fp ? 'Sync folder saved.' : 'Sync folder cleared.', 'success');
          window.render?.();
        } else {
          notify(res.data.error || 'Could not save folder.', 'error');
        }
      };
    }

    const bindFolderAutoToggle = (id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.onchange = async (e) => {
        const res = await api('/api/cloud-sync/settings', {
          method: 'POST',
          body: { folder_sync: { auto_sync_on_save: Boolean(e.target.checked) } }
        });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify(e.target.checked ? 'Folder Auto-Sync is ON.' : 'Folder Auto-Sync is OFF.', 'info');
          window.render?.();
        }
      };
    };
    bindFolderAutoToggle('cs-folder-autosync');
    bindFolderAutoToggle('cs-folder-autosync-top');

    const folderPushBtn = document.getElementById('cs-folder-push');
    if (folderPushBtn) {
      folderPushBtn.onclick = async () => {
        const fp = document.getElementById('cs-folder-path')?.value.trim() || csState.config?.folder_sync?.folder_path || '';
        const res = await api('/api/cloud-sync/folder/push', { method: 'POST', body: { folder_path: fp, force: true } });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Pushed encrypted backup to sync folder.', 'success');
          window.render?.();
        } else {
          notify(res.data.error || 'Folder push failed.', 'error');
        }
      };
    }

    const folderPullBtn = document.getElementById('cs-folder-pull');
    if (folderPullBtn) {
      folderPullBtn.onclick = async () => {
        const ok = await window.uiConfirm?.({
          title: 'Pull From Sync Folder?',
          message: 'Simple HR will save an automatic safety backup first, then load the latest snapshot from your sync folder.',
          confirmText: 'Pull Now',
          cancelText: 'Cancel'
        });
        if (!ok) return;
        const fp = document.getElementById('cs-folder-path')?.value.trim() || csState.config?.folder_sync?.folder_path || '';
        const res = await api('/api/cloud-sync/folder/pull', { method: 'POST', body: { folder_path: fp, force: true } });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Restored latest data from sync folder.', 'success');
          if (typeof window.boot === 'function') await window.boot();
        } else {
          notify(res.data.error || 'Folder pull failed.', 'error');
        }
      };
    }

    const vaultForm = document.getElementById('cs-vault-form');
    if (vaultForm) {
      vaultForm.onsubmit = async (e) => {
        e.preventDefault();
        const deviceName = document.getElementById('cs-device-name')?.value.trim() || '';
        const passphrase = document.getElementById('cs-passphrase')?.value.trim() || '';
        const patch = {};
        if (deviceName) patch.device_name = deviceName;
        if (passphrase) patch.passphrase = passphrase;
        const res = await api('/api/cloud-sync/settings', { method: 'POST', body: patch });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Saved device & encryption settings.', 'success');
          window.render?.();
        } else {
          notify(res.data.error || 'Could not save settings.', 'error');
        }
      };
    }

    const gPushBtn = document.getElementById('cs-google-push');
    if (gPushBtn) {
      gPushBtn.onclick = async () => {
        const res = await api('/api/cloud-sync/google/push', { method: 'POST', body: { force: true } });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Uploaded encrypted snapshot to Google Drive.', 'success');
          window.render?.();
        } else {
          notify(res.data.error || 'Upload failed.', 'error');
        }
      };
    }

    const gPullBtn = document.getElementById('cs-google-pull');
    if (gPullBtn) {
      gPullBtn.onclick = async () => {
        const ok = await window.uiConfirm?.({
          title: 'Pull Latest Data from Google Drive?',
          message: 'Simple HR will automatically save a local safety snapshot first, then restore from Google Drive.',
          confirmText: 'Pull Now',
          cancelText: 'Cancel'
        });
        if (!ok) return;
        const res = await api('/api/cloud-sync/google/pull', { method: 'POST', body: { force: true } });
        if (res.ok && res.data.ok) {
          csState.config = res.data.config || csState.config;
          notify('Restored latest data from Google Drive.', 'success');
          if (typeof window.boot === 'function') await window.boot();
        } else {
          notify(res.data.error || 'Pull failed.', 'error');
        }
      };
    }
  }

  window.HRMS_CLOUD_SYNC = {
    loadStatus,
    renderTab,
    bindEvents
  };
})();
