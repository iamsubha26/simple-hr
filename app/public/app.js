'use strict';

// v3.8 Global UI Loader (Aurora Top Progress Bar + Branded Contextual Skeletons + Button Busy Guard)
window.UI_LOADER = (() => {
  let activeCount = 0;
  let delayTimer = null;
  let finishTimer = null;
  let safetyTimer = null;
  const getBar = () => document.getElementById('global-top-loader');
  const showBar = () => {
    const bar = getBar();
    if (!bar) return;
    clearTimeout(finishTimer);
    bar.classList.remove('finishing');
    bar.classList.add('active');
    bar.setAttribute('aria-hidden', 'false');
  };
  const finishBar = () => {
    const bar = getBar();
    if (!bar) return;
    if (!bar.classList.contains('active')) return;
    bar.classList.add('finishing');
    clearTimeout(finishTimer);
    finishTimer = setTimeout(() => {
      if (activeCount === 0) {
        bar.classList.remove('active', 'finishing');
        bar.setAttribute('aria-hidden', 'true');
      }
    }, 260);
  };
  return {
    start(immediate = false) {
      activeCount += 1;
      clearTimeout(finishTimer);
      if (immediate) {
        clearTimeout(delayTimer);
        showBar();
      } else if (activeCount === 1) {
        clearTimeout(delayTimer);
        delayTimer = setTimeout(() => {
          if (activeCount > 0) showBar();
        }, 110);
      }
      clearTimeout(safetyTimer);
      safetyTimer = setTimeout(() => {
        activeCount = 0;
        clearTimeout(delayTimer);
        finishBar();
      }, 12000);
    },
    done() {
      activeCount = Math.max(0, activeCount - 1);
      if (activeCount === 0) {
        clearTimeout(delayTimer);
        clearTimeout(safetyTimer);
        finishBar();
      }
    },
    async withButton(btn, asyncFn) {
      if (!btn || typeof asyncFn !== 'function') return typeof asyncFn === 'function' ? asyncFn() : undefined;
      if (btn.getAttribute('aria-busy') === 'true') return undefined;
      const prevDisabled = btn.disabled;
      btn.setAttribute('aria-busy', 'true');
      btn.disabled = true;
      this.start();
      try {
        return await asyncFn();
      } finally {
        btn.removeAttribute('aria-busy');
        btn.disabled = prevDisabled;
        this.done();
      }
    },
    renderSkeleton(title = 'Loading workspace…', subtitle = 'Fetching live records from local storage.', variant = 'dashboard') {
      const safe = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      let bodyHtml = '';
      if (variant === 'table') {
        bodyHtml = `<div class="skel-table">
          <div class="skel-table-head"><div class="skel-line w-30"></div><div class="skel-line w-20"></div></div>
          ${[1, 2, 3, 4, 5].map(() => `<div class="skel-table-row"><div class="skel-line w-30"></div><div class="skel-line w-20"></div><div class="skel-line w-20"></div><div class="skel-line w-15"></div></div>`).join('')}
        </div>`;
      } else if (variant === 'cards') {
        bodyHtml = `<div class="skel-grid">
          <div class="skel-card skel-accent-emerald"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
          <div class="skel-card skel-accent-indigo"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
          <div class="skel-card skel-accent-violet"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
        </div>`;
      } else {
        bodyHtml = `<div class="skel-grid skel-grid-4">
          <div class="skel-card skel-accent-emerald"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
          <div class="skel-card skel-accent-indigo"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
          <div class="skel-card skel-accent-violet"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
          <div class="skel-card skel-accent-amber"><div class="skel-line w-40"></div><div class="skel-line w-75 lg"></div><div class="skel-line w-60"></div></div>
        </div>
        <div class="skel-split">
          <div class="skel-panel"><div class="skel-line w-40"></div><div class="skel-chart-block"></div></div>
          <div class="skel-panel"><div class="skel-line w-40"></div><div class="skel-line w-75"></div><div class="skel-line w-60"></div><div class="skel-line w-75"></div></div>
        </div>`;
      }
      return `<div class="boot-loader-card" role="status" aria-live="polite" aria-busy="true">
        <div class="boot-loader-head">
          <div class="boot-brand-ring" aria-hidden="true">
            <img src="/favicon.png?v=85" alt="" class="boot-brand-logo" />
          </div>
          <div class="boot-loader-copy">
            <div class="boot-loader-title">${safe(title)}</div>
            <div class="boot-loader-sub">${safe(subtitle)}</div>
          </div>
          <span class="boot-status-pill"><span class="boot-status-dot" aria-hidden="true"></span>Loading</span>
        </div>
        ${bodyHtml}
      </div>`;
    }
  };
})();

const state = {
  store: null,
  health: null,
  view: 'dashboard',
  selectedMonth: '2026-11',
  branchFilter: 'ALL',
  deptFilter: 'ALL',
  payrollViewMode: 'auto', // 'auto' | 'table' | 'cards'
  payrollDensity: 'simple', // 'simple' | 'full'
  payrollFiltersOpen: false,
  payrollStatusFilter: 'ALL',
  payrollStatFilter: 'ALL',
  payrollSortBy: 'name',
  payrollSortDir: 'asc',
  search: '',
  selectedEmpIds: [],
  empFilter: {
    status: 'active',
    branch: 'ALL',
    dept: 'ALL',
    mode: 'ALL',
    statutory: 'ALL',
    bank: 'ALL',
    minSal: '',
    maxSal: '',
    search: '',
    sortBy: 'name',
    sortDir: 'asc'
  },
  empTab: 'directory',
  empMaster: {
    enabled: false,
    serialMode: 'branch_prefix',
    customPrefix: 'EMP-',
    startNum: 1,
    padLen: 3,
    autoRenumberOnDrop: true,
    status: 'active',
    branch: 'ALL',
    dept: 'ALL',
    search: '',
    sortBy: 'manual',
    sortDir: 'asc',
    draftOrder: null,
    draftEdits: {}
  },
  incState: {
    fy: 'FY 2026-27',
    tab: 'register', // 'register' | 'yoy'
    branch: 'ALL',
    dept: 'ALL',
    status: 'ALL', // 'ALL' | 'incremented' | 'pending'
    search: '',
    sortBy: 'name',
    sortDir: 'asc',
    yoyOnlyInc: false,
    yoySortBy: 'total_inc',
    yoySortDir: 'desc'
  },
  attState: {
    tab: 'sheet', // 'sheet' | 'leaves' | 'rules'
    branch: 'ALL',
    dept: 'ALL',
    search: '',
    attFlag: 'ALL',
    sortBy: 'name',
    sortDir: 'asc',
    leaveStatus: 'ALL',
    leaveType: 'ALL',
    leaveSortBy: 'date',
    leaveSortDir: 'desc',
    filtersOpen: false
  },
  saveTimer: null,
  saving: false,
  settingsTab: 'salary', // 'salary' | 'statutory' | 'attendance' | 'simulator'
  ptaxTestGross: 20000,
  sim: {
    fixed_ctc: 20000,
    cal_days: 30,
    target_days: 26,
    worked_days: 26,
    pf_enabled: true,
    esi_enabled: true,
    ptax_enabled: true
  }
};

const INR = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const fmtINR = (n) => `₹${INR.format(Math.round(Number(n) || 0))}`;
const monthLabel = (ym) => {
  const [y, m] = ym.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[Number(m) - 1]} ${y}`;
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showToast(msg, opts = {}) {
  const el = document.getElementById('toast');
  if (!el) return;
  const text = String(msg || '');
  const isError = opts.type === 'error' || /(?:^|\b)(?:error|failed|cannot|locked|invalid|missing|blocked|denied|forbidden|must)(?:\b|:)/i.test(text);
  const duration = Number(opts.duration) > 0 ? Number(opts.duration) : (isError ? 8000 : 5000);
  el.classList.toggle('toast-error', isError);
  el.innerHTML = `<span class="toast-msg">${esc(text)}</span><button type="button" class="toast-close" aria-label="Dismiss notification">&times;</button>`;
  const hide = () => {
    clearTimeout(showToast._t);
    el.classList.remove('show');
  };
  const scheduleHide = (ms) => {
    clearTimeout(showToast._t);
    showToast._t = setTimeout(hide, ms);
  };
  const closeBtn = el.querySelector('.toast-close');
  if (closeBtn) closeBtn.onclick = hide;
  el.onmouseenter = () => clearTimeout(showToast._t);
  el.onmouseleave = () => scheduleHide(isError ? 3500 : 2000);
  el.classList.add('show');
  scheduleHide(duration);
}
window.showToast = showToast;

function setAutosavePill(mode, text) {
  const pill = document.getElementById('autosave-pill');
  if (mode === 'saving') {
    pill.className = 'badge badge-warn';
    pill.innerHTML = `<span class="pulse-dot"></span>${esc(text || 'Saving…')}`;
  } else if (mode === 'error') {
    pill.className = 'badge badge-risk';
    pill.textContent = text || 'Save error';
  } else {
    pill.className = 'badge badge-pass';
    pill.innerHTML = `<span class="pulse-dot"></span>${esc(text || 'All changes saved')}`;
  }
}

function isMonthLocked(mobj) {
  return Boolean(mobj && (mobj.status === 'locked' || mobj.status === 'paid'));
}

function captureLockedMonthSnapshots(store) {
  const snaps = {};
  for (const [ym, mobj] of Object.entries(store?.payroll_months || {})) {
    if (isMonthLocked(mobj)) {
      snaps[ym] = JSON.parse(JSON.stringify(mobj));
    }
  }
  state.lockedMonthSnapshots = snaps;
}

function restoreLockedMonthsFromSnapshots(store, snapshots) {
  if (!store || !store.payroll_months || !snapshots) return false;
  let restored = false;
  for (const [ym, snap] of Object.entries(snapshots)) {
    const cur = store.payroll_months[ym];
    if (!cur || isMonthLocked(cur)) {
      const curJson = cur ? JSON.stringify(cur.records || []) : '';
      const snapJson = JSON.stringify(snap.records || []);
      if (!cur || curJson !== snapJson) {
        store.payroll_months[ym] = JSON.parse(JSON.stringify(snap));
        restored = true;
      }
    }
  }
  return restored;
}

function scheduleAutosave(reason) {
  setAutosavePill('saving', 'Saving changes…');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    try {
      state.saving = true;
      // Protect locked/paid months from accidental in-memory drift before saving
      restoreLockedMonthsFromSnapshots(state.store, state.lockedMonthSnapshots);
      const headers = { 'Content-Type': 'application/json' };
      const csrf = window.HRMS_V2?.state?.csrfToken;
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const postSave = () => fetch('/api/save', {
        method: 'POST',
        headers,
        body: JSON.stringify({ store: state.store })
      });
      let res = await postSave();
      if (res.status === 401) {
        window.HRMS_V2?.showAuthGate();
        throw new Error('Session expired — please sign in again');
      }
      let data = await res.json();
      // Self-heal if a locked/paid month became stale (e.g. locked in another tab or pre-existing dirty memory)
      if (!data.ok && res.status === 409 && /LOCKED|PAID/i.test(String(data.error || ''))) {
        const syncRes = await fetch('/api/store');
        if (syncRes.ok) {
          const syncJson = await syncRes.json();
          if (syncJson?.ok && syncJson.store) {
            captureLockedMonthSnapshots(syncJson.store);
            const fixed = restoreLockedMonthsFromSnapshots(state.store, state.lockedMonthSnapshots);
            if (fixed) {
              res = await postSave();
              data = await res.json();
            }
          }
        }
      }
      if (!data.ok) throw new Error(data.error || 'Save failed');
      state.store.meta.last_saved_at = data.last_saved_at;
      captureLockedMonthSnapshots(state.store);
      const t = new Date(data.last_saved_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setAutosavePill('saved', `Saved ${t}`);
      if (reason) showToast(reason);
    } catch (e) {
      setAutosavePill('error', 'Autosave failed');
      showToast(`Save error: ${e.message}`);
    } finally {
      state.saving = false;
    }
  }, 400);
}

// ---------- Unified Payroll Calculation Engine (delegates to shared /payroll_math.js) ----------
function getSharedMath() {
  if (!window.SimpleHRMath) throw new Error('SimpleHRMath module not loaded');
  return window.SimpleHRMath;
}

function roundMoney(v) {
  return getSharedMath().roundMoney(v, state.store?.policies?.rounding_mode || 'nearest_rupee');
}

function calcPTax(grossEarned) {
  return getSharedMath().calcPTax(grossEarned, state.store?.policies?.ptax_slabs);
}

function getBranchRule(branchName) {
  return getSharedMath().getBranchRule(branchName, state.store?.policies);
}

function getActiveBranches() {
  const fromPol = (state.store?.policies?.branches || []).map((b) => b.name).filter(Boolean);
  const fromEmp = (state.store?.employees || []).map((e) => e.branch).filter(Boolean);
  const list = [...new Set([...fromPol, ...fromEmp])];
  return list.length ? list : ['Head Office'];
}

function getActiveDepartments() {
  const fromPol = (state.store?.policies?.departments || []).map((d) => (typeof d === 'string' ? d : d?.name)).filter(Boolean);
  const fromEmp = (state.store?.employees || []).map((e) => e.department).filter(Boolean);
  const list = [...new Set([...fromPol, ...fromEmp])];
  return list.length ? list : ['Sales', 'Service', 'Back Office'];
}

function getSalaryMode(rec, emp) {
  return getSharedMath().getSalaryMode(rec, emp, state.store?.policies);
}

function getStatutoryForGross(gross, emp, p) {
  return getSharedMath().getStatutoryForGross(gross, emp, p || state.store?.policies);
}

function solveReverseCTC(targetCtc, emp, p) {
  return getSharedMath().solveReverseCTC(targetCtc, emp, p || state.store?.policies);
}

function recalcRecord(rec, mobj, emp, useCustomRules = true) {
  return getSharedMath().recalcRecord(rec, mobj, emp, state.store?.policies, useCustomRules);
}

function getEmpMap() {
  return new Map((state.store.employees || []).map((e) => [e.id, e]));
}

function animateKPIs() {
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = Number(el.dataset.count) || 0;
    const isMoney = el.dataset.money === '1';
    const dur = 360;
    const start = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = target * eased;
      el.textContent = isMoney ? fmtINR(val) : Math.round(val).toLocaleString('en-IN');
      if (t < 1) requestAnimationFrame(tick);
      else el.textContent = isMoney ? fmtINR(target) : Math.round(target).toLocaleString('en-IN');
    }
    requestAnimationFrame(tick);
  });
}

function openDrawer(title, bodyHtml, wide = false) {
  const dc = document.getElementById('drawer-content');
  dc.classList.toggle('drawer-wide', Boolean(wide));
  dc.innerHTML = `
    <div class="toolbar no-print">
      <h2 id="drawer-title" style="margin:0">${esc(title)}</h2>
      <button type="button" class="btn btn-sm" id="drawer-close" aria-label="Close drawer">Close</button>
    </div>
    ${bodyHtml}
  `;
  document.getElementById('drawer-backdrop').classList.add('open');
  document.getElementById('drawer-close').onclick = closeDrawer;
  enhanceWideTables(dc);
}

// ---------- Smooth Wide-Table Navigation (Cross-Platform: Windows / macOS / Linux) ----------
function enhanceWideTables(container) {
  const scope = container || document;
  const wraps = scope.querySelectorAll('.table-wrap');
  if (!wraps.length) return;

  if (!enhanceWideTables._resizeBound) {
    enhanceWideTables._resizeBound = true;
    window.addEventListener('resize', () => {
      document.querySelectorAll('.table-wrap[data-tw-init="1"]').forEach((w) => w._twSync && w._twSync());
    }, { passive: true });
  }

  wraps.forEach((wrap) => {
    if (wrap.dataset.twInit === '1') { if (wrap._twSync) wrap._twSync(); return; }
    if (wrap.querySelector('.ps-table')) return; // Skip print payslip tables
    wrap.dataset.twInit = '1';

    const bar = document.createElement('div');
    bar.className = 'tw-bar tw-hidden no-print';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Horizontal table scroll controls');
    bar.innerHTML = `
      <button type="button" class="tw-btn" data-tw-act="start" title="Jump to first column">&#8676;</button>
      <button type="button" class="tw-btn" data-tw-act="left" title="Scroll left (hold to glide)">&#8249;</button>
      <div class="tw-top-scroll" title="Drag or spin mouse wheel here to scroll columns"><div class="tw-top-spacer"></div></div>
      <button type="button" class="tw-btn" data-tw-act="right" title="Scroll right (hold to glide)">&#8250;</button>
      <button type="button" class="tw-btn" data-tw-act="end" title="Jump to last column">&#8677;</button>
      <span class="tw-hint">Wheel on header · Shift+Wheel · Drag</span>
    `;
    if (wrap.style.marginTop) {
      bar.style.marginTop = wrap.style.marginTop;
      wrap.style.marginTop = '0';
    }
    wrap.parentNode.insertBefore(bar, wrap);

    const topScroll = bar.querySelector('.tw-top-scroll');
    const topSpacer = bar.querySelector('.tw-top-spacer');
    const btnStart = bar.querySelector('[data-tw-act="start"]');
    const btnLeft = bar.querySelector('[data-tw-act="left"]');
    const btnRight = bar.querySelector('[data-tw-act="right"]');
    const btnEnd = bar.querySelector('[data-tw-act="end"]');

    let syncingFrom = null;
    const syncButtons = () => {
      const max = Math.max(0, wrap.scrollWidth - wrap.clientWidth);
      const sl = wrap.scrollLeft;
      btnStart.disabled = sl <= 2;
      btnLeft.disabled = sl <= 2;
      btnRight.disabled = sl >= max - 2;
      btnEnd.disabled = sl >= max - 2;
    };

    const syncMetrics = () => {
      const overflow = wrap.scrollWidth > wrap.clientWidth + 4;
      const noPan = wrap.hasAttribute('data-no-pan');
      bar.classList.toggle('tw-hidden', !overflow);
      wrap.classList.toggle('tw-pannable', overflow && !noPan);
      if (overflow) {
        const trackW = topScroll.clientWidth || wrap.clientWidth;
        const ratio = wrap.clientWidth > 0 ? (trackW / wrap.clientWidth) : 1;
        topSpacer.style.width = Math.max(trackW + 1, Math.round(wrap.scrollWidth * ratio)) + 'px';
        const maxWrap = Math.max(1, wrap.scrollWidth - wrap.clientWidth);
        const maxTop = Math.max(1, topScroll.scrollWidth - topScroll.clientWidth);
        syncingFrom = 'wrap';
        topScroll.scrollLeft = Math.round((wrap.scrollLeft / maxWrap) * maxTop);
        syncingFrom = null;
        syncButtons();
      }
    };
    wrap._twSync = syncMetrics;

    wrap.addEventListener('scroll', () => {
      if (syncingFrom === 'top') return;
      const maxWrap = Math.max(1, wrap.scrollWidth - wrap.clientWidth);
      const maxTop = Math.max(1, topScroll.scrollWidth - topScroll.clientWidth);
      syncingFrom = 'wrap';
      topScroll.scrollLeft = Math.round((wrap.scrollLeft / maxWrap) * maxTop);
      syncingFrom = null;
      syncButtons();
    }, { passive: true });

    topScroll.addEventListener('scroll', () => {
      if (syncingFrom === 'wrap') return;
      const maxWrap = Math.max(1, wrap.scrollWidth - wrap.clientWidth);
      const maxTop = Math.max(1, topScroll.scrollWidth - topScroll.clientWidth);
      syncingFrom = 'top';
      wrap.scrollLeft = Math.round((topScroll.scrollLeft / maxTop) * maxWrap);
      syncingFrom = null;
      syncButtons();
    }, { passive: true });

    // Jump buttons & smooth press-and-hold glide
    btnStart.addEventListener('click', () => wrap.scrollTo({ left: 0, behavior: 'smooth' }));
    btnEnd.addEventListener('click', () => wrap.scrollTo({ left: wrap.scrollWidth, behavior: 'smooth' }));

    const bindHoldScroll = (btn, dir) => {
      let rafId = null;
      let holdTimer = null;
      let held = false;
      const stop = () => {
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      };
      const step = () => {
        wrap.scrollLeft += dir * 18;
        rafId = requestAnimationFrame(step);
      };
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        held = false;
        holdTimer = setTimeout(() => { held = true; rafId = requestAnimationFrame(step); }, 180);
      });
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointerleave', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('click', () => {
        if (held) { held = false; return; }
        const delta = Math.max(260, Math.round(wrap.clientWidth * 0.45));
        wrap.scrollBy({ left: dir * delta, behavior: 'smooth' });
      });
    };
    bindHoldScroll(btnLeft, -1);
    bindHoldScroll(btnRight, 1);

    // Mouse-wheel horizontal scroll: spin vertical wheel over top bar, over <thead>, or Shift+Wheel anywhere on table
    const wheelToHorizontal = (e) => {
      if (wrap.scrollWidth <= wrap.clientWidth + 4) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; // Already horizontal (trackpad / tilt wheel)
      const raw = e.deltaY;
      if (!raw) return;
      const px = e.deltaMode === 1 ? raw * 32 : (e.deltaMode === 2 ? raw * wrap.clientWidth * 0.8 : raw);
      const prev = wrap.scrollLeft;
      wrap.scrollLeft += px * 1.15;
      if (wrap.scrollLeft !== prev || e.shiftKey || e.currentTarget === bar) {
        e.preventDefault();
      }
    };
    bar.addEventListener('wheel', wheelToHorizontal, { passive: false });
    wrap.addEventListener('wheel', (e) => {
      if (e.shiftKey || (e.target && e.target.closest('thead'))) {
        wheelToHorizontal(e);
      }
    }, { passive: false });

    // Click-and-drag horizontal pan on non-interactive cells
    let dragActive = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartScroll = 0;
    wrap.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || wrap.hasAttribute('data-no-pan') || wrap.scrollWidth <= wrap.clientWidth + 4) return;
      if (e.target && e.target.closest('input, select, textarea, button, a, label, [contenteditable], [data-master-row], .master-drag-handle')) return;
      dragActive = true;
      dragMoved = false;
      dragStartX = e.clientX;
      dragStartScroll = wrap.scrollLeft;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragActive) return;
      const dx = e.clientX - dragStartX;
      if (!dragMoved && Math.abs(dx) > 5) {
        dragMoved = true;
        wrap.classList.add('tw-dragging');
      }
      if (dragMoved) {
        e.preventDefault();
        wrap.scrollLeft = dragStartScroll - dx;
      }
    });
    window.addEventListener('mouseup', () => {
      if (!dragActive) return;
      dragActive = false;
      if (dragMoved) {
        wrap.classList.remove('tw-dragging');
        setTimeout(() => { dragMoved = false; }, 0);
      }
    });
    wrap.addEventListener('click', (e) => {
      if (dragMoved) { e.preventDefault(); e.stopPropagation(); }
    }, true);

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncMetrics);
      ro.observe(wrap);
      const tbl = wrap.querySelector('table');
      if (tbl) ro.observe(tbl);
    }
    requestAnimationFrame(syncMetrics);
  });
}
window.enhanceWideTables = enhanceWideTables;
function closeDrawer() {
  window.HRMS_V2?.clear360Timers?.();
  document.getElementById('drawer-backdrop').classList.remove('open');
}
document.getElementById('drawer-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'drawer-backdrop') closeDrawer();
});

// ---------- Global Active Period Helpers ----------
function getCurrentRealYm() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function resolveStartupActiveMonth(store) {
  const months = Object.keys(store?.payroll_months || {}).sort();
  const cmpId = store?.meta?.active_company_id || 'default';
  try {
    const saved = JSON.parse(localStorage.getItem('simplehr_active_period_v1') || '{}');
    if (saved[cmpId] && /^\d{4}-\d{2}$/.test(saved[cmpId])) return saved[cmpId];
  } catch (storageErr) {
    console.warn('[SimpleHR] Unable to read active period from localStorage:', storageErr.message);
  }
  const realNow = getCurrentRealYm();
  if (store?.payroll_months?.[realNow]) return realNow;
  if (months.length) return months[months.length - 1];
  return realNow;
}

async function setGlobalActiveMonth(ym, opts = {}) {
  if (!ym || !/^\d{4}-\d{2}$/.test(String(ym))) return;
  window.UI_LOADER?.start();
  try {
    state.selectedMonth = String(ym);
    const cmpId = state.store?.meta?.active_company_id || 'default';
    try {
      const saved = JSON.parse(localStorage.getItem('simplehr_active_period_v1') || '{}');
      saved[cmpId] = state.selectedMonth;
      localStorage.setItem('simplehr_active_period_v1', JSON.stringify(saved));
    } catch (storageErr) {
      console.warn('[SimpleHR] Unable to persist active period to localStorage:', storageErr.message);
    }
    window.HRMS_V2?.syncGlobalPeriodSwitcher?.(state.store);
    if (window.HRMS_V2?.onGlobalPeriodChanged) {
      await window.HRMS_V2.onGlobalPeriodChanged(state.selectedMonth);
    }
    if (!opts.silent) render();
    window.AI_SENTINEL?.scan?.({ triggerPopups: true, recordLearning: false, month: state.selectedMonth });
    if (!opts.quiet) {
      const exists = Boolean(state.store?.payroll_months?.[state.selectedMonth]);
      showToast(`Active Period: ${monthLabel(state.selectedMonth)}${exists ? '' : ' (Not initialized yet)'}`);
    }
  } finally {
    window.UI_LOADER?.done();
  }
}
window.setGlobalActiveMonth = setGlobalActiveMonth;

function renderUninitializedPeriodCard(ym, sectionTitle) {
  const months = Object.keys(state.store?.payroll_months || {}).sort();
  const latestExisting = months[months.length - 1] || '';
  const compName = state.store?.company?.name || state.store?.meta?.company_name || 'Active Company';
  const activeStaff = (state.store?.employees || []).filter((e) => e.status === 'active').length;
  return `
    <div class="view">
      <div class="empty-state-card">
        <div style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(37,99,235,.1);color:#1d4ed8;font-size:11.5px;font-weight:700;margin-bottom:10px">Active Period · ${esc(monthLabel(ym))}</div>
        <h3>${esc(monthLabel(ym))} is not initialized yet</h3>
        <p>${esc(sectionTitle)} for <strong>${esc(compName)}</strong> has no payroll run for <strong>${esc(monthLabel(ym))}</strong> yet (${activeStaff} active employee${activeStaff === 1 ? '' : 's'} ready). Initialize it in 1 click or switch to an existing month.</p>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-init-ym="${esc(ym)}">+ Initialize ${esc(monthLabel(ym))}</button>
          ${latestExisting ? `<button type="button" class="btn" data-jump-ym="${esc(latestExisting)}">Jump to ${esc(monthLabel(latestExisting))}</button>` : ''}
          <button type="button" class="btn" id="btn-empty-add-emp">+ Add Employee</button>
        </div>
      </div>
    </div>
  `;
}

// ---------- Render Views ----------
function renderDashboard() {
  const months = Object.keys(state.store.payroll_months).sort();
  const activeYm = state.selectedMonth && /^\d{4}-\d{2}$/.test(state.selectedMonth)
    ? state.selectedMonth
    : (months[months.length - 1] || '');
  const mobj = activeYm ? state.store.payroll_months[activeYm] : null;
  if (!mobj) {
    if (activeYm && months.length > 0) return renderUninitializedPeriodCard(activeYm, 'Overview Dashboard');
    return `
      <div class="view">
        <div class="empty-state-card">
          <h3>Welcome to ${esc(state.store?.meta?.company_name || 'Your New Workspace')}</h3>
          <p>This company workspace is clean and isolated (${(state.store.employees || []).length} employee(s) · ${getActiveBranches().length} branch(es) · 0 payroll months). Add staff or start your first monthly payroll run.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary" id="btn-empty-add-emp">+ Add First Employee</button>
            <button type="button" class="btn" data-init-ym="${esc(activeYm || getCurrentRealYm())}">+ Initialize ${esc(monthLabel(activeYm || getCurrentRealYm()))}</button>
            <button type="button" class="btn" id="btn-empty-go-company">Manage Branches &amp; Profile</button>
          </div>
        </div>
      </div>
    `;
  }
  const latestYm = activeYm;
  const recs = mobj.records;
  const totalBank = recs.reduce((s, r) => s + Number(r.in_hand_bank || 0), 0);
  const totalComp = recs.reduce((s, r) => s + Number(r.total_company_cost || 0), 0);
  const missingBank = state.store.employees.filter((e) => e.status === 'active' && (!e.bank_account || !e.ifsc || String(e.ifsc).includes('NEED'))).length;
  const holds = recs.filter((r) => r.payment_status === 'hold').length;

  const branchTotals = {};
  for (const b of getActiveBranches()) {
    branchTotals[b] = recs.filter((r) => r.branch === b).reduce((s, r) => s + Number(r.in_hand_bank || 0), 0);
  }
  const maxBranch = Math.max(1, ...Object.values(branchTotals));

  const trend = months.map((ym) => ({
    ym,
    label: monthLabel(ym).split(' ')[0],
    total: state.store.payroll_months[ym].records.reduce((s, r) => s + Number(r.in_hand_bank || 0), 0)
  }));
  const maxT = Math.max(1, ...trend.map((d) => d.total));
  const minT = Math.min(...trend.map((d) => d.total)) * 0.85;
  const w = 620, h = 180, pad = 28;
  const pts = trend.map((d, i) => {
    const x = pad + (i * (w - pad * 2)) / Math.max(1, trend.length - 1);
    const y = h - pad - ((d.total - minT) / Math.max(1, maxT - minT)) * (h - pad * 2);
    return { ...d, x, y };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${h - pad} L${pts[0].x.toFixed(1)},${h - pad} Z`;

  const alerts = window.HRMS_V2?.state?.alerts || [];
  const curIdx = months.indexOf(latestYm);
  const prevYm = curIdx > 0 ? months[curIdx - 1] : null;
  const prevBank = prevYm ? state.store.payroll_months[prevYm].records.reduce((s, r) => s + Number(r.in_hand_bank || 0), 0) : null;
  const momDelta = prevBank !== null ? totalBank - prevBank : null;

  const compTitle = state.store?.company?.name || state.store?.meta?.company_name || 'Simple HR Workspace';
  const paidCount = recs.filter((r) => r.payment_status === 'paid').length;
  const activeBranches = getActiveBranches();
  return `
    <div class="view">
      ${alerts.length > 0 ? `
        <div class="alert-strip">
          ${alerts.slice(0, 4).map((a) => `
            <div class="alert-banner ${a.severity === 'risk' ? 'risk' : 'warn'}">
              <div><strong>${esc(a.title)}</strong> — ${esc(a.detail)}</div>
              <span class="badge ${a.severity === 'risk' ? 'badge-risk' : 'badge-warn'}">${esc(a.due_date || a.type)}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}

      <section class="dash-hero">
        <div class="dash-hero-top">
          <div class="dash-hero-copy">
            <span class="dash-hero-eyebrow">Payroll Command Center &middot; ${esc(activeBranches.length)} Branch${activeBranches.length === 1 ? '' : 'es'}</span>
            <h2 class="dash-hero-title">${esc(compTitle)}</h2>
            <div class="dash-hero-meta">
              <label for="dash-month" class="dash-month-lbl">Viewing Month</label>
              <select id="dash-month" class="dash-month-select">
                ${months.map((m) => `<option value="${m}" ${m === latestYm ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}
              </select>
              ${momDelta !== null ? `<span class="dash-mom-pill ${momDelta >= 0 ? 'mom-up' : 'mom-down'}">MoM vs ${monthLabel(prevYm)}: ${momDelta >= 0 ? '+' : ''}${fmtINR(momDelta)}</span>` : ''}
              <span class="dash-ready-pill">${paidCount}/${recs.length} Paid</span>
            </div>
          </div>
          <div class="dash-hero-actions">
            <button type="button" class="btn dash-hero-btn" id="btn-open-wizard">4-Step Payroll Wizard</button>
            <button type="button" class="btn dash-hero-btn" id="btn-go-payroll">Open Monthly Calculator</button>
            <button type="button" class="btn btn-primary dash-hero-cta" id="btn-new-month">+ Start New Month</button>
          </div>
        </div>
      </section>

      <section class="kpi-row">
        <div class="card kpi-card kpi-accent-emerald">
          <div class="kpi-head-row">
            <div class="kpi-label">Employees Paid (${monthLabel(latestYm)})</div>
            <span class="kpi-icon-badge kpi-ic-emerald" aria-hidden="true">&#9787;</span>
          </div>
          <div class="kpi-value" data-count="${recs.length}">0</div>
          <div class="kpi-note">${holds} on hold &middot; ${missingBank} missing bank/IFSC</div>
        </div>
        <div class="card kpi-card kpi-accent-indigo">
          <div class="kpi-head-row">
            <div class="kpi-label">Total In-Hand Bank Pay</div>
            <span class="kpi-icon-badge kpi-ic-indigo" aria-hidden="true">&#8377;</span>
          </div>
          <div class="kpi-value" data-count="${totalBank}" data-money="1">₹0</div>
          <div class="kpi-note">Exact net payout after advances &amp; increments</div>
        </div>
        <div class="card kpi-card kpi-accent-violet">
          <div class="kpi-head-row">
            <div class="kpi-label">Total Company Cost</div>
            <span class="kpi-icon-badge kpi-ic-violet" aria-hidden="true">&#9670;</span>
          </div>
          <div class="kpi-value" data-count="${totalComp}" data-money="1">₹0</div>
          <div class="kpi-note">Includes Employer PF + ESI contributions</div>
        </div>
        <div class="card kpi-card kpi-accent-amber">
          <div class="kpi-head-row">
            <div class="kpi-label">History Loaded</div>
            <span class="kpi-icon-badge kpi-ic-amber" aria-hidden="true">&#9733;</span>
          </div>
          <div class="kpi-value" data-count="${months.length}">0</div>
          <div class="kpi-note">Payroll months in this workspace</div>
        </div>
      </section>

      <section class="grid-2" style="margin-top:16px">
        <div class="card dash-chart-card">
          <div class="card-head-accent">
            <div>
              <h2>Monthly Bank Payout Trend</h2>
              <p class="sub">Hover any point to inspect that month's total net payout.</p>
            </div>
            <span class="badge badge-info">${months.length} Mo</span>
          </div>
          <svg viewBox="0 0 ${w} ${h}" class="chart-box" role="img" aria-label="Monthly Payroll Payout Trend">
            <defs>
              <linearGradient id="dashTrendStroke" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#059669"></stop>
                <stop offset="52%" stop-color="#0891B2"></stop>
                <stop offset="100%" stop-color="#4F46E5"></stop>
              </linearGradient>
              <linearGradient id="dashTrendArea" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="#10B981" stop-opacity="0.24"></stop>
                <stop offset="65%" stop-color="#06B6D4" stop-opacity="0.08"></stop>
                <stop offset="100%" stop-color="#4F46E5" stop-opacity="0.01"></stop>
              </linearGradient>
            </defs>
            <line x1="${pad}" y1="${pad}" x2="${w - pad}" y2="${pad}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 4"></line>
            <line x1="${pad}" y1="${(h / 2).toFixed(1)}" x2="${w - pad}" y2="${(h / 2).toFixed(1)}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 4"></line>
            <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="currentColor" stroke-opacity="0.12"></line>
            <path d="${areaPath}" fill="url(#dashTrendArea)"></path>
            <path d="${linePath}" fill="none" stroke="url(#dashTrendStroke)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></path>
            ${pts.map((p) => `
              ${p.ym === latestYm ? `<circle cx="${p.x}" cy="${p.y}" r="10" fill="rgba(16, 185, 129, 0.20)"></circle>` : ''}
              <circle cx="${p.x}" cy="${p.y}" r="${p.ym === latestYm ? 5.5 : 3.8}" fill="${p.ym === latestYm ? '#059669' : '#fff'}" stroke="${p.ym === latestYm ? '#047857' : '#0891B2'}" stroke-width="2.2">
                <title>${monthLabel(p.ym)}: ${fmtINR(p.total)}</title>
              </circle>
              <text x="${p.x}" y="${h - 8}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.65">${p.label}</text>
            `).join('')}
          </svg>
        </div>

        <div class="card dash-branch-card">
          <div class="card-head-accent">
            <div>
              <h2>Branch Payout Breakdown (${monthLabel(latestYm)})</h2>
              <p class="sub">Real-time split across your operating branches.</p>
            </div>
            <span class="badge badge-pass">${activeBranches.length} Active</span>
          </div>
          ${activeBranches.map((b, idx) => {
            const pct = Math.round((branchTotals[b] / maxBranch) * 100);
            const sharePct = totalBank > 0 ? Math.round((branchTotals[b] / totalBank) * 100) : 0;
            const cnt = recs.filter((r) => r.branch === b).length;
            return `
              <div class="bar-row">
                <div class="bar-head"><span><span class="branch-dot branch-dot-${idx % 5}" aria-hidden="true"></span><strong>${esc(b)}</strong> <span class="bar-staff-meta">(${cnt} staff &middot; ${sharePct}%)</span></span><span class="num">${fmtINR(branchTotals[b])}</span></div>
                <div class="bar-track"><div class="bar-fill bar-fill-${idx % 5}" style="width:${pct}%"></div></div>
              </div>
            `;
          }).join('')}
          <div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <span style="font-size:12.5px;color:var(--ink-2)">Need bank upload sheet?</span>
            <a class="btn btn-sm" href="/api/export/${latestYm}" download>Export ${monthLabel(latestYm)} CSV</a>
          </div>
        </div>
      </section>
    </div>
  `;
}

function statusClass(s) {
  if (s === 'paid') return 'st-paid';
  if (s === 'hold') return 'st-hold';
  return 'st-pending';
}

function renderPayroll() {
  const months = Object.keys(state.store.payroll_months).sort();
  const ym = state.selectedMonth && /^\d{4}-\d{2}$/.test(state.selectedMonth)
    ? state.selectedMonth
    : (months[months.length - 1] || '');
  const mobj = ym ? state.store.payroll_months[ym] : null;
  const compName = state.store.company?.name || state.store?.meta?.company_name || 'Active Company';

  if (!mobj) {
    if (ym && months.length > 0) return renderUninitializedPeriodCard(ym, 'Monthly Payroll');
    return `
      <div class="view">
        <div class="empty-state-card">
          <h3>No Payroll Months Yet</h3>
          <p>Start your first monthly payroll run for <strong>${esc(compName)}</strong> (${(state.store.employees || []).length} staff ready).</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary" data-init-ym="${esc(ym || getCurrentRealYm())}">+ Initialize ${esc(monthLabel(ym || getCurrentRealYm()))}</button>
            <button type="button" class="btn" id="btn-empty-add-emp">+ Add Employee</button>
          </div>
        </div>
      </div>
    `;
  }
  const empMap = getEmpMap();
  const runStatus = mobj.status || 'draft';
  const isLockedMonth = isMonthLocked(mobj);
  const lockAttr = isLockedMonth ? 'disabled title="Month is locked — reopen via Payroll Wizard to edit"' : '';

  // In open/live payroll months, exclude employees marked as Left (locked historical months stay intact)
  const allRecords = (mobj.records || []).filter((r) => isLockedMonth || String(empMap.get(r.employee_id)?.status || '').toLowerCase() !== 'left');
  const allCount = allRecords.length;
  const allPaidCount = allRecords.filter((r) => r.payment_status === 'paid').length;
  const allPendingCount = allRecords.filter((r) => r.payment_status === 'pending').length;
  const allHoldCount = allRecords.filter((r) => r.payment_status === 'hold').length;
  const paidPct = allCount > 0 ? Math.round((allPaidCount / allCount) * 100) : 0;

  const tokens = String(state.search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = allRecords.filter((r) => {
    const e = empMap.get(r.employee_id) || {};
    const mode = getSalaryMode(r, e);
    if (state.branchFilter !== 'ALL' && r.branch !== state.branchFilter) return false;
    if (state.deptFilter !== 'ALL' && r.department !== state.deptFilter) return false;
    if (state.payrollStatusFilter !== 'ALL' && r.payment_status !== state.payrollStatusFilter) return false;
    if (state.payrollStatFilter === 'pf' && !(Number(r.pf_deduction) > 0 || Number(r.com_pf) > 0)) return false;
    if (state.payrollStatFilter === 'esi' && !(Number(r.esi_deduction) > 0 || Number(r.com_esi) > 0)) return false;
    if (state.payrollStatFilter === 'ptax' && !(Number(r.ptax_deduction) > 0)) return false;
    if (state.payrollStatFilter === 'ctc' && mode !== 'ctc_reverse') return false;
    if (tokens.length > 0) {
      const hay = `${e.name || ''} ${e.code || ''} ${r.notes || ''} ${r.branch || ''} ${r.department || ''} ${r.payment_status || ''}`.toLowerCase();
      for (const t of tokens) { if (!hay.includes(t)) return false; }
    }
    return true;
  });

  const dir = state.payrollSortDir === 'desc' ? -1 : 1;
  const strCmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
  const getExtras = (r) => Number(r.inc_25_26 || 0) + Number(r.inc_26_27 || 0) + Number(r.extra_h || 0) + Number(r.extra_cl || 0);
  const getOriginalCtc = (r, e) => {
    const base = Number(r?.base_gross ?? e?.base_gross ?? 0);
    if (base <= 0) return 0;
    const mode = getSalaryMode(r, e);
    const p = state.store.policies;
    return Math.round(mode === 'ctc_reverse'
      ? solveReverseCTC(base, e, p).total_ctc
      : getStatutoryForGross(base, e, p).total_ctc);
  };
  filtered.sort((A, B) => {
    const eA = empMap.get(A.employee_id) || {};
    const eB = empMap.get(B.employee_id) || {};
    let cmp = 0;
    switch (state.payrollSortBy) {
      case 'code': cmp = String(eA.code || '').localeCompare(String(eB.code || ''), undefined, { numeric: true, sensitivity: 'base' }); break;
      case 'branch': cmp = strCmp(A.branch, B.branch) || strCmp(A.department, B.department); break;
      case 'department': cmp = strCmp(A.department, B.department) || strCmp(A.branch, B.branch); break;
      case 'payable_days': cmp = (Number(A.payable_days) || 0) - (Number(B.payable_days) || 0); break;
      case 'base_gross': cmp = (Number(A.base_gross) || 0) - (Number(B.base_gross) || 0); break;
      case 'original_ctc': cmp = getOriginalCtc(A, eA) - getOriginalCtc(B, eB); break;
      case 'gross_on_attendance': cmp = (Number(A.gross_on_attendance) || 0) - (Number(B.gross_on_attendance) || 0); break;
      case 'extras': cmp = getExtras(A) - getExtras(B); break;
      case 'pf_emp': cmp = (Number(A.pf_deduction) || 0) - (Number(B.pf_deduction) || 0); break;
      case 'esi_emp': cmp = (Number(A.esi_deduction) || 0) - (Number(B.esi_deduction) || 0); break;
      case 'ptax': cmp = (Number(A.ptax_deduction) || 0) - (Number(B.ptax_deduction) || 0); break;
      case 'advance': cmp = (Number(A.advance_deduction) || 0) - (Number(B.advance_deduction) || 0); break;
      case 'pf_org': cmp = (Number(A.com_pf) || 0) - (Number(B.com_pf) || 0); break;
      case 'esi_org': cmp = (Number(A.com_esi) || 0) - (Number(B.com_esi) || 0); break;
      case 'in_hand_bank': cmp = (Number(A.in_hand_bank) || 0) - (Number(B.in_hand_bank) || 0); break;
      case 'total_company_cost': cmp = (Number(A.total_company_cost) || 0) - (Number(B.total_company_cost) || 0); break;
      case 'status': cmp = strCmp(A.payment_status, B.payment_status); break;
      case 'name':
      default: cmp = strCmp(eA.name, eB.name); break;
    }
    if (cmp === 0) cmp = strCmp(eA.name, eB.name);
    return cmp * dir;
  });

  const totals = filtered.reduce((acc, r) => {
    const e = empMap.get(r.employee_id) || {};
    return {
      base: acc.base + Number(r.base_gross || 0),
      origCtc: acc.origCtc + getOriginalCtc(r, e),
      goa: acc.goa + Number(r.gross_on_attendance || 0),
      extra: acc.extra + getExtras(r) + Number(r.extra_day_pay || 0),
      pfEmp: acc.pfEmp + Number(r.pf_deduction || 0),
      esiEmp: acc.esiEmp + Number(r.esi_deduction || 0),
      ptax: acc.ptax + Number(r.ptax_deduction || 0),
      pfOrg: acc.pfOrg + Number(r.com_pf || 0),
      esiOrg: acc.esiOrg + Number(r.com_esi || 0),
      adv: acc.adv + Number(r.advance_deduction || 0),
      bank: acc.bank + Number(r.in_hand_bank || 0),
      comp: acc.comp + Number(r.total_company_cost || 0)
    };
  }, { base: 0, origCtc: 0, goa: 0, extra: 0, pfEmp: 0, esiEmp: 0, ptax: 0, pfOrg: 0, esiOrg: 0, adv: 0, bank: 0, comp: 0 });

  const totalEmpStat = totals.pfEmp + totals.esiEmp + totals.ptax;
  const totalOrgStat = totals.pfOrg + totals.esiOrg;
  const totalAllDed = totalEmpStat + totals.adv;
  const totalGovtDeposit = totalEmpStat + totalOrgStat;

  const pSortTh = (key, label, extraCls = '') => {
    const isActive = state.payrollSortBy === key;
    const arrow = isActive ? (state.payrollSortDir === 'asc' ? '▲' : '▼') : '⇅';
    return `<th class="sort-th ${extraCls} ${isActive ? 'sort-active' : ''}" data-pay-sort="${key}" title="Sort by ${label}"><span>${label}</span><span class="sort-ind">${arrow}</span></th>`;
  };

  const payActiveFilters = [
    state.branchFilter !== 'ALL',
    state.deptFilter !== 'ALL',
    state.payrollStatusFilter !== 'ALL',
    state.payrollStatFilter !== 'ALL',
    String(state.search || '').trim() !== ''
  ].filter(Boolean).length;

  const drawerFiltersCount = [
    state.branchFilter !== 'ALL',
    state.deptFilter !== 'ALL',
    state.payrollStatFilter !== 'ALL'
  ].filter(Boolean).length;

  // runStatus, isLockedMonth, lockAttr computed above
  const stepStages = ['draft', 'reviewed', 'approved', 'locked', 'paid'];
  const stageLabels = {
    draft: 'Draft — Edit attendance, extras or advances below. Changes autosave.',
    reviewed: 'Reviewed — Ready for final approval and lock via the 4-Step Wizard.',
    approved: 'Approved — Lock this month before exporting final bank payouts.',
    locked: 'Locked (Read-Only) — Ready for bank transfer & payslip distribution.',
    paid: 'Paid & Closed — Payroll cycle complete for this month.'
  };
  const curStageIdx = stepStages.indexOf(runStatus);
  const density = state.payrollDensity || 'simple';
  const filtersOpen = Boolean(state.payrollFiltersOpen) || drawerFiltersCount > 0;

  return `
    <div class="view view-mode-${state.payrollViewMode} pay-hub">
      <!-- ZONE 1: SLEEK PAYROLL COMMAND HERO -->
      <div class="pay-hero">
        <div class="pay-hero-top">
          <div class="pay-hero-title-wrap">
            <div class="rules-eyebrow">
              <span class="rules-company-pill">${esc(compName)}</span>
              ${isLockedMonth
                ? '<span class="badge badge-warn">Locked · Read-Only</span>'
                : '<span class="rules-autosave-pill"><span class="rules-dot"></span>Autosaves Live</span>'}
              <span class="pay-meta-pill">${mobj.calendar_days} Cal Days · ${mobj.target_days} Target Days</span>
            </div>
            <div class="pay-month-heading">
              <select id="pay-month" class="pay-month-select" aria-label="Select Payroll Month">
                ${months.map((m) => `<option value="${m}" ${m === ym ? 'selected' : ''}>${monthLabel(m)} Payroll</option>`).join('')}
              </select>
              <button type="button" class="btn btn-sm" id="btn-new-month-2" title="Create a new payroll month">+ New Month</button>
            </div>
            <p class="pay-stage-hint">${stageLabels[runStatus] || stageLabels.draft}</p>
          </div>

          <div class="pay-hero-actions">
            <button type="button" class="btn btn-primary" id="btn-open-wizard">4-Step Guided Wizard &amp; Lock →</button>
            <div class="pay-hero-subactions">
              <button type="button" class="btn btn-sm" id="btn-recalc-all" ${isLockedMonth ? 'disabled title="Reopen locked month via Wizard first"' : 'title="Recalculate all rows using your current Rules"'}>Recalc Rules</button>
              <a class="btn btn-sm" href="/api/export/${ym}" download>Export CSV</a>
              <a class="btn btn-sm" href="/api/exports/pack/${ym}" download>Compliance ZIP</a>
            </div>
          </div>
        </div>

        <div class="pay-hero-progress-row">
          <div class="state-steps" aria-label="Payroll run stage">
            ${stepStages.map((st, idx) => `<span class="state-step ${idx < curStageIdx ? 'done' : (idx === curStageIdx ? 'current' : '')}">${idx + 1}. ${st}</span>`).join('')}
          </div>
          <div class="pay-completion-box">
            <div class="pay-completion-top">
              <span>Payout Progress</span>
              <strong>${allPaidCount} / ${allCount} Paid (${paidPct}%)</strong>
            </div>
            <div class="pay-progress-track">
              <div class="pay-progress-fill" style="width:${paidPct}%"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- ZONE 2: 4-CARD EXECUTIVE FINANCIAL SUMMARY -->
      <div class="pay-kpi-grid">
        <div class="pay-kpi-card pay-kpi-primary">
          <div class="pay-kpi-lbl">Total In-Hand Bank Payout</div>
          <div class="pay-kpi-val">${fmtINR(totals.bank)}</div>
          <div class="pay-kpi-sub">Net transfer for <strong>${filtered.length}</strong> shown staff · ${allPendingCount} pending</div>
        </div>
        <div class="pay-kpi-card">
          <div class="pay-kpi-lbl">Total Company CTC Cost</div>
          <div class="pay-kpi-val">${fmtINR(totals.comp)}</div>
          <div class="pay-kpi-sub">Earned Gross ${fmtINR(totals.goa)} · Extra/Inc +${fmtINR(totals.extra)}</div>
        </div>
        <div class="pay-kpi-card">
          <div class="pay-kpi-lbl">Employee Deductions</div>
          <div class="pay-kpi-val pay-val-ded">-${fmtINR(totalAllDed)}</div>
          <div class="pay-kpi-sub">PF ${fmtINR(totals.pfEmp)} · ESI ${fmtINR(totals.esiEmp)} · PT ${fmtINR(totals.ptax)} · Adv ${fmtINR(totals.adv)}</div>
        </div>
        <div class="pay-kpi-card">
          <div class="pay-kpi-lbl">Employer Statutory (Org)</div>
          <div class="pay-kpi-val pay-val-org">${fmtINR(totalOrgStat)}</div>
          <div class="pay-kpi-sub">Org PF ${fmtINR(totals.pfOrg)} · Org ESI ${fmtINR(totals.esiOrg)} · Govt Total ${fmtINR(totalGovtDeposit)}</div>
        </div>
      </div>

      <!-- ZONE 3: CLEAN ACTION, STATUS PILLS & ON-DEMAND FILTER BAR -->
      <div class="pay-control-card">
        <div class="pay-control-bar">
          <div class="pay-status-pills" role="group" aria-label="Filter by payment status">
            <button type="button" class="pay-pill ${state.payrollStatusFilter === 'ALL' ? 'active' : ''}" data-pay-status-pill="ALL">All <span>${allCount}</span></button>
            <button type="button" class="pay-pill pill-paid ${state.payrollStatusFilter === 'paid' ? 'active' : ''}" data-pay-status-pill="paid">Paid <span>${allPaidCount}</span></button>
            <button type="button" class="pay-pill pill-pending ${state.payrollStatusFilter === 'pending' ? 'active' : ''}" data-pay-status-pill="pending">Pending <span>${allPendingCount}</span></button>
            <button type="button" class="pay-pill pill-hold ${state.payrollStatusFilter === 'hold' ? 'active' : ''}" data-pay-status-pill="hold">Hold <span>${allHoldCount}</span></button>
          </div>

          <div class="pay-control-right">
            <input type="text" id="pay-search" class="pay-search-input" placeholder="Search staff, code, branch…" value="${esc(state.search)}" aria-label="Search staff" />

            <div class="seg-group" role="group" aria-label="Table detail level">
              <button type="button" class="seg-btn ${density === 'simple' ? 'active' : ''}" data-pay-density="simple" title="Clean 10-column view — fits on screen">Simple</button>
              <button type="button" class="seg-btn ${density === 'full' ? 'active' : ''}" data-pay-density="full" title="All 20 detailed PF, ESI, P.Tax &amp; Org columns">Full Detail</button>
            </div>

            <div class="seg-group" role="group" aria-label="Layout mode">
              <button type="button" class="seg-btn ${state.payrollViewMode === 'auto' ? 'active' : ''}" data-pmode="auto" title="Table on wide screens, Cards on small screens">Auto</button>
              <button type="button" class="seg-btn ${state.payrollViewMode === 'table' ? 'active' : ''}" data-pmode="table" title="Spreadsheet table view">Table</button>
              <button type="button" class="seg-btn ${state.payrollViewMode === 'cards' ? 'active' : ''}" data-pmode="cards" title="Card grid view">Cards</button>
            </div>

            <button type="button" class="btn btn-sm ${filtersOpen ? 'btn-primary' : ''}" id="btn-pay-toggle-filters">
              Filters &amp; Sort${drawerFiltersCount > 0 ? ` (${drawerFiltersCount})` : ''}
            </button>
            ${payActiveFilters > 0 ? `<button type="button" class="btn btn-sm" id="btn-pay-reset">Reset (${payActiveFilters})</button>` : ''}
          </div>
        </div>

        <div class="pay-filter-drawer ${filtersOpen ? 'open' : ''}">
          <div class="filter-grid filter-grid-5">
            <div class="filter-item">
              <label for="pay-branch">Branch</label>
              <select id="pay-branch">
                <option value="ALL">All Branches</option>
                ${getActiveBranches().map((b) => `<option value="${esc(b)}" ${state.branchFilter === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
              </select>
            </div>
            <div class="filter-item">
              <label for="pay-dept">Department</label>
              <select id="pay-dept">
                <option value="ALL">All Depts</option>
                ${getActiveDepartments().map((d) => `<option value="${esc(d)}" ${state.deptFilter === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </div>
            <div class="filter-item">
              <label for="pay-status">Payment Status</label>
              <select id="pay-status">
                <option value="ALL" ${state.payrollStatusFilter === 'ALL' ? 'selected' : ''}>All Status</option>
                <option value="paid" ${state.payrollStatusFilter === 'paid' ? 'selected' : ''}>Paid</option>
                <option value="pending" ${state.payrollStatusFilter === 'pending' ? 'selected' : ''}>Pending</option>
                <option value="hold" ${state.payrollStatusFilter === 'hold' ? 'selected' : ''}>Hold</option>
              </select>
            </div>
            <div class="filter-item">
              <label for="pay-stat-filter">Statutory / Mode</label>
              <select id="pay-stat-filter">
                <option value="ALL" ${state.payrollStatFilter === 'ALL' ? 'selected' : ''}>All Statutory</option>
                <option value="pf" ${state.payrollStatFilter === 'pf' ? 'selected' : ''}>PF Active</option>
                <option value="esi" ${state.payrollStatFilter === 'esi' ? 'selected' : ''}>ESI Active</option>
                <option value="ptax" ${state.payrollStatFilter === 'ptax' ? 'selected' : ''}>P.Tax Active</option>
                <option value="ctc" ${state.payrollStatFilter === 'ctc' ? 'selected' : ''}>Reverse CTC Only</option>
              </select>
            </div>
            <div class="filter-item">
              <label for="pay-sort-by">Sort By</label>
              <div class="sort-controls">
                <select id="pay-sort-by">
                  <option value="name" ${state.payrollSortBy === 'name' ? 'selected' : ''}>Name</option>
                  <option value="code" ${state.payrollSortBy === 'code' ? 'selected' : ''}>Emp Code</option>
                  <option value="branch" ${state.payrollSortBy === 'branch' ? 'selected' : ''}>Branch</option>
                  <option value="payable_days" ${state.payrollSortBy === 'payable_days' ? 'selected' : ''}>Payable Days</option>
                  <option value="base_gross" ${state.payrollSortBy === 'base_gross' ? 'selected' : ''}>Fixed / Base</option>
                  <option value="original_ctc" ${state.payrollSortBy === 'original_ctc' ? 'selected' : ''}>Original CTC</option>
                  <option value="gross_on_attendance" ${state.payrollSortBy === 'gross_on_attendance' ? 'selected' : ''}>Earned Gross</option>
                  <option value="pf_emp" ${state.payrollSortBy === 'pf_emp' ? 'selected' : ''}>Emp PF</option>
                  <option value="esi_emp" ${state.payrollSortBy === 'esi_emp' ? 'selected' : ''}>Emp ESI</option>
                  <option value="ptax" ${state.payrollSortBy === 'ptax' ? 'selected' : ''}>P.Tax</option>
                  <option value="pf_org" ${state.payrollSortBy === 'pf_org' ? 'selected' : ''}>Org PF</option>
                  <option value="esi_org" ${state.payrollSortBy === 'esi_org' ? 'selected' : ''}>Org ESI</option>
                  <option value="advance" ${state.payrollSortBy === 'advance' ? 'selected' : ''}>Advance</option>
                  <option value="in_hand_bank" ${state.payrollSortBy === 'in_hand_bank' ? 'selected' : ''}>In-Hand Bank</option>
                  <option value="total_company_cost" ${state.payrollSortBy === 'total_company_cost' ? 'selected' : ''}>Total CTC</option>
                  <option value="status" ${state.payrollSortBy === 'status' ? 'selected' : ''}>Status</option>
                </select>
                <button type="button" class="btn btn-sm" id="btn-pay-sort-dir" title="Toggle ascending or descending">${state.payrollSortDir === 'asc' ? '▲' : '▼'}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="pay-tip-strip">
          <span>Showing <strong>${filtered.length}</strong> of <strong>${allCount}</strong> staff · Edit any box &amp; press <strong>Tab</strong> to move down the same column</span>
          <span>${density === 'simple' ? 'Viewing <strong>Simple</strong> (12 key columns) · Switch to <strong>Full Detail</strong> for all 22 PF/ESI/P.Tax columns' : 'Viewing <strong>Full Detail</strong> (all 22 columns) · Scroll horizontally or switch to <strong>Simple</strong>'}</span>
        </div>
      </div>

      <!-- ZONE 4: PAYROLL TABLE OR EMPTY STATE -->
      ${filtered.length === 0 ? `
        <div class="empty-state-card">
          <h3>No Matching Staff Found</h3>
          <p>Try clearing your search or status filter to view all ${allCount} employees for ${monthLabel(ym)}.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary" id="btn-pay-reset-empty">Clear All Filters</button>
          </div>
        </div>
      ` : `
        <div class="table-wrap payroll-table-only">
          ${density === 'simple' ? `
            <!-- SIMPLE 12-COLUMN BEGINNER-FRIENDLY TABLE -->
            <table class="payroll-table payroll-table-simple" aria-label="Monthly Payroll Simple Table">
              <thead>
                <tr>
                  ${pSortTh('code', 'Emp Code', 'col-code')}
                  ${pSortTh('name', 'Employee', 'col-emp')}
                  ${pSortTh('branch', 'Branch / Dept', 'col-dept-head')}
                  <th class="num col-num-tight">Present</th>
                  ${pSortTh('payable_days', 'Pay Days', 'num col-num-tight')}
                  ${pSortTh('original_ctc', 'Original CTC', 'num col-money-head')}
                  ${pSortTh('gross_on_attendance', 'Earned Gross', 'num col-money-head')}
                  ${pSortTh('extras', 'Inc / Extra', 'num col-money-head')}
                  <th class="num col-money-head">Deductions</th>
                  ${pSortTh('in_hand_bank', 'In-Hand Bank', 'num col-money-head col-bank-head')}
                  ${pSortTh('status', 'Status')}
                  <th>Payslip</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map((r) => {
                  const e = empMap.get(r.employee_id) || {};
                  const isCtc = getSalaryMode(r, e) === 'ctc_reverse';
                  const extras = getExtras(r);
                  const extraDayPay = Number(r.extra_day_pay || 0);
                  const pfEmp = Number(r.pf_deduction || 0);
                  const esiEmp = Number(r.esi_deduction || 0);
                  const ptax = Number(r.ptax_deduction || 0);
                  const adv = Number(r.advance_deduction || 0);
                  const rowDed = pfEmp + esiEmp + ptax + adv;
                  const dedParts = [];
                  if (pfEmp > 0) dedParts.push(`PF ${fmtINR(pfEmp)}`);
                  if (esiEmp > 0) dedParts.push(`ESI ${fmtINR(esiEmp)}`);
                  if (ptax > 0) dedParts.push(`PT ${fmtINR(ptax)}`);
                  if (adv > 0) dedParts.push(`Adv ${fmtINR(adv)}`);
                  return `
                    <tr data-emp-id="${r.employee_id}">
                      <td class="col-code"><span class="mono" style="font-weight:600">${esc(e.code || '—')}</span></td>
                      <td class="col-emp">
                        <div class="emp-name">${esc(e.name || r.employee_id)}${isCtc ? '<span class="badge-ctc" title="Reverse CTC Band">CTC</span>' : ''}</div>
                        <div class="emp-sub">${esc(e.code || '')}${r.notes ? ' · ' + esc(r.notes) : ''}</div>
                      </td>
                      <td>
                        <div class="dept-main">${esc(r.branch)}</div>
                        <div class="dept-sub">${esc(r.department)}</div>
                      </td>
                      <td class="num"><input class="cell-input input-days" type="number" step="0.5" data-field="present_from_system" value="${r.present_from_system}" aria-label="Present days for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num pay-days-val">${r.payable_days}</td>
                      <td class="num">
                        <div>${fmtINR(getOriginalCtc(r, e))}</div>
                        <div class="dept-sub">${isCtc ? 'Fixed CTC' : 'Full Month'}</div>
                      </td>
                      <td class="num">
                        <div><strong>${fmtINR(r.gross_on_attendance)}</strong></div>
                        ${extraDayPay > 0 ? `<div class="extra-day-note">+${fmtINR(extraDayPay)} (${r.extra_days_count}d extra)</div>` : `<div class="dept-sub">Base ${fmtINR(r.base_gross)}</div>`}
                      </td>
                      <td class="num"><input class="cell-input input-money" type="number" step="100" data-field="extra_h" value="${extras}" title="${isLockedMonth ? 'Month is locked — reopen via Payroll Wizard to edit' : 'Incentives &amp; Extra Pay'}" aria-label="Increments and extra pay for ${esc(e.name)}" ${isLockedMonth ? 'disabled' : ''} /></td>
                      <td class="num">
                        <div class="${rowDed > 0 ? 'col-ded' : 'money-muted'}">${rowDed > 0 ? '-' + fmtINR(rowDed) : '₹0'}</div>
                        <div class="dept-sub">${dedParts.length ? dedParts.slice(0, 2).join(' · ') + (dedParts.length > 2 ? ' +' + (dedParts.length - 2) : '') : 'No deductions'}</div>
                      </td>
                      <td class="num col-bank">
                        <div>${fmtINR(r.in_hand_bank)}</div>
                        <div class="dept-sub" style="font-weight:500">CTC ${fmtINR(r.total_company_cost)}</div>
                      </td>
                      <td>
                        <select class="status-select ${statusClass(r.payment_status)}" data-field="payment_status" aria-label="Payment status for ${esc(e.name)}" ${lockAttr}>
                          <option value="paid" ${r.payment_status === 'paid' ? 'selected' : ''}>Paid</option>
                          <option value="pending" ${r.payment_status === 'pending' ? 'selected' : ''}>Pending</option>
                          <option value="hold" ${r.payment_status === 'hold' ? 'selected' : ''}>Hold</option>
                        </select>
                      </td>
                      <td style="white-space:nowrap">
                        <button type="button" class="btn btn-sm" data-payslip="${r.employee_id}">View</button>
                        <button type="button" class="btn btn-primary btn-sm" data-payslip-pdf="${r.employee_id}" title="One-click A4 PDF payslip download">PDF</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td class="col-emp-total" colspan="3">TOTAL (${filtered.length} staff)</td>
                  <td colspan="2"></td>
                  <td class="num">${fmtINR(totals.origCtc)}</td>
                  <td class="num">${fmtINR(totals.goa)}</td>
                  <td class="num">${fmtINR(totals.extra)}</td>
                  <td class="num" style="color:var(--risk-ink)">${totalAllDed > 0 ? '-' + fmtINR(totalAllDed) : '₹0'}</td>
                  <td class="num" style="color:var(--accent);font-size:14px">${fmtINR(totals.bank)}</td>
                  <td colspan="2" class="num" style="font-size:12.5px;color:var(--muted)">CTC ${fmtINR(totals.comp)}</td>
                </tr>
              </tfoot>
            </table>
          ` : `
            <!-- FULL 22-COLUMN SPREADSHEET TABLE -->
            <table class="payroll-table" aria-label="Monthly Payroll Full Table">
              <thead>
                <tr class="group-row">
                  <th class="grp-staff" colspan="3">Staff</th>
                  <th class="grp-att col-sep" colspan="5">Attendance &amp; Leave</th>
                  <th class="grp-sal col-sep" colspan="4">Earnings</th>
                  <th class="grp-ded col-sep" colspan="4">Employee Deductions (PF · ESI · P.Tax · Adv)</th>
                  <th class="grp-org col-sep" colspan="2">Employer (Org)</th>
                  <th class="grp-pay col-sep" colspan="4">Final Payout</th>
                </tr>
                <tr>
                  ${pSortTh('code', 'Emp Code', 'col-code')}
                  ${pSortTh('name', 'Employee', 'col-emp')}
                  ${pSortTh('branch', 'Branch / Dept', 'col-dept-head')}
                  <th class="num col-num-tight col-sep">Present</th>
                  <th class="num col-num-tight">CL</th>
                  <th class="num col-num-tight">Delta</th>
                  <th class="num col-num-tight">Late</th>
                  ${pSortTh('payable_days', 'Pay Days', 'num col-num-tight')}
                  ${pSortTh('base_gross', 'Fixed / Base', 'num col-money-head col-sep')}
                  ${pSortTh('original_ctc', 'Original CTC', 'num col-money-head')}
                  ${pSortTh('gross_on_attendance', 'Earned Gross', 'num col-money-head')}
                  ${pSortTh('extras', 'Inc / Extra', 'num col-money-head')}
                  ${pSortTh('pf_emp', 'Emp PF', 'num col-stat-head col-sep')}
                  ${pSortTh('esi_emp', 'Emp ESI', 'num col-stat-head')}
                  ${pSortTh('ptax', 'P.Tax', 'num col-stat-head')}
                  ${pSortTh('advance', 'Advance', 'num col-money-head')}
                  ${pSortTh('pf_org', 'Org PF', 'num col-stat-head col-sep')}
                  ${pSortTh('esi_org', 'Org ESI', 'num col-stat-head')}
                  ${pSortTh('in_hand_bank', 'In-Hand Bank', 'num col-money-head col-bank-head col-sep')}
                  ${pSortTh('total_company_cost', 'Total CTC', 'num col-money-head')}
                  ${pSortTh('status', 'Status')}
                  <th>Payslip</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map((r) => {
                  const e = empMap.get(r.employee_id) || {};
                  const isCtc = getSalaryMode(r, e) === 'ctc_reverse';
                  const extras = getExtras(r);
                  const extraDayPay = Number(r.extra_day_pay || 0);
                  const pfEmp = Number(r.pf_deduction || 0);
                  const esiEmp = Number(r.esi_deduction || 0);
                  const ptax = Number(r.ptax_deduction || 0);
                  const pfOrg = Number(r.com_pf || 0);
                  const esiOrg = Number(r.com_esi || 0);
                  return `
                    <tr data-emp-id="${r.employee_id}">
                      <td class="col-code"><span class="mono" style="font-weight:600">${esc(e.code || '—')}</span></td>
                      <td class="col-emp">
                        <div class="emp-name">${esc(e.name || r.employee_id)}${isCtc ? '<span class="badge-ctc" title="Reverse CTC Band: All-inclusive up to fixed salary, + extra day pay">CTC</span>' : ''}</div>
                        <div class="emp-sub">${esc(e.code || '')}${r.notes ? ' · ' + esc(r.notes) : ''}</div>
                      </td>
                      <td>
                        <div class="dept-main">${esc(r.branch)}</div>
                        <div class="dept-sub">${esc(r.department)}</div>
                      </td>
                      <td class="num col-sep"><input class="cell-input input-days" type="number" step="0.5" data-field="present_from_system" value="${r.present_from_system}" aria-label="Present days for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num"><input class="cell-input input-days" type="number" step="0.5" data-field="cl_used" value="${r.cl_used}" aria-label="CL used for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num"><input class="cell-input input-days" type="number" step="0.5" data-field="attendance_delta" value="${r.attendance_delta}" aria-label="Attendance delta for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num"><input class="cell-input input-days" type="number" step="0.5" data-field="late_deduction_days" value="${r.late_deduction_days}" aria-label="Late deduction days for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num pay-days-val">${r.payable_days}</td>
                      <td class="num col-sep">
                        <div>${fmtINR(r.base_gross)}</div>
                        ${isCtc ? `<div class="dept-sub">CTC Band</div>` : ''}
                      </td>
                      <td class="num">
                        <div>${fmtINR(getOriginalCtc(r, e))}</div>
                        <div class="dept-sub">${isCtc ? 'Fixed CTC' : 'Full Month'}</div>
                      </td>
                      <td class="num">
                        <div>${fmtINR(r.gross_on_attendance)}</div>
                        ${extraDayPay > 0 ? `<div class="extra-day-note">+${fmtINR(extraDayPay)} (${r.extra_days_count}d extra)</div>` : ''}
                      </td>
                      <td class="num"><input class="cell-input input-money" type="number" step="100" data-field="extra_h" value="${extras}" title="${isLockedMonth ? 'Month is locked — reopen via Payroll Wizard to edit' : 'Extra/H + Increments'}" aria-label="Increments and extra pay for ${esc(e.name)}" ${isLockedMonth ? 'disabled' : ''} /></td>
                      <td class="num col-ded col-sep">${pfEmp > 0 ? '-' + fmtINR(pfEmp) : '<span class="money-muted">₹0</span>'}</td>
                      <td class="num col-ded">${esiEmp > 0 ? '-' + fmtINR(esiEmp) : '<span class="money-muted">₹0</span>'}</td>
                      <td class="num col-ded">${ptax > 0 ? '-' + fmtINR(ptax) : '<span class="money-muted">₹0</span>'}</td>
                      <td class="num"><input class="cell-input input-money" type="number" step="100" data-field="advance_deduction" value="${r.advance_deduction}" aria-label="Advance deduction for ${esc(e.name)}" ${lockAttr} /></td>
                      <td class="num col-org col-sep">${pfOrg > 0 ? fmtINR(pfOrg) : '<span class="money-muted">₹0</span>'}</td>
                      <td class="num col-org">${esiOrg > 0 ? fmtINR(esiOrg) : '<span class="money-muted">₹0</span>'}</td>
                      <td class="num col-bank col-sep">${fmtINR(r.in_hand_bank)}</td>
                      <td class="num col-ctc-pay">${fmtINR(r.total_company_cost)}</td>
                      <td>
                        <select class="status-select ${statusClass(r.payment_status)}" data-field="payment_status" aria-label="Payment status for ${esc(e.name)}" ${lockAttr}>
                          <option value="paid" ${r.payment_status === 'paid' ? 'selected' : ''}>Paid</option>
                          <option value="pending" ${r.payment_status === 'pending' ? 'selected' : ''}>Pending</option>
                          <option value="hold" ${r.payment_status === 'hold' ? 'selected' : ''}>Hold</option>
                        </select>
                      </td>
                      <td style="white-space:nowrap">
                        <button type="button" class="btn btn-sm" data-payslip="${r.employee_id}">View</button>
                        <button type="button" class="btn btn-primary btn-sm" data-payslip-pdf="${r.employee_id}" title="One-click A4 PDF payslip download">PDF</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
              <tfoot>
                <tr>
                  <td class="col-emp-total" colspan="3">TOTAL (${filtered.length} staff)</td>
                  <td colspan="5" class="col-sep"></td>
                  <td class="num col-sep">${fmtINR(totals.base)}</td>
                  <td class="num">${fmtINR(totals.origCtc)}</td>
                  <td class="num">${fmtINR(totals.goa)}</td>
                  <td class="num">${fmtINR(totals.extra)}</td>
                  <td class="num col-sep" style="color:#991B1B">${totals.pfEmp > 0 ? '-' + fmtINR(totals.pfEmp) : '₹0'}</td>
                  <td class="num" style="color:#991B1B">${totals.esiEmp > 0 ? '-' + fmtINR(totals.esiEmp) : '₹0'}</td>
                  <td class="num" style="color:#991B1B">${totals.ptax > 0 ? '-' + fmtINR(totals.ptax) : '₹0'}</td>
                  <td class="num">${totals.adv > 0 ? '-' + fmtINR(totals.adv) : '₹0'}</td>
                  <td class="num col-sep" style="color:#1E40AF">${fmtINR(totals.pfOrg)}</td>
                  <td class="num" style="color:#1E40AF">${fmtINR(totals.esiOrg)}</td>
                  <td class="num col-sep" style="color:var(--accent);font-size:14px">${fmtINR(totals.bank)}</td>
                  <td class="num" style="font-size:13.5px">${fmtINR(totals.comp)}</td>
                  <td colspan="2"></td>
                </tr>
              </tfoot>
            </table>
          `}
        </div>

        <!-- CARD VIEW WITH FULL PF / ESI / P.TAX BREAKDOWN -->
        <div class="payroll-cards-only">
          <div class="payroll-cards">
            ${filtered.map((r) => {
              const e = empMap.get(r.employee_id) || {};
              const isCtc = getSalaryMode(r, e) === 'ctc_reverse';
              const extras = getExtras(r);
              const extraDayPay = Number(r.extra_day_pay || 0);
              return `
                <article class="p-card" data-emp-id="${r.employee_id}">
                  <div class="p-card-head">
                    <div>
                      <div class="p-card-name">${esc(e.name || r.employee_id)}${isCtc ? '<span class="badge-ctc">CTC</span>' : ''}</div>
                      <div class="p-card-meta">${esc(e.code || '')} · ${esc(r.branch)} · ${esc(r.department)}</div>
                    </div>
                    <div class="p-card-bank-wrap">
                      <div class="p-card-bank-label">In-Hand Bank</div>
                      <div class="p-card-bank">${fmtINR(r.in_hand_bank)}</div>
                    </div>
                  </div>

                  <div class="p-card-grid">
                    <div class="p-field"><span class="p-label">${isCtc ? 'Fixed CTC Band' : 'Base Gross'}</span><div class="p-val">${fmtINR(r.base_gross)}<div class="dept-sub">Orig. CTC ${fmtINR(getOriginalCtc(r, e))}</div></div></div>
                    <div class="p-field">
                      <span class="p-label">Earned Gross (${r.payable_days}d)</span>
                      <div class="p-val">${fmtINR(r.gross_on_attendance)}${extraDayPay > 0 ? `<div class="extra-day-note">+${fmtINR(extraDayPay)} (${r.extra_days_count}d extra)</div>` : ''}</div>
                    </div>

                    <div class="p-field">
                      <label>Present Days</label>
                      <input class="cell-input" type="number" step="0.5" data-field="present_from_system" value="${r.present_from_system}" ${lockAttr} />
                    </div>
                    <div class="p-field">
                      <label>CL Used</label>
                      <input class="cell-input" type="number" step="0.5" data-field="cl_used" value="${r.cl_used}" ${lockAttr} />
                    </div>
                    <div class="p-field">
                      <label>Attendance Delta</label>
                      <input class="cell-input" type="number" step="0.5" data-field="attendance_delta" value="${r.attendance_delta}" ${lockAttr} />
                    </div>
                    <div class="p-field">
                      <label>Late Deduction (Days)</label>
                      <input class="cell-input" type="number" step="0.5" data-field="late_deduction_days" value="${r.late_deduction_days}" ${lockAttr} />
                    </div>
                    <div class="p-field">
                      <label>Inc / Extra (₹)</label>
                      <input class="cell-input" type="number" step="100" data-field="extra_h" value="${extras}" ${lockAttr} />
                    </div>
                    <div class="p-field">
                      <label>Advance Ded. (₹)</label>
                      <input class="cell-input" type="number" step="100" data-field="advance_deduction" value="${r.advance_deduction}" ${lockAttr} />
                    </div>
                  </div>

                  <div class="p-card-stat-box">
                    <div class="p-stat-cell"><span class="p-stat-lbl">Emp PF</span><span class="p-stat-val ded">-${fmtINR(r.pf_deduction || 0)}</span></div>
                    <div class="p-stat-cell"><span class="p-stat-lbl">Emp ESI</span><span class="p-stat-val ded">-${fmtINR(r.esi_deduction || 0)}</span></div>
                    <div class="p-stat-cell"><span class="p-stat-lbl">P.Tax</span><span class="p-stat-val ded">-${fmtINR(r.ptax_deduction || 0)}</span></div>
                    <div class="p-stat-cell"><span class="p-stat-lbl">Org PF</span><span class="p-stat-val org">${fmtINR(r.com_pf || 0)}</span></div>
                    <div class="p-stat-cell"><span class="p-stat-lbl">Org ESI</span><span class="p-stat-val org">${fmtINR(r.com_esi || 0)}</span></div>
                  </div>

                  <div class="p-card-foot">
                    <div style="display:flex;align-items:center;gap:8px">
                      <select class="status-select ${statusClass(r.payment_status)}" data-field="payment_status" ${lockAttr}>
                        <option value="paid" ${r.payment_status === 'paid' ? 'selected' : ''}>Paid</option>
                        <option value="pending" ${r.payment_status === 'pending' ? 'selected' : ''}>Pending</option>
                        <option value="hold" ${r.payment_status === 'hold' ? 'selected' : ''}>Hold</option>
                      </select>
                      <span style="font-size:12px;color:var(--ink-2)">CTC: <strong>${fmtINR(r.total_company_cost)}</strong></span>
                    </div>
                    <div style="display:flex;gap:6px">
                      <button type="button" class="btn btn-sm" data-payslip="${r.employee_id}">View</button>
                      <button type="button" class="btn btn-primary btn-sm" data-payslip-pdf="${r.employee_id}" title="One-click A4 PDF payslip download">PDF</button>
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </div>
      `}
    </div>
  `;
}

function getEmployeeComp(e) {
  const p = state.store.policies;
  const mode = getSalaryMode(null, e);
  const base = Number(e.base_gross) || 0;
  let gross, ctc, net_pay, pf_emp, pf_com, esi_emp, esi_com, ptax;
  if (mode === 'ctc_reverse') {
    const rev = solveReverseCTC(base, e, p);
    gross = rev.gross;
    ctc = rev.total_ctc;
    net_pay = rev.net_pay;
    pf_emp = rev.pf_emp;
    pf_com = rev.pf_com;
    esi_emp = rev.esi_emp;
    esi_com = rev.esi_com;
    ptax = rev.ptax;
  } else {
    const st = getStatutoryForGross(base, e, p);
    gross = base;
    ctc = st.total_ctc;
    net_pay = st.net_pay;
    pf_emp = st.pf_emp;
    pf_com = st.pf_com;
    esi_emp = st.esi_emp;
    esi_com = st.esi_com;
    ptax = st.ptax;
  }
  const bankOk = Boolean(e.bank_account && e.ifsc && !String(e.ifsc).toUpperCase().includes('NEED'));
  const statusRank = e.status === 'active' ? 1 : (e.status === 'hold' ? 2 : 3);
  return { mode, gross, ctc, net_pay, pf_emp, pf_com, esi_emp, esi_com, ptax, bankOk, statusRank };
}

function getFilteredSortedEmployees() {
  const f = state.empFilter;
  const all = (state.store.employees || []).map((e) => ({ e, comp: getEmployeeComp(e) }));

  const tokens = String(f.search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const minSal = f.minSal !== '' && !Number.isNaN(Number(f.minSal)) ? Number(f.minSal) : null;
  const maxSal = f.maxSal !== '' && !Number.isNaN(Number(f.maxSal)) ? Number(f.maxSal) : null;

  const filtered = all.filter(({ e, comp }) => {
    if (f.status === 'active' && e.status !== 'active') return false;
    if (f.status === 'inactive' && e.status === 'active') return false;
    if (f.status === 'hold' && e.status !== 'hold') return false;
    if (f.status === 'left' && e.status !== 'left') return false;
    if (f.branch !== 'ALL' && e.branch !== f.branch) return false;
    if (f.dept !== 'ALL' && e.department !== f.dept) return false;
    if (f.mode !== 'ALL' && comp.mode !== f.mode) return false;
    if (f.statutory === 'pf' && !e.pf_enabled) return false;
    if (f.statutory === 'esi' && !e.esi_enabled) return false;
    if (f.statutory === 'ptax' && !e.ptax_enabled) return false;
    if (f.statutory === 'any' && !(e.pf_enabled || e.esi_enabled || e.ptax_enabled)) return false;
    if (f.statutory === 'none' && (e.pf_enabled || e.esi_enabled || e.ptax_enabled)) return false;
    if (f.bank === 'ready' && !comp.bankOk) return false;
    if (f.bank === 'missing' && comp.bankOk) return false;
    if (minSal !== null && comp.ctc < minSal) return false;
    if (maxSal !== null && comp.ctc > maxSal) return false;
    if (tokens.length > 0) {
      const haystack = `${e.name || ''} ${e.code || ''} ${e.branch || ''} ${e.department || ''} ${e.bank_account || ''} ${e.ifsc || ''} ${e.doj || ''} ${e.dol || ''} ${e.status || ''} ${e.notes || ''} ${comp.mode === 'ctc_reverse' ? 'reverse ctc' : 'standard gross'} ${comp.gross} ${comp.ctc}`.toLowerCase();
      for (const tok of tokens) {
        if (!haystack.includes(tok)) return false;
      }
    }
    return true;
  });

  const dir = f.sortDir === 'desc' ? -1 : 1;
  const strCmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
  filtered.sort((A, B) => {
    let cmp = 0;
    switch (f.sortBy) {
      case 'code': cmp = strCmp(A.e.code, B.e.code); break;
      case 'branch': cmp = strCmp(A.e.branch, B.e.branch) || strCmp(A.e.department, B.e.department); break;
      case 'department': cmp = strCmp(A.e.department, B.e.department) || strCmp(A.e.branch, B.e.branch); break;
      case 'doj': cmp = strCmp(A.e.doj || '9999-99-99', B.e.doj || '9999-99-99'); break;
      case 'dol': cmp = strCmp(A.e.dol || '9999-99-99', B.e.dol || '9999-99-99'); break;
      case 'mode': cmp = strCmp(A.comp.mode, B.comp.mode); break;
      case 'gross': cmp = A.comp.gross - B.comp.gross; break;
      case 'ctc': cmp = A.comp.ctc - B.comp.ctc; break;
      case 'net_pay': cmp = A.comp.net_pay - B.comp.net_pay; break;
      case 'balance_cl': cmp = (Number(A.e.balance_cl) || 0) - (Number(B.e.balance_cl) || 0); break;
      case 'bank': cmp = (A.comp.bankOk ? 1 : 0) - (B.comp.bankOk ? 1 : 0); break;
      case 'status': cmp = A.comp.statusRank - B.comp.statusRank; break;
      case 'name':
      default: cmp = strCmp(A.e.name, B.e.name); break;
    }
    if (cmp === 0) cmp = strCmp(A.e.name, B.e.name);
    return cmp * dir;
  });

  return { all, filtered };
}

function initEmpMasterDraft() {
  state.empMaster.draftOrder = (state.store?.employees || []).map((e) => e.id);
  state.empMaster.draftEdits = {};
}

function getEmpMasterEffective(e) {
  const patch = state.empMaster.draftEdits?.[e.id];
  return patch ? { ...e, ...patch } : e;
}

function deriveBranchPrefix(emp) {
  const code = String(emp?.code || '').trim().toUpperCase();
  const m = code.match(/^([A-Z]+[-_]?)/);
  if (m && m[1]) return m[1].endsWith('-') || m[1].endsWith('_') ? m[1] : `${m[1]}-`;
  const br = String(emp?.branch || 'EMP').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 3) || 'EMP';
  return `${br}-`;
}

function getEmpMasterOrderedAll() {
  const all = state.store?.employees || [];
  const map = new Map(all.map((e) => [e.id, e]));
  const order = Array.isArray(state.empMaster.draftOrder) && state.empMaster.draftOrder.length
    ? state.empMaster.draftOrder
    : all.map((e) => e.id);
  const seen = new Set();
  const list = [];
  for (const id of order) {
    const e = map.get(id);
    if (e && !seen.has(id)) { seen.add(id); list.push(e); }
  }
  for (const e of all) {
    if (!seen.has(e.id)) { seen.add(e.id); list.push(e); }
  }
  return list;
}

function compareEmpMasterRows(rawA, rawB, col, dir) {
  const eA = getEmpMasterEffective(rawA);
  const eB = getEmpMasterEffective(rawB);
  const strCmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
  let cmp = 0;
  switch (col) {
    case 'code': cmp = strCmp(eA.code, eB.code); break;
    case 'name': cmp = strCmp(eA.name, eB.name); break;
    case 'branch': cmp = strCmp(eA.branch, eB.branch) || strCmp(eA.department, eB.department) || strCmp(eA.name, eB.name); break;
    case 'pf': cmp = (eA.pf_enabled ? 1 : 0) - (eB.pf_enabled ? 1 : 0); break;
    case 'esi': cmp = (eA.esi_enabled ? 1 : 0) - (eB.esi_enabled ? 1 : 0); break;
    case 'ptax': cmp = (eA.ptax_enabled ? 1 : 0) - (eB.ptax_enabled ? 1 : 0); break;
    case 'base_gross': cmp = (Number(eA.base_gross) || 0) - (Number(eB.base_gross) || 0); break;
    case 'net_pay': cmp = (getEmployeeComp(eA).net_pay || 0) - (getEmployeeComp(eB).net_pay || 0); break;
    case 'ctc': cmp = (getEmployeeComp(eA).ctc || 0) - (getEmployeeComp(eB).ctc || 0); break;
    default: cmp = 0;
  }
  if (cmp === 0) cmp = strCmp(eA.name, eB.name);
  return cmp * (dir === 'desc' ? -1 : 1);
}

function applyEmpMasterSort(col) {
  const ms = state.empMaster;
  if (ms.sortBy === col) {
    ms.sortDir = ms.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    ms.sortBy = col;
    ms.sortDir = (col === 'base_gross' || col === 'net_pay' || col === 'ctc' || col === 'pf' || col === 'esi' || col === 'ptax') ? 'desc' : 'asc';
  }
  if (ms.enabled && col !== 'manual') {
    // Reorder the visible employees inside draftOrder in-place while keeping non-visible employees anchored
    const allOrdered = getEmpMasterOrderedAll();
    const visible = getEmpMasterVisibleList();
    const visIds = new Set(visible.map((e) => e.id));
    const sortedVis = visible.slice().sort((a, b) => compareEmpMasterRows(a, b, ms.sortBy, ms.sortDir));
    let vi = 0;
    ms.draftOrder = allOrdered.map((e) => (visIds.has(e.id) ? sortedVis[vi++].id : e.id));
  }
}

function getEmpMasterVisibleList() {
  const ms = state.empMaster;
  const tokens = String(ms.search || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = getEmpMasterOrderedAll().filter((raw) => {
    const e = getEmpMasterEffective(raw);
    if (ms.status === 'active' && e.status !== 'active') return false;
    if (ms.status === 'left' && e.status !== 'left') return false;
    if (ms.status === 'inactive' && e.status === 'active') return false;
    if (ms.branch !== 'ALL' && e.branch !== ms.branch) return false;
    if (ms.dept !== 'ALL' && e.department !== ms.dept) return false;
    if (tokens.length > 0) {
      const hay = `${e.name || ''} ${e.code || ''} ${e.branch || ''} ${e.department || ''}`.toLowerCase();
      for (const t of tokens) { if (!hay.includes(t)) return false; }
    }
    return true;
  });
  if (!ms.enabled && ms.sortBy && ms.sortBy !== 'manual') {
    list.sort((a, b) => compareEmpMasterRows(a, b, ms.sortBy, ms.sortDir));
  }
  return list;
}

function setEmpMasterField(empId, field, value) {
  if (!state.empMaster.enabled) return;
  if (!state.empMaster.draftEdits[empId]) state.empMaster.draftEdits[empId] = {};
  state.empMaster.draftEdits[empId][field] = value;
}

function runEmpMasterAutoSerial() {
  if (!state.empMaster.enabled) return 0;
  const ms = state.empMaster;
  const visible = getEmpMasterVisibleList();
  const start = Math.max(1, Math.round(Number(ms.startNum) || 1));
  const pad = Math.min(6, Math.max(1, Math.round(Number(ms.padLen) || 3)));
  const counters = new Map();
  let changed = 0;
  visible.forEach((raw) => {
    const eff = getEmpMasterEffective(raw);
    const prefix = ms.serialMode === 'custom_prefix'
      ? (String(ms.customPrefix || 'EMP-').trim() || 'EMP-')
      : deriveBranchPrefix(eff);
    const cur = counters.has(prefix) ? counters.get(prefix) : start;
    counters.set(prefix, cur + 1);
    const nextCode = `${prefix}${String(cur).padStart(pad, '0')}`;
    if (nextCode !== eff.code) {
      setEmpMasterField(raw.id, 'code', nextCode);
      changed += 1;
    }
  });
  return changed;
}

function countEmpMasterChanges() {
  const all = state.store?.employees || [];
  const origOrder = all.map((e) => e.id);
  const curOrder = getEmpMasterOrderedAll().map((e) => e.id);
  const orderChanged = origOrder.some((id, i) => curOrder[i] !== id);
  let editedCount = 0;
  for (const raw of all) {
    const p = state.empMaster.draftEdits?.[raw.id];
    if (!p) continue;
    const diff = (p.code !== undefined && p.code !== raw.code)
      || (p.pf_enabled !== undefined && Boolean(p.pf_enabled) !== Boolean(raw.pf_enabled))
      || (p.esi_enabled !== undefined && Boolean(p.esi_enabled) !== Boolean(raw.esi_enabled))
      || (p.ptax_enabled !== undefined && Boolean(p.ptax_enabled) !== Boolean(raw.ptax_enabled))
      || (p.base_gross !== undefined && Number(p.base_gross) !== Number(raw.base_gross));
    if (diff) editedCount += 1;
  }
  return { editedCount, orderChanged, totalChanges: editedCount + (orderChanged ? 1 : 0) };
}

function saveEmpMasterChanges() {
  if (!state.empMaster.enabled) return;
  const ordered = getEmpMasterOrderedAll();
  const seenCodes = new Map();
  for (const raw of ordered) {
    const eff = getEmpMasterEffective(raw);
    const code = String(eff.code || '').trim();
    if (!code) {
      showToast(`Employee "${raw.name}" cannot have a blank Emp Code.`, { type: 'error' });
      return;
    }
    const key = code.toLowerCase();
    if (seenCodes.has(key)) {
      showToast(`Duplicate Emp Code "${code}" found (${seenCodes.get(key)} and ${raw.name}). Fix duplicates before saving.`, { type: 'error' });
      return;
    }
    seenCodes.set(key, raw.name);
  }

  const changedEmpIds = new Set();
  const nextEmployees = ordered.map((raw, idx) => {
    const p = state.empMaster.draftEdits?.[raw.id] || {};
    const oldCode = raw.code;
    const nextCode = p.code !== undefined ? String(p.code).trim() : raw.code;
    const nextPf = p.pf_enabled !== undefined ? Boolean(p.pf_enabled) : Boolean(raw.pf_enabled);
    const nextEsi = p.esi_enabled !== undefined ? Boolean(p.esi_enabled) : Boolean(raw.esi_enabled);
    const nextPtax = p.ptax_enabled !== undefined ? Boolean(p.ptax_enabled) : Boolean(raw.ptax_enabled);
    const nextBase = p.base_gross !== undefined ? Math.max(0, Number(p.base_gross) || 0) : Number(raw.base_gross || 0);
    const touched = nextCode !== oldCode || nextPf !== Boolean(raw.pf_enabled) || nextEsi !== Boolean(raw.esi_enabled) || nextPtax !== Boolean(raw.ptax_enabled) || nextBase !== Number(raw.base_gross || 0);
    raw.code = nextCode;
    raw.pf_enabled = nextPf;
    raw.esi_enabled = nextEsi;
    raw.ptax_enabled = nextPtax;
    raw.base_gross = nextBase;
    raw.sort_order = idx + 1;
    if (touched) changedEmpIds.add(raw.id);
    if (nextCode !== oldCode) {
      for (const fnf of (state.store.fnf_settlements || [])) {
        if (fnf.employee_id === raw.id) fnf.employee_code = nextCode;
      }
    }
    return raw;
  });
  state.store.employees = nextEmployees;

  // Sync updated CTC / PF / ESI / P.Tax into open (non-locked) payroll months only
  let syncedMonths = 0;
  if (changedEmpIds.size > 0) {
    const emap = getEmpMap();
    for (const mobj of Object.values(state.store.payroll_months || {})) {
      if (!mobj || isMonthLocked(mobj)) continue;
      let monthTouched = false;
      for (const rec of (mobj.records || [])) {
        if (!changedEmpIds.has(rec.employee_id)) continue;
        const emp = emap.get(rec.employee_id);
        if (!emp) continue;
        rec.base_gross = emp.base_gross;
        rec.salary_mode = emp.salary_mode;
        recalcRecord(rec, mobj, emp, false);
        monthTouched = true;
      }
      if (monthTouched) syncedMonths += 1;
    }
  }

  initEmpMasterDraft();
  render();
  const syncNote = syncedMonths > 0 ? ` & synced ${syncedMonths} open payroll month(s)` : '';
  scheduleAutosave(`Master edits saved (${changedEmpIds.size} staff updated${syncNote})`);
}

function renderEmployeesMasterTab(counts, branches, depts) {
  const ms = state.empMaster;
  const enabled = Boolean(ms.enabled);
  const visible = getEmpMasterVisibleList();
  const { editedCount, orderChanged, totalChanges } = countEmpMasterChanges();
  const dis = enabled ? '' : 'disabled';
  const mSortTh = (key, label, cls = '') => {
    const isAct = ms.sortBy === key;
    const arrow = isAct ? (ms.sortDir === 'asc' ? '▲' : '▼') : '⇅';
    return `<th class="${cls} sort-th ${isAct ? 'sort-active' : ''}" data-master-sort="${key}" title="Sort by ${label}"><span>${label}</span><span class="sort-ind">${arrow}</span></th>`;
  };
  return `
    <div class="emp-master-gate ${enabled ? 'enabled' : ''}">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="badge ${enabled ? 'badge-pass' : 'badge-warn'}">${enabled ? 'MASTER EDIT ENABLED' : 'MASTER EDIT LOCKED'}</span>
          <strong style="font-size:14px">Employee Master Editor — Auto-Serial Codes, Drag &amp; Drop Order, PF / ESI / P.Tax &amp; Total CTC</strong>
        </div>
        <div style="font-size:12.5px;color:var(--muted);margin-top:4px">
          ${enabled
            ? 'Drag rows to reorder, auto-serialize Emp Codes, toggle PF / ESI / P.Tax, or edit Total CTC below. Click Save All Master Changes when ready.'
            : 'Master editing is currently disabled for safety. Turn on Master Edit Mode to drag &amp; drop order, auto-number Emp Codes, toggle PF / ESI / P.Tax, or edit Total CTC.'}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <button type="button" class="btn ${enabled ? 'btn-sm' : 'btn-primary btn-sm'}" id="btn-master-toggle">
          ${enabled ? 'Disable Master Edit' : 'Enable Master Edit'}
        </button>
      </div>
    </div>

    ${enabled && totalChanges > 0 ? `
      <div class="master-save-bar">
        <div style="font-size:13px;font-weight:600">
          Unsaved Master Changes: <strong>${editedCount}</strong> staff edited${orderChanged ? ' · <strong>Row order updated</strong>' : ''}
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="btn btn-sm" id="btn-master-discard">Discard</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-master-save">Save All Master Changes</button>
        </div>
      </div>
    ` : ''}

    <div class="${enabled ? '' : 'master-locked-wrap'}">
      <div class="master-serial-bar">
        <div class="filter-item">
          <label for="master-status-filter">Show Staff</label>
          <select id="master-status-filter">
            <option value="active" ${ms.status === 'active' ? 'selected' : ''}>Active Only (${counts.active})</option>
            <option value="ALL" ${ms.status === 'ALL' ? 'selected' : ''}>All Staff (${counts.all})</option>
            <option value="left" ${ms.status === 'left' ? 'selected' : ''}>Left Only (${counts.left})</option>
          </select>
        </div>
        <div class="filter-item">
          <label for="master-branch-filter">Branch</label>
          <select id="master-branch-filter">
            <option value="ALL">All Branches</option>
            ${branches.map((b) => `<option value="${esc(b)}" ${ms.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-item">
          <label for="master-dept-filter">Department</label>
          <select id="master-dept-filter">
            <option value="ALL">All Departments</option>
            ${(depts || []).map((d) => `<option value="${esc(d)}" ${ms.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
        </div>
        <div class="filter-item">
          <label for="master-search">Quick Filter</label>
          <input type="text" id="master-search" placeholder="Filter name or code…" value="${esc(ms.search)}" />
        </div>
        <div class="filter-item">
          <label for="master-serial-mode">Auto-Serial Mode</label>
          <select id="master-serial-mode" ${dis}>
            <option value="branch_prefix" ${ms.serialMode === 'branch_prefix' ? 'selected' : ''}>Keep Branch Prefix (e.g. TML-001, KOL-001)</option>
            <option value="custom_prefix" ${ms.serialMode === 'custom_prefix' ? 'selected' : ''}>Custom Prefix (Single Sequence)</option>
          </select>
        </div>
        ${ms.serialMode === 'custom_prefix' ? `
          <div class="filter-item">
            <label for="master-custom-prefix">Custom Prefix</label>
            <input type="text" id="master-custom-prefix" value="${esc(ms.customPrefix)}" placeholder="EMP-" ${dis} />
          </div>
        ` : ''}
        <div class="filter-item">
          <label for="master-start-num">Start # / Digits</label>
          <div style="display:flex;gap:6px">
            <input type="number" id="master-start-num" min="1" value="${Number(ms.startNum) || 1}" style="width:70px" title="Starting serial number" ${dis} />
            <input type="number" id="master-pad-len" min="1" max="6" value="${Number(ms.padLen) || 3}" style="width:62px" title="Zero-padding digits (e.g. 3 -> 001)" ${dis} />
          </div>
        </div>
        <div class="filter-item">
          <label style="display:flex;align-items:center;gap:6px;cursor:${enabled ? 'pointer' : 'not-allowed'};margin-bottom:6px">
            <input type="checkbox" id="master-auto-renumber" ${ms.autoRenumberOnDrop ? 'checked' : ''} ${dis} />
            <span>Auto-Serial on Drag &amp; Drop</span>
          </label>
          <button type="button" class="btn btn-primary btn-sm" id="btn-master-run-serial" ${dis}>Run Auto-Serial (${visible.length})</button>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;font-size:12px;color:var(--muted)">
        <span>Showing <strong>${visible.length}</strong> staff in current order${enabled ? ' · Drag ⋮⋮ rows or click ↑/↓ to reorder' : ' · Enable Master Edit above to modify'}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-sm" data-master-bulk-stat="pf_enabled:1" ${dis}>All PF On</button>
          <button type="button" class="btn btn-sm" data-master-bulk-stat="pf_enabled:0" ${dis}>All PF Off</button>
          <button type="button" class="btn btn-sm" data-master-bulk-stat="esi_enabled:1" ${dis}>All ESI On</button>
          <button type="button" class="btn btn-sm" data-master-bulk-stat="esi_enabled:0" ${dis}>All ESI Off</button>
          <button type="button" class="btn btn-sm" data-master-bulk-stat="ptax_enabled:1" ${dis}>All P.Tax On</button>
          <button type="button" class="btn btn-sm" data-master-bulk-stat="ptax_enabled:0" ${dis}>All P.Tax Off</button>
        </div>
      </div>

      <div class="table-wrap master-table-wrap" data-no-pan="1">
        <table class="master-editor-table ${enabled ? 'master-edit-active' : ''}" aria-label="Employee Master Editor Table">
          <thead>
            <tr>
              <th style="width:118px">Order</th>
              ${mSortTh('code', 'Emp Code')}
              ${mSortTh('name', 'Employee')}
              ${mSortTh('branch', 'Branch / Dept')}
              ${mSortTh('pf', 'PF', 'num')}
              ${mSortTh('esi', 'ESI', 'num')}
              ${mSortTh('ptax', 'P.Tax', 'num')}
              ${mSortTh('base_gross', 'Base / Fixed CTC (₹)', 'num')}
              ${mSortTh('net_pay', 'Est. In-Hand', 'num')}
              ${mSortTh('ctc', 'Total CTC', 'num')}
            </tr>
          </thead>
          <tbody>
            ${visible.length === 0 ? `
              <tr><td colspan="10" style="text-align:center;padding:24px;color:var(--muted)">No employees match the current Master Editor filter.</td></tr>
            ` : visible.map((raw, idx) => {
              const eff = getEmpMasterEffective(raw);
              const comp = getEmployeeComp(eff);
              const isCtc = comp.mode === 'ctc_reverse';
              const codeChanged = eff.code !== raw.code;
              const justMoved = ms.lastMovedId === raw.id;
              const dragLabel = `${eff.code ? `${eff.code} · ` : ''}${eff.name || ''}`;
              return `
                <tr class="master-row ${justMoved ? 'master-row-dropped' : ''}" data-master-row="${esc(raw.id)}" data-master-label="${esc(dragLabel)}">
                  <td style="white-space:nowrap">
                    <div class="master-order-cell">
                      <span class="master-row-num">${idx + 1}</span>
                      <span class="master-drag-handle ${enabled ? '' : 'disabled'}" data-master-handle="${esc(raw.id)}" title="${enabled ? 'Drag handle to reorder' : 'Enable Master Edit to reorder'}" aria-label="Drag row to reorder">⋮⋮</span>
                      <span class="master-move-btns">
                        <button type="button" class="master-move-btn" data-master-move="up:${esc(raw.id)}" ${!enabled || idx === 0 ? 'disabled' : ''} title="Move Up">↑</button>
                        <button type="button" class="master-move-btn" data-master-move="down:${esc(raw.id)}" ${!enabled || idx === visible.length - 1 ? 'disabled' : ''} title="Move Down">↓</button>
                      </span>
                    </div>
                  </td>
                  <td>
                    <input type="text" class="master-code-input" data-master-code="${esc(raw.id)}" value="${esc(eff.code || '')}" ${dis} />
                    ${codeChanged ? `<div class="master-code-diff">${esc(raw.code)} → ${esc(eff.code)}</div>` : ''}
                  </td>
                  <td>
                    <div class="emp-name">${esc(eff.name)}</div>
                    <div class="emp-sub">${isCtc ? 'CTC Band' : 'Standard Gross'} · ${esc(eff.status)}</div>
                  </td>
                  <td>
                    <div class="dept-main">${esc(eff.branch)}</div>
                    <div class="dept-sub">${esc(eff.department)}</div>
                  </td>
                  <td style="text-align:center">
                    <label class="master-switch"><input type="checkbox" data-master-stat="pf_enabled:${esc(raw.id)}" ${eff.pf_enabled ? 'checked' : ''} ${dis} /><span>${eff.pf_enabled ? 'ON' : 'OFF'}</span></label>
                  </td>
                  <td style="text-align:center">
                    <label class="master-switch"><input type="checkbox" data-master-stat="esi_enabled:${esc(raw.id)}" ${eff.esi_enabled ? 'checked' : ''} ${dis} /><span>${eff.esi_enabled ? 'ON' : 'OFF'}</span></label>
                  </td>
                  <td style="text-align:center">
                    <label class="master-switch"><input type="checkbox" data-master-stat="ptax_enabled:${esc(raw.id)}" ${eff.ptax_enabled ? 'checked' : ''} ${dis} /><span>${eff.ptax_enabled ? 'ON' : 'OFF'}</span></label>
                  </td>
                  <td class="num">
                    <input type="number" class="master-ctc-input" step="100" min="0" data-master-ctc="${esc(raw.id)}" value="${Number(eff.base_gross || 0)}" ${dis} />
                  </td>
                  <td class="num" style="font-weight:600">${fmtINR(comp.net_pay)}</td>
                  <td class="num col-ctc" style="font-weight:700">${fmtINR(comp.ctc)}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderEmployees() {
  const f = state.empFilter;
  const { all, filtered } = getFilteredSortedEmployees();

  const counts = {
    all: all.length,
    active: all.filter((x) => x.e.status === 'active').length,
    inactive: all.filter((x) => x.e.status !== 'active').length,
    hold: all.filter((x) => x.e.status === 'hold').length,
    left: all.filter((x) => x.e.status === 'left').length
  };

  const branches = getActiveBranches();
  const depts = getActiveDepartments();

  const activeFilterCount = [
    f.status !== 'active',
    f.branch !== 'ALL',
    f.dept !== 'ALL',
    f.mode !== 'ALL',
    f.statutory !== 'ALL',
    f.bank !== 'ALL',
    f.minSal !== '',
    f.maxSal !== '',
    String(f.search || '').trim() !== ''
  ].filter(Boolean).length;

  const sumGross = filtered.reduce((s, x) => s + x.comp.gross, 0);
  const sumCtc = filtered.reduce((s, x) => s + x.comp.ctc, 0);
  const sumNet = filtered.reduce((s, x) => s + x.comp.net_pay, 0);
  const readyCnt = filtered.filter((x) => x.comp.bankOk).length;
  const activeFilteredCnt = filtered.filter((x) => x.e.status === 'active').length;

  const sortTh = (key, label, isNum = false) => {
    const isActive = f.sortBy === key;
    const arrow = isActive ? (f.sortDir === 'asc' ? '▲' : '▼') : '⇅';
    const sticky = key === 'name' ? 'col-sticky-emp ' : '';
    return `<th class="${sticky}${isNum ? 'num ' : ''}sort-th ${isActive ? 'sort-active' : ''}" data-emp-sort="${key}" title="Sort by ${label}"><span>${label}</span><span class="sort-ind">${arrow}</span></th>`;
  };

  const empCompanyName = state.store?.company?.name || state.store?.meta?.company_name || 'Active Company';
  return `
    <div class="view">
      <section class="mod-hero mod-hero-indigo">
        <div class="mod-hero-top">
          <div>
            <div class="mod-hero-eyebrow">
              <span class="mod-hero-pill">Staff Master · v3.7 Final</span>
              <span class="mod-hero-pill">${esc(empCompanyName)}</span>
              <span class="mod-hero-pill">${counts.active} Active of ${counts.all}</span>
            </div>
            <h2 class="mod-hero-title">Employees Directory</h2>
            <p class="mod-hero-sub">Manage staff profiles, salary modes, bank readiness, and bulk Excel imports in one place.</p>
          </div>
        </div>
        <div class="mod-hero-kpis">
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Active Staff</div><div class="mod-hero-kpi-val">${activeFilteredCnt} / ${filtered.length}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Bank-Ready</div><div class="mod-hero-kpi-val">${readyCnt} / ${filtered.length}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Monthly Gross</div><div class="mod-hero-kpi-val">${fmtINR(sumGross)}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Monthly CTC</div><div class="mod-hero-kpi-val">${fmtINR(sumCtc)}</div></div>
        </div>
      </section>
      <div class="card">
        <div class="toolbar" style="margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:10px">
          <div class="tab-bar" role="tablist" aria-label="Employees Sections">
            <button type="button" class="tab-btn ${state.empTab !== 'master' ? 'active' : ''}" data-emp-tab="directory">Directory</button>
            <button type="button" class="tab-btn ${state.empTab === 'master' ? 'active' : ''}" data-emp-tab="master">Master Editor (Auto-Serial · PF/ESI/P.Tax · CTC)${state.empMaster.enabled ? ' ●' : ''}</button>
          </div>
        </div>
        ${state.empTab === 'master' ? renderEmployeesMasterTab(counts, branches, depts) : `
        <!-- Quick Status Pills + Add Employee -->
        <div class="toolbar" style="margin-bottom:10px">
          <div class="status-pills" role="group" aria-label="Filter by employee status">
            <button type="button" class="pill-btn ${f.status === 'ALL' ? 'active' : ''}" data-emp-status="ALL">All Staff <span class="pill-cnt">${counts.all}</span></button>
            <button type="button" class="pill-btn ${f.status === 'active' ? 'active' : ''}" data-emp-status="active">Active <span class="pill-cnt">${counts.active}</span></button>
            <button type="button" class="pill-btn ${f.status === 'inactive' ? 'active' : ''}" data-emp-status="inactive">Inactive <span class="pill-cnt">${counts.inactive}</span></button>
            <button type="button" class="pill-btn ${f.status === 'hold' ? 'active' : ''}" data-emp-status="hold">On Hold <span class="pill-cnt">${counts.hold}</span></button>
            <button type="button" class="pill-btn ${f.status === 'left' ? 'active' : ''}" data-emp-status="left">Left <span class="pill-cnt">${counts.left}</span></button>
          </div>
          <div class="toolbar-group">
            ${activeFilterCount > 0 ? `<button type="button" class="btn btn-sm" id="btn-emp-reset">Reset Filters (${activeFilterCount})</button>` : ''}
            ${(state.selectedEmpIds || []).length > 0 ? `<button type="button" class="btn btn-sm" id="btn-emp-bulk-edit" style="background:#0f766e;color:#fff;border-color:#0f766e">Bulk Edit Selected (${state.selectedEmpIds.length})</button>` : ''}
            <button type="button" class="btn btn-sm" id="btn-emp-bulk-hub" style="background:#1d4ed8;color:#fff;border-color:#1d4ed8">Bulk Update Existing Staff</button>
            <a class="btn btn-sm" href="/api/employees/bulk/export-xlsx${(window.HRMS_V2?.state?.user?.role === 'super_admin' || window.HRMS_V2?.state?.user?.role === 'hr_admin') ? '?unmask=1' : '?unmask=0'}" download>Export All Columns (.xlsx)</a>
            <a class="btn btn-sm" href="/api/employees/bulk/sample-xlsx" download>Sample Excel</a>
            <button type="button" class="btn btn-primary btn-sm" id="btn-add-emp">+ Add Employee</button>
          </div>
        </div>
        <div class="saved-views-bar">
          <span style="font-size:11.5px;font-weight:600;color:var(--muted);align-self:center">Saved Views:</span>
          <button type="button" class="saved-view-chip" data-saved-view="missing_bank">Missing Bank / IFSC</button>
          <button type="button" class="saved-view-chip" data-saved-view="reverse_ctc">Reverse CTC Band</button>
          <button type="button" class="saved-view-chip" data-saved-view="pf_covered">EPFO PF Covered</button>
          <button type="button" class="saved-view-chip" data-saved-view="esi_covered">ESIC Covered</button>
          <button type="button" class="saved-view-chip" data-saved-view="high_ctc">Top Earners (₹25k+)</button>
        </div>

        <!-- Advanced Search & Multi-Facet Filter Grid -->
        <div class="filter-tray filter-grid">
          <div class="filter-item filter-search">
            <label for="emp-search">Advanced Search</label>
            <input type="text" id="emp-search" placeholder="Search name, code, branch, dept, bank A/C, IFSC, DOJ, salary…" value="${esc(f.search)}" />
          </div>
          <div class="filter-item">
            <label for="emp-branch">Branch</label>
            <select id="emp-branch">
              <option value="ALL">All Branches</option>
              ${branches.map((b) => `<option value="${esc(b)}" ${f.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
          </div>
          <div class="filter-item">
            <label for="emp-dept">Department</label>
            <select id="emp-dept">
              <option value="ALL">All Departments</option>
              ${depts.map((d) => `<option value="${esc(d)}" ${f.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
            </select>
          </div>
          <div class="filter-item">
            <label for="emp-mode">Salary Mode</label>
            <select id="emp-mode">
              <option value="ALL" ${f.mode === 'ALL' ? 'selected' : ''}>All Modes</option>
              <option value="ctc_reverse" ${f.mode === 'ctc_reverse' ? 'selected' : ''}>Reverse CTC Band</option>
              <option value="gross" ${f.mode === 'gross' ? 'selected' : ''}>Standard Gross</option>
            </select>
          </div>
          <div class="filter-item">
            <label for="emp-statutory">Statutory</label>
            <select id="emp-statutory">
              <option value="ALL" ${f.statutory === 'ALL' ? 'selected' : ''}>All Statutory</option>
              <option value="pf" ${f.statutory === 'pf' ? 'selected' : ''}>PF Enabled</option>
              <option value="esi" ${f.statutory === 'esi' ? 'selected' : ''}>ESI Enabled</option>
              <option value="ptax" ${f.statutory === 'ptax' ? 'selected' : ''}>P.Tax Enabled</option>
              <option value="any" ${f.statutory === 'any' ? 'selected' : ''}>Any Statutory</option>
              <option value="none" ${f.statutory === 'none' ? 'selected' : ''}>No Statutory</option>
            </select>
          </div>
          <div class="filter-item">
            <label for="emp-bank">Bank Status</label>
            <select id="emp-bank">
              <option value="ALL" ${f.bank === 'ALL' ? 'selected' : ''}>All Bank</option>
              <option value="ready" ${f.bank === 'ready' ? 'selected' : ''}>Ready</option>
              <option value="missing" ${f.bank === 'missing' ? 'selected' : ''}>Missing / Check</option>
            </select>
          </div>
          <div class="filter-item">
            <label>CTC Range (₹)</label>
            <div class="range-inputs">
              <input type="number" id="emp-min-sal" placeholder="Min" value="${esc(f.minSal)}" aria-label="Minimum Monthly CTC" />
              <input type="number" id="emp-max-sal" placeholder="Max" value="${esc(f.maxSal)}" aria-label="Maximum Monthly CTC" />
            </div>
          </div>
          <div class="filter-item">
            <label for="emp-sort-by">Sort By</label>
            <div class="sort-controls">
              <select id="emp-sort-by">
                <option value="name" ${f.sortBy === 'name' ? 'selected' : ''}>Name</option>
                <option value="code" ${f.sortBy === 'code' ? 'selected' : ''}>Employee Code</option>
                <option value="branch" ${f.sortBy === 'branch' ? 'selected' : ''}>Branch</option>
                <option value="department" ${f.sortBy === 'department' ? 'selected' : ''}>Department</option>
                <option value="doj" ${f.sortBy === 'doj' ? 'selected' : ''}>Joining Date (DOJ)</option>
                <option value="dol" ${f.sortBy === 'dol' ? 'selected' : ''}>Leaving Date (DOL)</option>
                <option value="mode" ${f.sortBy === 'mode' ? 'selected' : ''}>Salary Mode</option>
                <option value="gross" ${f.sortBy === 'gross' ? 'selected' : ''}>Gross Salary</option>
                <option value="ctc" ${f.sortBy === 'ctc' ? 'selected' : ''}>Monthly CTC</option>
                <option value="net_pay" ${f.sortBy === 'net_pay' ? 'selected' : ''}>Est. In-Hand</option>
                <option value="balance_cl" ${f.sortBy === 'balance_cl' ? 'selected' : ''}>CL Balance</option>
                <option value="bank" ${f.sortBy === 'bank' ? 'selected' : ''}>Bank Readiness</option>
                <option value="status" ${f.sortBy === 'status' ? 'selected' : ''}>Status</option>
              </select>
              <button type="button" class="btn btn-sm" id="btn-emp-sort-dir" title="Toggle ascending or descending">${f.sortDir === 'asc' ? '▲ Asc' : '▼ Desc'}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- One-Page Gross & Monthly CTC Summary Strip -->
      <div class="summary-strip" style="margin-top:14px">
        <div>
          <div class="summary-item-label">Showing Staff</div>
          <div class="summary-item-val">${filtered.length} <span style="font-size:12px;font-weight:500;color:var(--ink-2)">/ ${counts.all} (${activeFilteredCnt} active)</span></div>
        </div>
        <div>
          <div class="summary-item-label">Total Monthly Gross</div>
          <div class="summary-item-val">${fmtINR(sumGross)}</div>
        </div>
        <div>
          <div class="summary-item-label">Total Monthly CTC</div>
          <div class="summary-item-val accent">${fmtINR(sumCtc)}</div>
        </div>
        <div>
          <div class="summary-item-label">Est. Monthly In-Hand</div>
          <div class="summary-item-val">${fmtINR(sumNet)}</div>
        </div>
        <div>
          <div class="summary-item-label">Bank Readiness</div>
          <div class="summary-item-val">${readyCnt} <span style="font-size:12px;font-weight:500;color:var(--ink-2)">ready · ${filtered.length - readyCnt} missing</span></div>
        </div>
      </div>

      <!-- Compact 3-Layer Mobile Employee Cards (visible on phones <= 768px) -->
      <div class="emp-mobile-cards" aria-label="Employees mobile list">
        ${filtered.length === 0 ? `
          <div class="emp-mcard emp-mcard-empty">
            <div>No employees match your current filters.</div>
            <button type="button" class="btn btn-sm" id="btn-emp-reset-empty-mob">Reset All Filters</button>
          </div>
        ` : filtered.map(({ e, comp }, idx) => {
          const isCtc = comp.mode === 'ctc_reverse';
          const parts = String(e.name || 'S').trim().split(/\s+/).filter(Boolean);
          const initials = (parts.length >= 2 ? (parts[0][0] + parts[parts.length - 1][0]) : String(e.name || 'S').slice(0, 2)).toUpperCase();
          const toneIdx = idx % 5;
          const stCls = e.status === 'active' ? 'badge-pass' : e.status === 'hold' ? 'badge-warn' : 'badge-risk';
          const ringCls = e.status === 'active' ? 'ring-active' : e.status === 'hold' ? 'ring-hold' : 'ring-left';
          const statChips = [
            e.pf_enabled ? 'PF' : '',
            e.esi_enabled ? 'ESI' : '',
            e.ptax_enabled ? 'PT' : ''
          ].filter(Boolean);
          return `
            <article class="emp-mcard" data-mcard-360="${esc(e.id)}" style="--mcard-i:${Math.min(idx, 8)}">
              <div class="emp-mcard-top">
                <label class="emp-mcard-chk-wrap" aria-label="Select ${esc(e.name)}">
                  <input type="checkbox" data-emp-chk="${esc(e.id)}" ${(state.selectedEmpIds || []).includes(e.id) ? 'checked' : ''} />
                </label>
                <div class="emp-mcard-avatar tone-${toneIdx} ${ringCls}" aria-hidden="true">${esc(initials)}</div>
                <div class="emp-mcard-id">
                  <div class="emp-mcard-name">${esc(e.name)}</div>
                  <div class="emp-mcard-sub"><span class="mono">${esc(e.code)}</span> &middot; ${esc(e.branch)} &middot; ${esc(e.department)}</div>
                </div>
                <span class="badge ${stCls} emp-mcard-status">${esc(e.status)}</span>
              </div>
              <div class="emp-mcard-kpis">
                <div class="emp-mkpi">
                  <span class="emp-mkpi-lbl">Monthly CTC</span>
                  <span class="emp-mkpi-val accent">${fmtINR(comp.ctc)}</span>
                </div>
                <div class="emp-mkpi">
                  <span class="emp-mkpi-lbl">In-Hand</span>
                  <span class="emp-mkpi-val">${fmtINR(comp.net_pay)}</span>
                </div>
                <div class="emp-mkpi">
                  <span class="emp-mkpi-lbl">Bank</span>
                  <span class="emp-mkpi-bank ${comp.bankOk ? 'ok' : 'miss'}"><i aria-hidden="true"></i>${comp.bankOk ? 'Ready' : 'Missing'}</span>
                </div>
              </div>
              <div class="emp-mcard-foot">
                <div class="emp-mcard-tags">
                  <span class="emp-mtag ${isCtc ? 'mtag-ctc' : 'mtag-gross'}">${isCtc ? 'Reverse CTC' : 'Gross'}</span>
                  ${statChips.length ? statChips.map((c) => `<span class="emp-mtag">${c}</span>`).join('') : '<span class="emp-mtag mtag-muted">No Stat</span>'}
                  <span class="emp-mtag mtag-muted">CL ${e.balance_cl ?? 12}</span>
                </div>
                <div class="emp-mcard-actions">
                  <button type="button" class="btn btn-sm emp-mbtn" data-emp-360="${esc(e.id)}">360&deg;</button>
                  <button type="button" class="btn btn-sm btn-primary emp-mbtn" data-edit-emp="${esc(e.id)}">Edit</button>
                </div>
              </div>
            </article>
          `;
        }).join('')}
      </div>

      <!-- Sortable Employees Table with Gross & Monthly CTC Side by Side -->
      <div class="table-wrap emp-table-wrap" style="margin-top:14px">
        <table class="responsive-table emp-table">
          <thead>
            <tr>
              <th style="width:32px"><input type="checkbox" id="emp-select-all" aria-label="Select all filtered employees" /></th>
              ${sortTh('code', 'Code')}
              ${sortTh('name', 'Employee')}
              ${sortTh('branch', 'Branch / Dept')}
              ${sortTh('mode', 'Mode')}
              ${sortTh('gross', 'Gross Salary', true)}
              ${sortTh('ctc', 'Monthly CTC', true)}
              <th>Statutory</th>
              ${sortTh('balance_cl', 'CL Bal', true)}
              ${sortTh('bank', 'Bank')}
              ${sortTh('status', 'Status')}
              <th>Edit</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `
              <tr>
                <td colspan="12" style="text-align:center;padding:28px 16px;color:var(--muted)">
                  No employees match your current filters.
                  <div style="margin-top:10px"><button type="button" class="btn btn-sm" id="btn-emp-reset-empty">Reset All Filters</button></div>
                </td>
              </tr>
            ` : filtered.map(({ e, comp }) => {
              const isCtc = comp.mode === 'ctc_reverse';
              const orgStat = comp.pf_com + comp.esi_com;
              return `
                <tr>
                  <td data-label="Select"><input type="checkbox" data-emp-chk="${e.id}" ${(state.selectedEmpIds || []).includes(e.id) ? 'checked' : ''} aria-label="Select ${esc(e.name)}" /></td>
                <td data-label="Code" class="mono">${esc(e.code)}</td>
                  <td data-label="Employee" class="col-sticky-emp">
                    <div class="emp-name">${esc(e.name)}</div>
                    <div class="emp-sub">DOJ: ${esc(e.doj || '—')}${e.dol ? ` · <span style="color:var(--risk-ink);font-weight:600">DOL: ${esc(e.dol)}</span>` : (e.status !== 'active' ? ' · <span style="color:var(--warn-ink);font-weight:600">DOL Needed</span>' : '')}</div>
                  </td>
                  <td data-label="Branch / Dept">
                    <div class="dept-main">${esc(e.branch)}</div>
                    <div class="dept-sub">${esc(e.department)}</div>
                  </td>
                  <td data-label="Mode">${isCtc ? '<span class="badge badge-pass">Reverse CTC</span>' : '<span class="badge badge-info">Gross</span>'}</td>
                  <td data-label="Gross Salary" class="num">
                    <div style="font-weight:600">${fmtINR(comp.gross)}</div>
                    <div class="dept-sub">In-Hand: ${fmtINR(comp.net_pay)}</div>
                  </td>
                  <td data-label="Monthly CTC" class="num col-ctc">
                    <div>${fmtINR(comp.ctc)}</div>
                    <div class="dept-sub" style="font-weight:500">${orgStat > 0 ? `+${fmtINR(orgStat)} Org PF/ESI` : 'All-Inclusive'}</div>
                  </td>
                  <td data-label="Statutory">
                    ${e.pf_enabled ? '<span class="badge badge-info">PF</span>' : ''}
                    ${e.esi_enabled ? '<span class="badge badge-info">ESI</span>' : ''}
                    ${e.ptax_enabled ? '<span class="badge badge-info">PTax</span>' : ''}
                    ${!e.pf_enabled && !e.esi_enabled && !e.ptax_enabled ? '<span style="color:var(--muted);font-size:12px">None</span>' : ''}
                  </td>
                  <td data-label="CL Balance" class="num">${e.balance_cl ?? 12}</td>
                  <td data-label="Bank">
                    ${comp.bankOk
                      ? `<span class="badge badge-pass">Ready</span><div class="emp-sub mono">${esc(e.ifsc)}</div>`
                      : `<span class="badge badge-warn">Missing</span>`}
                  </td>
                  <td data-label="Status"><span class="badge ${e.status === 'active' ? 'badge-pass' : e.status === 'hold' ? 'badge-warn' : 'badge-risk'}">${esc(e.status)}</span></td>
                  <td data-label="Action" style="white-space:nowrap"><button type="button" class="btn btn-sm" data-emp-360="${e.id}" title="Employee 360° Inspector & PII Vault">360°</button> <button type="button" class="btn btn-sm" data-edit-emp="${e.id}">Edit</button></td>
                </tr>
              `;
            }).join('')}
          </tbody>
          ${filtered.length > 0 ? `
            <tfoot>
              <tr>
                <td colspan="5">TOTAL (${filtered.length} employees)</td>
                <td class="num">${fmtINR(sumGross)}</td>
                <td class="num" style="color:var(--accent);font-size:14px">${fmtINR(sumCtc)}</td>
                <td colspan="5" class="num" style="font-size:12px;color:var(--ink-2)">Est. In-Hand Total: ${fmtINR(sumNet)}</td>
              </tr>
            </tfoot>
          ` : ''}
        </table>
        `}
      </div>
    </div>
  `;
}

// ---------- FY Increments (Apr–Mar) & Year-on-Year (YoY) Engine ----------
function parseFyStartYear(fy) {
  const m = String(fy || '').match(/(\d{4})/);
  return m ? Number(m[1]) : 2026;
}

function formatFy(startYear) {
  return `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

function getFyMonths(fy) {
  const y = parseFyStartYear(fy);
  const out = [];
  for (let m = 4; m <= 12; m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  for (let m = 1; m <= 3; m++) out.push(`${y + 1}-${String(m).padStart(2, '0')}`);
  return out;
}

function getAllFiscalYears() {
  const set = new Set(['FY 2025-26', 'FY 2026-27', 'FY 2027-28']);
  (state.store?.policies?.fiscal_years || []).forEach((fy) => set.add(fy));
  (state.store?.increments || []).forEach((r) => { if (r.fy) set.add(r.fy); });
  return [...set].sort((a, b) => parseFyStartYear(a) - parseFyStartYear(b));
}

function ensureIncrementsStore() {
  if (!state.store) return;
  if (!Array.isArray(state.store.policies.fiscal_years)) {
    state.store.policies.fiscal_years = ['FY 2025-26', 'FY 2026-27', 'FY 2027-28'];
  }
  if (!Array.isArray(state.store.increments)) {
    const seeded = [];
    for (const e of (state.store.employees || [])) {
      const base = Number(e.base_gross) || 0;
      const inc25 = Number(e.inc_25_26) || 0;
      const inc26 = Number(e.inc_26_27) || 0;
      if (inc25 > 0) {
        const prev = base;
        const nextCtc = prev + inc25;
        const mode = getSalaryMode(null, e);
        const st = mode === 'ctc_reverse' ? solveReverseCTC(nextCtc, e, state.store.policies) : getStatutoryForGross(nextCtc, e, state.store.policies);
        seeded.push({
          id: `inc-2526-${e.id}`,
          employee_id: e.id,
          fy: 'FY 2025-26',
          effective_month: '2025-04',
          prev_ctc: prev,
          increment_amount: inc25,
          increment_pct: prev > 0 ? Math.round((inc25 / prev) * 1000) / 10 : 0,
          new_ctc: st.total_ctc,
          new_gross: mode === 'ctc_reverse' ? st.gross : nextCtc,
          new_in_hand: st.net_pay,
          mode,
          applied_to_ctc: false,
          source: 'excel_legacy',
          remarks: 'Imported from 2026 Excel (Inc 25-26)',
          updated_at: new Date().toISOString()
        });
      }
      if (inc26 > 0) {
        const prev = base + inc25;
        const nextCtc = prev + inc26;
        const mode = getSalaryMode(null, e);
        const st = mode === 'ctc_reverse' ? solveReverseCTC(nextCtc, e, state.store.policies) : getStatutoryForGross(nextCtc, e, state.store.policies);
        seeded.push({
          id: `inc-2627-${e.id}`,
          employee_id: e.id,
          fy: 'FY 2026-27',
          effective_month: '2026-04',
          prev_ctc: prev,
          increment_amount: inc26,
          increment_pct: prev > 0 ? Math.round((inc26 / prev) * 1000) / 10 : 0,
          new_ctc: st.total_ctc,
          new_gross: mode === 'ctc_reverse' ? st.gross : nextCtc,
          new_in_hand: st.net_pay,
          mode,
          applied_to_ctc: false,
          source: 'excel_legacy',
          remarks: 'Imported from 2026 Excel (Inc 26-27)',
          updated_at: new Date().toISOString()
        });
      }
    }
    state.store.increments = seeded;
  }
}

function computeCompForBase(baseAmount, emp) {
  const p = state.store.policies;
  const mode = getSalaryMode(null, emp);
  const base = Math.max(0, roundMoney(baseAmount));
  if (mode === 'ctc_reverse') {
    const rev = solveReverseCTC(base, emp, p);
    return { mode, gross: rev.gross, ctc: rev.total_ctc, net_pay: rev.net_pay, pf_emp: rev.pf_emp, pf_com: rev.pf_com, esi_emp: rev.esi_emp, esi_com: rev.esi_com, ptax: rev.ptax };
  }
  const st = getStatutoryForGross(base, emp, p);
  return { mode, gross: base, ctc: st.total_ctc, net_pay: st.net_pay, pf_emp: st.pf_emp, pf_com: st.pf_com, esi_emp: st.esi_emp, esi_com: st.esi_com, ptax: st.ptax };
}

function applyIncrementRecord({ empId, fy, effectiveMonth, amount, autoAdjustCtc = true, syncPayroll = true, remarks = '' }) {
  ensureIncrementsStore();
  const e = getEmpMap().get(empId);
  if (!e) return null;
  const incAmt = Math.max(0, roundMoney(amount));
  const existing = state.store.increments.find((r) => r.employee_id === empId && r.fy === fy);

  const oldAppliedAmt = existing && existing.applied_to_ctc ? Number(existing.increment_amount || 0) : 0;
  const prevBase = Math.max(0, roundMoney(Number(e.base_gross || 0) - oldAppliedAmt));
  const newBase = autoAdjustCtc ? roundMoney(prevBase + incAmt) : prevBase;

  if (autoAdjustCtc) {
    e.base_gross = newBase;
    if (fy === 'FY 2025-26' && Number(e.inc_25_26) > 0) e.inc_25_26 = 0;
    if (fy === 'FY 2026-27' && Number(e.inc_26_27) > 0) e.inc_26_27 = 0;
  } else if (oldAppliedAmt > 0) {
    e.base_gross = prevBase;
  }

  const prevComp = computeCompForBase(prevBase, e);
  const targetForComp = autoAdjustCtc ? newBase : (prevBase + incAmt);
  const newComp = computeCompForBase(targetForComp, e);
  const pct = prevComp.ctc > 0 ? Math.round((incAmt / prevComp.ctc) * 1000) / 10 : 0;

  const record = {
    id: existing?.id || `inc-${parseFyStartYear(fy)}-${empId}-${Date.now()}`,
    employee_id: empId,
    fy,
    effective_month: effectiveMonth || `${parseFyStartYear(fy)}-04`,
    prev_ctc: prevComp.ctc,
    increment_amount: incAmt,
    increment_pct: pct,
    new_ctc: newComp.ctc,
    new_gross: newComp.gross,
    new_in_hand: newComp.net_pay,
    mode: newComp.mode,
    applied_to_ctc: Boolean(autoAdjustCtc),
    source: 'hrms',
    remarks: String(remarks || '').trim() || `Annual ${fy} Increment`,
    updated_at: new Date().toISOString()
  };

  if (existing) {
    Object.assign(existing, record);
  } else {
    state.store.increments.push(record);
  }

  if (!state.store.policies.fiscal_years.includes(fy)) {
    state.store.policies.fiscal_years.push(fy);
  }

  let syncedMonths = 0;
  let skippedLocked = 0;
  if (syncPayroll && autoAdjustCtc) {
    const eff = record.effective_month;
    for (const ym of Object.keys(state.store.payroll_months || {}).sort()) {
      if (ym >= eff) {
        const mobj = state.store.payroll_months[ym];
        if (isMonthLocked(mobj)) {
          skippedLocked += 1;
          continue;
        }
        const pr = mobj.records.find((r) => r.employee_id === empId);
        if (pr) {
          pr.base_gross = e.base_gross;
          pr.salary_mode = getSalaryMode(pr, e);
          if (fy === 'FY 2025-26') pr.inc_25_26 = 0;
          if (fy === 'FY 2026-27') pr.inc_26_27 = 0;
          recalcRecord(pr, mobj, e, false);
          syncedMonths += 1;
        }
      }
    }
  }

  return { record, syncedMonths, skippedLocked };
}

function deleteIncrementRecord(incId) {
  ensureIncrementsStore();
  const idx = state.store.increments.findIndex((r) => r.id === incId);
  if (idx === -1) return;
  const rec = state.store.increments[idx];
  const e = getEmpMap().get(rec.employee_id);
  if (e && rec.applied_to_ctc) {
    e.base_gross = Math.max(0, roundMoney(Number(e.base_gross || 0) - Number(rec.increment_amount || 0)));
    for (const ym of Object.keys(state.store.payroll_months || {}).sort()) {
      if (ym >= (rec.effective_month || '')) {
        const mobj = state.store.payroll_months[ym];
        if (isMonthLocked(mobj)) continue;
        const pr = mobj.records.find((r) => r.employee_id === e.id);
        if (pr) {
          pr.base_gross = e.base_gross;
          recalcRecord(pr, mobj, e, false);
        }
      }
    }
  }
  state.store.increments.splice(idx, 1);
}

function exportIncrementsCSV(kind) {
  ensureIncrementsStore();
  const fys = getAllFiscalYears();
  const rows = [];
  let filename = '';

  if (kind === 'yoy') {
    filename = 'HRMS_Increments_YoY_Report.csv';
    const header = ['Code', 'Employee', 'Branch', 'Department', 'Status', 'Mode', 'Starting CTC'];
    fys.forEach((fy) => { header.push(`${fy} Inc (INR)`, `${fy} Inc (%)`); });
    header.push('Current Monthly CTC', 'Current Gross', 'Cumulative Increment (INR)', 'Cumulative Growth (%)');
    rows.push(header);

    for (const e of (state.store.employees || [])) {
      const comp = getEmployeeComp(e);
      const empIncs = state.store.increments.filter((r) => r.employee_id === e.id);
      const appliedSum = empIncs.filter((r) => r.applied_to_ctc).reduce((s, r) => s + Number(r.increment_amount || 0), 0);
      const totalInc = empIncs.reduce((s, r) => s + Number(r.increment_amount || 0), 0);
      const startCtc = Math.max(0, comp.ctc - appliedSum);
      const cumPct = startCtc > 0 ? Math.round((totalInc / startCtc) * 1000) / 10 : 0;
      const line = [e.code, e.name, e.branch, e.department, e.status, comp.mode, startCtc];
      fys.forEach((fy) => {
        const hit = empIncs.find((r) => r.fy === fy);
        line.push(hit ? hit.increment_amount : 0, hit ? `${hit.increment_pct}%` : '0%');
      });
      line.push(comp.ctc, comp.gross, totalInc, `${cumPct}%`);
      rows.push(line);
    }
  } else {
    const fy = state.incState.fy;
    filename = `HRMS_Increments_${fy.replace(/\s+/g, '_')}.csv`;
    rows.push(['FY', 'Code', 'Employee', 'Branch', 'Department', 'Mode', 'Prev CTC', 'Increment (INR)', 'Increment (%)', 'New CTC', 'Auto Reverse Gross', 'Est In-Hand', 'Effective Month', 'Auto-Adjusted CTC', 'Remarks']);
    for (const e of (state.store.employees || [])) {
      const hit = state.store.increments.find((r) => r.employee_id === e.id && r.fy === fy);
      const comp = getEmployeeComp(e);
      rows.push([
        fy, e.code, e.name, e.branch, e.department, comp.mode,
        hit ? hit.prev_ctc : comp.ctc,
        hit ? hit.increment_amount : 0,
        hit ? `${hit.increment_pct}%` : '0%',
        hit ? hit.new_ctc : comp.ctc,
        hit ? hit.new_gross : comp.gross,
        hit ? hit.new_in_hand : comp.net_pay,
        hit ? hit.effective_month : '',
        hit ? (hit.applied_to_ctc ? 'Yes' : 'Legacy') : 'No',
        hit ? hit.remarks : ''
      ]);
    }
  }

  const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported ${filename}`);
}

function renderIncrements() {
  ensureIncrementsStore();
  const s = state.incState;
  const fys = getAllFiscalYears();
  if (!fys.includes(s.fy)) s.fy = fys[fys.length - 1];
  const allEmps = state.store.employees || [];
  const activeEmps = allEmps.filter((e) => e.status === 'active');
  const branches = getActiveBranches();
  const depts = getActiveDepartments();

  const fyIncs = state.store.increments.filter((r) => r.fy === s.fy);
  const fyIncMap = new Map(fyIncs.map((r) => [r.employee_id, r]));
  const totalMonthlyInc = fyIncs.reduce((acc, r) => acc + Number(r.increment_amount || 0), 0);
  const annualImpact = totalMonthlyInc * 12;
  const avgPct = fyIncs.length > 0
    ? Math.round((fyIncs.reduce((acc, r) => acc + Number(r.increment_pct || 0), 0) / fyIncs.length) * 10) / 10
    : 0;
  const projectedMonthlyCtc = activeEmps.reduce((acc, e) => acc + getEmployeeComp(e).ctc, 0);

  const q = String(s.search || '').trim().toLowerCase();
  const regRows = allEmps.map((e) => {
    const comp = getEmployeeComp(e);
    const inc = fyIncMap.get(e.id) || null;
    const prevCtc = inc ? Number(inc.prev_ctc) : comp.ctc;
    const incAmt = inc ? Number(inc.increment_amount) : 0;
    const incPct = inc ? Number(inc.increment_pct) : 0;
    const newCtc = inc ? Number(inc.new_ctc) : comp.ctc;
    const newGross = inc ? Number(inc.new_gross) : comp.gross;
    const newInHand = inc ? Number(inc.new_in_hand) : comp.net_pay;
    return { e, comp, inc, prevCtc, incAmt, incPct, newCtc, newGross, newInHand };
  }).filter((row) => {
    if (s.branch !== 'ALL' && row.e.branch !== s.branch) return false;
    if (s.dept !== 'ALL' && row.e.department !== s.dept) return false;
    if (s.status === 'incremented' && !row.inc) return false;
    if (s.status === 'pending' && (row.inc || row.e.status !== 'active')) return false;
    if (q) {
      const hay = `${row.e.name} ${row.e.code} ${row.e.branch} ${row.e.department} ${row.inc?.remarks || ''} ${row.inc?.effective_month || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = s.sortDir === 'desc' ? -1 : 1;
  const strCmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
  regRows.sort((A, B) => {
    let cmp = 0;
    switch (s.sortBy) {
      case 'inc_amt': cmp = A.incAmt - B.incAmt; break;
      case 'inc_pct': cmp = A.incPct - B.incPct; break;
      case 'prev_ctc': cmp = A.prevCtc - B.prevCtc; break;
      case 'new_ctc': cmp = A.newCtc - B.newCtc; break;
      case 'new_gross': cmp = A.newGross - B.newGross; break;
      case 'new_in_hand': cmp = A.newInHand - B.newInHand; break;
      case 'branch': cmp = strCmp(A.e.branch, B.e.branch); break;
      case 'name':
      default: cmp = strCmp(A.e.name, B.e.name); break;
    }
    if (cmp === 0) cmp = strCmp(A.e.name, B.e.name);
    return cmp * dir;
  });

  const regTotals = regRows.reduce((acc, r) => ({
    prev: acc.prev + r.prevCtc,
    inc: acc.inc + r.incAmt,
    next: acc.next + r.newCtc,
    gross: acc.gross + r.newGross,
    inHand: acc.inHand + r.newInHand
  }), { prev: 0, inc: 0, next: 0, gross: 0, inHand: 0 });

  const yoySummary = fys.map((fy, idx) => {
    const list = state.store.increments.filter((r) => r.fy === fy);
    const monthlyInc = list.reduce((a, r) => a + Number(r.increment_amount || 0), 0);
    const avgP = list.length > 0 ? Math.round((list.reduce((a, r) => a + Number(r.increment_pct || 0), 0) / list.length) * 10) / 10 : 0;
    return { fy, count: list.length, monthlyInc, annualInc: monthlyInc * 12, avgPct: avgP, idx };
  });
  const maxAnnualInc = Math.max(1, ...yoySummary.map((y) => y.annualInc));

  const yoyMatrixRows = allEmps.map((e) => {
    const comp = getEmployeeComp(e);
    const byFy = {};
    let totalInc = 0;
    let appliedSum = 0;
    fys.forEach((fy) => {
      const hit = state.store.increments.find((r) => r.employee_id === e.id && r.fy === fy) || null;
      byFy[fy] = hit;
      if (hit) {
        totalInc += Number(hit.increment_amount || 0);
        if (hit.applied_to_ctc) appliedSum += Number(hit.increment_amount || 0);
      }
    });
    const startCtc = Math.max(0, comp.ctc - appliedSum);
    const cumPct = startCtc > 0 ? Math.round((totalInc / startCtc) * 1000) / 10 : 0;
    return { e, comp, byFy, startCtc, totalInc, cumPct };
  }).filter((row) => {
    if (s.branch !== 'ALL' && row.e.branch !== s.branch) return false;
    if (s.dept !== 'ALL' && row.e.department !== s.dept) return false;
    if (s.yoyOnlyInc && row.totalInc <= 0) return false;
    if (q && !`${row.e.name} ${row.e.code} ${row.e.branch} ${row.e.department}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const yoyDir = s.yoySortDir === 'desc' ? -1 : 1;
  yoyMatrixRows.sort((A, B) => {
    let cmp = 0;
    switch (s.yoySortBy) {
      case 'branch': cmp = strCmp(A.e.branch, B.e.branch); break;
      case 'start_ctc': cmp = A.startCtc - B.startCtc; break;
      case 'current_ctc': cmp = A.comp.ctc - B.comp.ctc; break;
      case 'cum_pct': cmp = A.cumPct - B.cumPct; break;
      case 'name': cmp = strCmp(A.e.name, B.e.name); break;
      case 'total_inc':
      default: cmp = A.totalInc - B.totalInc; break;
    }
    if (cmp === 0) cmp = strCmp(A.e.name, B.e.name);
    return cmp * yoyDir;
  });

  const incActiveFilters = [
    s.branch !== 'ALL',
    s.dept !== 'ALL',
    s.status !== 'ALL',
    s.yoyOnlyInc,
    q !== ''
  ].filter(Boolean).length;

  const incSortTh = (key, label, isNum = false) => {
    const isActive = s.sortBy === key;
    const arrow = isActive ? (s.sortDir === 'asc' ? '▲' : '▼') : '⇅';
    const sticky = key === 'name' ? 'col-sticky-emp ' : '';
    return `<th class="${sticky}${isNum ? 'num ' : ''}sort-th ${isActive ? 'sort-active' : ''}" data-inc-sort="${key}" title="Sort by ${label}"><span>${label}</span><span class="sort-ind">${arrow}</span></th>`;
  };

  const incCompanyName = state.store?.company?.name || state.store?.meta?.company_name || 'Active Company';
  return `
    <div class="view">
      <section class="mod-hero mod-hero-teal">
        <div class="mod-hero-top">
          <div>
            <div class="mod-hero-eyebrow">
              <span class="mod-hero-pill">Appraisals &amp; YoY · v3.7 Final</span>
              <span class="mod-hero-pill">${esc(incCompanyName)}</span>
              <span class="mod-hero-pill">${esc(s.fy)}</span>
            </div>
            <h2 class="mod-hero-title">Salary Raises &amp; Growth</h2>
            <p class="mod-hero-sub">Plan annual Apr–Mar appraisals and compare year-on-year CTC growth with automatic Reverse CTC sync.</p>
          </div>
        </div>
        <div class="mod-hero-kpis">
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Incremented</div><div class="mod-hero-kpi-val">${fyIncs.length} / ${activeEmps.length}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Monthly Hike</div><div class="mod-hero-kpi-val">${fmtINR(totalMonthlyInc)}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Annual Impact</div><div class="mod-hero-kpi-val">${fmtINR(annualImpact)}</div></div>
          <div class="mod-hero-kpi"><div class="mod-hero-kpi-lbl">Avg Hike %</div><div class="mod-hero-kpi-val">${avgPct}%</div></div>
        </div>
      </section>
      <div class="card">
        <div class="toolbar">
          <div class="status-pills" role="group" aria-label="Select Financial Year (Apr–Mar)">
            ${fys.map((fy) => {
              const cnt = state.store.increments.filter((r) => r.fy === fy).length;
              return `<button type="button" class="pill-btn ${s.fy === fy ? 'active' : ''}" data-inc-fy="${esc(fy)}">${esc(fy)} <span class="pill-cnt">${cnt}</span></button>`;
            }).join('')}
            <button type="button" class="btn btn-sm" id="btn-add-next-fy" title="Add next Apr–Mar Financial Year">+ Next FY</button>
          </div>
          <div class="toolbar-group">
            <div class="tab-bar" role="tablist">
              <button type="button" class="tab-btn ${s.tab === 'register' ? 'active' : ''}" data-inc-tab="register">Salary Raise History</button>
              <button type="button" class="tab-btn ${s.tab === 'yoy' ? 'active' : ''}" data-inc-tab="yoy">Yearly Growth Comparison</button>
            </div>
            ${incActiveFilters > 0 ? `<button type="button" class="btn btn-sm" id="btn-inc-reset">Reset Filters (${incActiveFilters})</button>` : ''}
            <button type="button" class="btn btn-sm" id="btn-bulk-inc">Bulk FY Increment</button>
            <button type="button" class="btn btn-sm" id="btn-export-inc">Export CSV</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-new-inc">+ Add Increment</button>
          </div>
        </div>

        <div class="filter-tray">
          <div class="filter-grid filter-grid-5">
            <div class="filter-item">
              <label for="inc-search">Search Employee</label>
              <input type="text" id="inc-search" placeholder="Name, code, remark…" value="${esc(s.search)}" />
            </div>
            <div class="filter-item">
              <label for="inc-branch">Branch</label>
              <select id="inc-branch">
                <option value="ALL">All Branches</option>
                ${branches.map((b) => `<option value="${esc(b)}" ${s.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
              </select>
            </div>
            <div class="filter-item">
              <label for="inc-dept">Department</label>
              <select id="inc-dept">
                <option value="ALL">All Departments</option>
                ${depts.map((d) => `<option value="${esc(d)}" ${s.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </div>
            ${s.tab === 'register' ? `
              <div class="filter-item">
                <label for="inc-status">Increment Status</label>
                <select id="inc-status">
                  <option value="ALL" ${s.status === 'ALL' ? 'selected' : ''}>All Staff</option>
                  <option value="incremented" ${s.status === 'incremented' ? 'selected' : ''}>Incremented in ${esc(s.fy)}</option>
                  <option value="pending" ${s.status === 'pending' ? 'selected' : ''}>Pending Active Staff</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="inc-sort">Sort By</label>
                <div class="sort-controls">
                  <select id="inc-sort">
                    <option value="name" ${s.sortBy === 'name' ? 'selected' : ''}>Name</option>
                    <option value="branch" ${s.sortBy === 'branch' ? 'selected' : ''}>Branch</option>
                    <option value="prev_ctc" ${s.sortBy === 'prev_ctc' ? 'selected' : ''}>Prev CTC</option>
                    <option value="inc_amt" ${s.sortBy === 'inc_amt' ? 'selected' : ''}>Increment (₹)</option>
                    <option value="inc_pct" ${s.sortBy === 'inc_pct' ? 'selected' : ''}>Increment (%)</option>
                    <option value="new_ctc" ${s.sortBy === 'new_ctc' ? 'selected' : ''}>New Monthly CTC</option>
                    <option value="new_gross" ${s.sortBy === 'new_gross' ? 'selected' : ''}>Reverse Gross</option>
                    <option value="new_in_hand" ${s.sortBy === 'new_in_hand' ? 'selected' : ''}>Est. In-Hand</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="btn-inc-sort-dir">${s.sortDir === 'asc' ? '▲ Asc' : '▼ Desc'}</button>
                </div>
              </div>
            ` : `
              <div class="filter-item">
                <label for="yoy-only-inc">YoY Scope</label>
                <select id="yoy-only-inc">
                  <option value="all" ${!s.yoyOnlyInc ? 'selected' : ''}>All Staff</option>
                  <option value="only" ${s.yoyOnlyInc ? 'selected' : ''}>Only Staff With Increments</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="yoy-sort">Sort Matrix By</label>
                <div class="sort-controls">
                  <select id="yoy-sort">
                    <option value="total_inc" ${s.yoySortBy === 'total_inc' ? 'selected' : ''}>Total YoY Growth (₹)</option>
                    <option value="cum_pct" ${s.yoySortBy === 'cum_pct' ? 'selected' : ''}>Total YoY Growth (%)</option>
                    <option value="current_ctc" ${s.yoySortBy === 'current_ctc' ? 'selected' : ''}>Current Monthly CTC</option>
                    <option value="start_ctc" ${s.yoySortBy === 'start_ctc' ? 'selected' : ''}>Base CTC</option>
                    <option value="name" ${s.yoySortBy === 'name' ? 'selected' : ''}>Employee Name</option>
                    <option value="branch" ${s.yoySortBy === 'branch' ? 'selected' : ''}>Branch</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="btn-yoy-sort-dir">${s.yoySortDir === 'asc' ? '▲ Asc' : '▼ Desc'}</button>
                </div>
              </div>
            `}
          </div>
        </div>
      </div>

      <!-- Selected FY KPI Strip -->
      <div class="summary-strip" style="margin-top:14px">
        <div>
          <div class="summary-item-label">${esc(s.fy)} Incremented</div>
          <div class="summary-item-val">${fyIncs.length} <span style="font-size:12px;font-weight:500;color:var(--ink-2)">/ ${activeEmps.length} active</span></div>
        </div>
        <div>
          <div class="summary-item-label">Monthly Increment Added</div>
          <div class="summary-item-val accent">+${fmtINR(totalMonthlyInc)}</div>
        </div>
        <div>
          <div class="summary-item-label">Annualized Impact (12m)</div>
          <div class="summary-item-val">+${fmtINR(annualImpact)}</div>
        </div>
        <div>
          <div class="summary-item-label">Avg Increment %</div>
          <div class="summary-item-val">+${avgPct}%</div>
        </div>
        <div>
          <div class="summary-item-label">Active Monthly CTC</div>
          <div class="summary-item-val">${fmtINR(projectedMonthlyCtc)}</div>
        </div>
      </div>

      ${s.tab === 'register' ? `
        <div class="table-wrap" style="margin-top:14px">
          <table class="responsive-table emp-table">
            <thead>
              <tr>
                ${incSortTh('name', 'Employee')}
                ${incSortTh('branch', 'Branch / Dept')}
                <th>Mode</th>
                ${incSortTh('prev_ctc', 'Prev CTC', true)}
                ${incSortTh('inc_amt', `${esc(s.fy)} Increment`, true)}
                ${incSortTh('new_ctc', 'New Monthly CTC', true)}
                ${incSortTh('new_gross', 'Auto Reverse Gross', true)}
                ${incSortTh('new_in_hand', 'Est. In-Hand', true)}
                <th>Effective</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${regRows.map((r) => {
                const isCtc = r.comp.mode === 'ctc_reverse';
                return `
                  <tr>
                    <td data-label="Employee" class="col-sticky-emp">
                      <div class="emp-name">${esc(r.e.name)}</div>
                      <div class="emp-sub">${esc(r.e.code)}${r.inc?.remarks ? ' · ' + esc(r.inc.remarks) : ''}</div>
                    </td>
                    <td data-label="Branch / Dept">
                      <div class="dept-main">${esc(r.e.branch)}</div>
                      <div class="dept-sub">${esc(r.e.department)}</div>
                    </td>
                    <td data-label="Mode">${isCtc ? '<span class="badge badge-pass">Reverse CTC</span>' : '<span class="badge badge-info">Gross</span>'}</td>
                    <td data-label="Prev CTC" class="num">${fmtINR(r.prevCtc)}</td>
                    <td data-label="FY Increment" class="num">
                      ${r.inc
                        ? `<span class="inc-delta">+${fmtINR(r.incAmt)}</span><span class="inc-pct">+${r.incPct}%</span>`
                        : `<span style="color:var(--muted);font-size:12px">Not added</span>`}
                    </td>
                    <td data-label="New Monthly CTC" class="num col-ctc">
                      <div>${fmtINR(r.newCtc)}</div>
                      <div class="dept-sub" style="font-weight:500">${r.inc ? (r.inc.applied_to_ctc ? 'Auto-adjusted' : 'Excel archive') : 'Unchanged'}</div>
                    </td>
                    <td data-label="Auto Reverse Gross" class="num">${fmtINR(r.newGross)}</td>
                    <td data-label="Est. In-Hand" class="num"><strong>${fmtINR(r.newInHand)}</strong></td>
                    <td data-label="Effective" class="mono">${r.inc ? monthLabel(r.inc.effective_month) : '—'}</td>
                    <td data-label="Action">
                      <button type="button" class="btn btn-sm ${r.inc ? '' : 'btn-primary'}" data-open-inc="${r.e.id}">${r.inc ? 'Edit' : '+ Increment'}</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="3">TOTAL (${regRows.length} staff)</td>
                <td class="num">${fmtINR(regTotals.prev)}</td>
                <td class="num" style="color:var(--accent)">+${fmtINR(regTotals.inc)}</td>
                <td class="num" style="color:var(--accent);font-size:14px">${fmtINR(regTotals.next)}</td>
                <td class="num">${fmtINR(regTotals.gross)}</td>
                <td class="num">${fmtINR(regTotals.inHand)}</td>
                <td colspan="2"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      ` : `
        <section class="grid-2" style="margin-top:14px">
          <div class="card">
            <h2>Year-on-Year Increment Comparison (Apr–Mar)</h2>
            <p class="sub">Track total appraisal budget and YoY growth across every Financial Year.</p>
            <div class="table-wrap">
              <table class="responsive-table">
                <thead>
                  <tr>
                    <th>Financial Year</th>
                    <th class="num">Staff</th>
                    <th class="num">Monthly Inc.</th>
                    <th class="num">Annual Impact</th>
                    <th class="num">Avg %</th>
                    <th class="num">YoY Change</th>
                  </tr>
                </thead>
                <tbody>
                  ${yoySummary.map((y, i) => {
                    const prev = i > 0 ? yoySummary[i - 1] : null;
                    const diff = prev ? y.monthlyInc - prev.monthlyInc : null;
                    return `
                      <tr>
                        <td data-label="Financial Year"><strong>${esc(y.fy)}</strong></td>
                        <td data-label="Staff" class="num">${y.count}</td>
                        <td data-label="Monthly Inc." class="num inc-delta">+${fmtINR(y.monthlyInc)}</td>
                        <td data-label="Annual Impact" class="num">+${fmtINR(y.annualInc)}</td>
                        <td data-label="Avg %" class="num">+${y.avgPct}%</td>
                        <td data-label="YoY Change" class="num">${diff === null ? '—' : (diff >= 0 ? `<span class="inc-delta">+${fmtINR(diff)}/mo</span>` : `<span style="color:var(--risk-ink);font-weight:600">${fmtINR(diff)}/mo</span>`)}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="card">
            <h2>Annualized Increment Outflow by FY</h2>
            <p class="sub">12-month payroll cost added each Financial Year (Apr–Mar).</p>
            ${yoySummary.map((y) => {
              const pct = Math.round((y.annualInc / maxAnnualInc) * 100);
              return `
                <div class="bar-row">
                  <div class="bar-head"><span><strong>${esc(y.fy)}</strong> (${y.count} staff · avg +${y.avgPct}%)</span><span class="num">+${fmtINR(y.annualInc)}/yr</span></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                </div>
              `;
            }).join('')}
          </div>
        </section>

        <div class="card" style="margin-top:14px">
          <h2>Employee-Wise Year-on-Year (YoY) Progression Matrix</h2>
          <p class="sub">Click any FY cell to add or adjust an increment — Reverse CTC recalculates automatically.</p>
          <div class="table-wrap">
            <table class="responsive-table emp-table">
              <thead>
                <tr>
                  <th class="col-sticky-emp">Employee</th>
                  <th>Branch / Dept</th>
                  <th class="num">Base CTC</th>
                  ${fys.map((fy) => `<th class="num">${esc(fy)}</th>`).join('')}
                  <th class="num">Current CTC</th>
                  <th class="num">Total YoY Growth</th>
                </tr>
              </thead>
              <tbody>
                ${yoyMatrixRows.map((r) => `
                  <tr>
                    <td data-label="Employee" class="col-sticky-emp">
                      <div class="emp-name">${esc(r.e.name)}</div>
                      <div class="emp-sub">${esc(r.e.code)} · ${esc(r.e.status)}</div>
                    </td>
                    <td data-label="Branch / Dept">
                      <div class="dept-main">${esc(r.e.branch)}</div>
                      <div class="dept-sub">${esc(r.e.department)}</div>
                    </td>
                    <td data-label="Base CTC" class="num">${fmtINR(r.startCtc)}</td>
                    ${fys.map((fy) => {
                      const hit = r.byFy[fy];
                      return `<td data-label="${esc(fy)}" class="num" style="cursor:pointer" data-open-inc="${r.e.id}" data-open-fy="${esc(fy)}" title="Click to add/edit ${esc(fy)} increment">
                        ${hit
                          ? `<div class="yoy-cell-main">+${fmtINR(hit.increment_amount)}</div><div class="yoy-cell-sub">+${hit.increment_pct}% · ${monthLabel(hit.effective_month)}</div>`
                          : `<span style="color:var(--muted);font-size:12px">—</span>`}
                      </td>`;
                    }).join('')}
                    <td data-label="Current CTC" class="num col-ctc">${fmtINR(r.comp.ctc)}</td>
                    <td data-label="Total YoY Growth" class="num">
                      ${r.totalInc > 0
                        ? `<span class="inc-delta">+${fmtINR(r.totalInc)}</span><span class="inc-pct">+${r.cumPct}%</span>`
                        : `<span style="color:var(--muted)">₹0</span>`}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
    </div>
  `;
}

function openIncrementDrawer(empId = null, fy = null) {
  ensureIncrementsStore();
  const targetFy = fy || state.incState.fy;
  const fys = getAllFiscalYears();
  const emps = state.store.employees || [];
  const selectedEmpId = empId || (emps.find((x) => x.status === 'active') || emps[0])?.id;
  const existing = state.store.increments.find((r) => r.employee_id === selectedEmpId && r.fy === targetFy);
  const fyMonths = getFyMonths(targetFy);
  const initAmt = existing ? Number(existing.increment_amount) : 1000;
  const initEff = existing?.effective_month || fyMonths[0];
  const initAuto = existing ? Boolean(existing.applied_to_ctc) : true;

  openDrawer(existing ? `Edit ${targetFy} Increment` : `Add ${targetFy} Increment`, `
    <form id="inc-form" class="form-grid">
      <div class="field" style="grid-column:1 / -1">
        <label for="inc-emp-sel">Employee</label>
        <select id="inc-emp-sel" name="employee_id">
          ${emps.map((x) => `<option value="${x.id}" ${x.id === selectedEmpId ? 'selected' : ''}>${esc(x.name)} (${esc(x.code)} · ${esc(x.branch)} · ${fmtINR(x.base_gross)})</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="inc-fy-sel">Financial Year (Apr–Mar)</label>
        <select id="inc-fy-sel" name="fy">
          ${fys.map((y) => `<option value="${esc(y)}" ${y === targetFy ? 'selected' : ''}>${esc(y)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="inc-eff-sel">Effective Month</label>
        <select id="inc-eff-sel" name="effective_month">
          ${fyMonths.map((ym) => `<option value="${ym}" ${ym === initEff ? 'selected' : ''}>${monthLabel(ym)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="inc-amt-in">Monthly Increment Amount (₹)</label>
        <input type="number" id="inc-amt-in" name="amount" min="0" step="100" value="${initAmt}" required />
      </div>
      <div class="field">
        <label for="inc-pct-in">Or Increment Percentage (%)</label>
        <input type="number" id="inc-pct-in" step="0.5" min="0" value="0" />
      </div>
      <div class="field" style="grid-column:1 / -1">
        <label for="inc-remarks">Remarks / Appraisal Note</label>
        <input type="text" id="inc-remarks" name="remarks" placeholder="e.g., Annual FY Appraisal, Promotion…" value="${esc(existing?.remarks || '')}" />
      </div>
      <div style="grid-column:1 / -1;display:grid;gap:6px;padding:4px 0">
        <label class="check"><input type="checkbox" id="inc-auto-ctc" name="auto_ctc" ${initAuto ? 'checked' : ''} /> <strong>Auto-adjust &amp; increase Reverse CTC Band</strong> (recalculates Gross, PF, ESI, P.Tax &amp; In-Hand)</label>
        <label class="check"><input type="checkbox" id="inc-sync-pay" name="sync_pay" checked /> Sync updated CTC to Payroll months from Effective Month onward</label>
      </div>

      <div style="grid-column:1 / -1" class="inc-preview-box" id="inc-live-preview"></div>

      <div style="grid-column:1 / -1;display:flex;gap:8px;justify-content:space-between;align-items:center;margin-top:4px">
        <div>${existing ? `<button type="button" class="btn btn-danger btn-sm" id="btn-del-inc">Delete Increment</button>` : ''}</div>
        <button type="submit" class="btn btn-primary">Save &amp; Auto-Adjust Reverse CTC</button>
      </div>
    </form>
  `);

  const empSel = document.getElementById('inc-emp-sel');
  const fySel = document.getElementById('inc-fy-sel');
  const effSel = document.getElementById('inc-eff-sel');
  const amtIn = document.getElementById('inc-amt-in');
  const pctIn = document.getElementById('inc-pct-in');
  const previewEl = document.getElementById('inc-live-preview');

  const getPrevBase = () => {
    const emp = getEmpMap().get(empSel.value);
    if (!emp) return 0;
    const curRec = state.store.increments.find((r) => r.employee_id === emp.id && r.fy === fySel.value);
    const oldApp = curRec && curRec.applied_to_ctc ? Number(curRec.increment_amount || 0) : 0;
    return Math.max(0, roundMoney(Number(emp.base_gross || 0) - oldApp));
  };

  const refreshPreview = (syncPct = true) => {
    const emp = getEmpMap().get(empSel.value);
    if (!emp) return;
    const prevBase = getPrevBase();
    const amt = Math.max(0, Number(amtIn.value) || 0);
    if (syncPct) {
      pctIn.value = prevBase > 0 ? (Math.round((amt / prevBase) * 1000) / 10) : 0;
    }
    const oldComp = computeCompForBase(prevBase, emp);
    const newComp = computeCompForBase(prevBase + amt, emp);
    const inHandDelta = newComp.net_pay - oldComp.net_pay;
    previewEl.innerHTML = `
      <div style="font-size:12px;font-weight:700;color:var(--ink)">Live Reverse CTC Auto-Adjustment Preview (${oldComp.mode === 'ctc_reverse' ? 'Reverse CTC Band' : 'Standard Gross'})</div>
      <div class="inc-preview-grid">
        <div class="inc-preview-card accent">
          <div class="inc-preview-label">Monthly CTC Band</div>
          <div class="inc-preview-val">${fmtINR(oldComp.ctc)} → ${fmtINR(newComp.ctc)}</div>
          <div class="yoy-cell-sub">+${fmtINR(newComp.ctc - oldComp.ctc)}/mo (+${fmtINR((newComp.ctc - oldComp.ctc) * 12)}/yr)</div>
        </div>
        <div class="inc-preview-card">
          <div class="inc-preview-label">Auto Reverse Gross</div>
          <div class="inc-preview-val">${fmtINR(oldComp.gross)} → ${fmtINR(newComp.gross)}</div>
          <div class="yoy-cell-sub">PF: ${fmtINR(newComp.pf_emp)}+${fmtINR(newComp.pf_com)} · ESI: ${fmtINR(newComp.esi_emp)}+${fmtINR(newComp.esi_com)}</div>
        </div>
        <div class="inc-preview-card accent">
          <div class="inc-preview-label">Est. In-Hand Bank</div>
          <div class="inc-preview-val">${fmtINR(oldComp.net_pay)} → ${fmtINR(newComp.net_pay)}</div>
          <div class="yoy-cell-sub">${inHandDelta >= 0 ? '+' : ''}${fmtINR(inHandDelta)}/mo net take-home</div>
        </div>
        <div class="inc-preview-card">
          <div class="inc-preview-label">WB P.Tax Slab</div>
          <div class="inc-preview-val">${fmtINR(oldComp.ptax)} → ${fmtINR(newComp.ptax)}</div>
          <div class="yoy-cell-sub">Auto-recalculated on new gross</div>
        </div>
      </div>
    `;
  };

  fySel.onchange = () => {
    const months = getFyMonths(fySel.value);
    effSel.innerHTML = months.map((ym) => `<option value="${ym}">${monthLabel(ym)}</option>`).join('');
    refreshPreview(true);
  };
  empSel.onchange = () => refreshPreview(true);
  amtIn.oninput = () => refreshPreview(true);
  pctIn.oninput = () => {
    const prevBase = getPrevBase();
    const pct = Math.max(0, Number(pctIn.value) || 0);
    amtIn.value = roundMoney((prevBase * pct) / 100);
    refreshPreview(false);
  };
  refreshPreview(true);

  const delBtn = document.getElementById('btn-del-inc');
  if (delBtn && existing) {
    delBtn.onclick = () => {
      deleteIncrementRecord(existing.id);
      closeDrawer();
      render();
      scheduleAutosave(`Removed ${targetFy} increment & restored CTC`);
    };
  }

  document.getElementById('inc-form').onsubmit = (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const res = applyIncrementRecord({
      empId: String(fd.get('employee_id')),
      fy: String(fd.get('fy')),
      effectiveMonth: String(fd.get('effective_month')),
      amount: Number(fd.get('amount')) || 0,
      autoAdjustCtc: fd.get('auto_ctc') === 'on',
      syncPayroll: fd.get('sync_pay') === 'on',
      remarks: String(fd.get('remarks') || '')
    });
    state.incState.fy = String(fd.get('fy'));
    closeDrawer();
    render();
    const lockNote = res?.skippedLocked ? `, ${res.skippedLocked} locked month(s) preserved` : '';
    scheduleAutosave(`Increment saved & Reverse CTC adjusted (${res?.syncedMonths || 0} open month(s) synced${lockNote})`);
  };
}

function openBulkIncrementDrawer(fy) {
  ensureIncrementsStore();
  const targetFy = fy || state.incState.fy;
  const fyMonths = getFyMonths(targetFy);
  const branches = [...new Set((state.store.policies.branches || []).map((b) => b.name))];

  openDrawer(`Bulk FY Increment — ${targetFy}`, `
    <form id="bulk-inc-form" class="form-grid">
      <div class="field">
        <label for="bulk-branch">Target Branch</label>
        <select id="bulk-branch" name="branch">
          <option value="ALL">All Branches (Active Staff)</option>
          ${branches.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="bulk-dept">Target Department</label>
        <select id="bulk-dept" name="dept">
          <option value="ALL">All Departments</option>
          ${getActiveDepartments().map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="bulk-type">Increment Type</label>
        <select id="bulk-type" name="type">
          <option value="pct">Percentage Increase (%)</option>
          <option value="flat">Flat Monthly Amount (₹)</option>
        </select>
      </div>
      <div class="field">
        <label for="bulk-val">Value (% or ₹)</label>
        <input type="number" id="bulk-val" name="value" step="0.5" min="0" value="10" required />
      </div>
      <div class="field">
        <label for="bulk-eff">Effective Month (Apr–Mar)</label>
        <select id="bulk-eff" name="effective_month">
          ${fyMonths.map((ym) => `<option value="${ym}">${monthLabel(ym)}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="bulk-rem">Remarks</label>
        <input type="text" id="bulk-rem" name="remarks" value="Annual ${esc(targetFy)} Appraisal" />
      </div>
      <div style="grid-column:1 / -1" class="inc-preview-box" id="bulk-preview"></div>
      <div style="grid-column:1 / -1;display:flex;justify-content:flex-end">
        <button type="submit" class="btn btn-primary">Apply to Matching Active Staff</button>
      </div>
    </form>
  `);

  const getTargets = () => {
    const br = document.getElementById('bulk-branch').value;
    const dp = document.getElementById('bulk-dept').value;
    return (state.store.employees || []).filter((e) => e.status === 'active' && (br === 'ALL' || e.branch === br) && (dp === 'ALL' || e.department === dp));
  };

  const updateBulkPreview = () => {
    const targets = getTargets();
    const type = document.getElementById('bulk-type').value;
    const val = Math.max(0, Number(document.getElementById('bulk-val').value) || 0);
    const totalAdd = targets.reduce((sum, e) => {
      const add = type === 'pct' ? roundMoney((Number(e.base_gross || 0) * val) / 100) : roundMoney(val);
      return sum + add;
    }, 0);
    document.getElementById('bulk-preview').innerHTML = `
      <div style="font-size:12.5px;color:var(--ink)">Will update <strong>${targets.length} active employees</strong> for <strong>${esc(targetFy)}</strong> and auto-adjust every Reverse CTC band:</div>
      <div style="font-size:15px;font-weight:700;color:var(--accent)">+${fmtINR(totalAdd)} / month (+${fmtINR(totalAdd * 12)} / year)</div>
    `;
  };

  ['bulk-branch', 'bulk-dept', 'bulk-type', 'bulk-val'].forEach((id) => {
    document.getElementById(id).oninput = updateBulkPreview;
    document.getElementById(id).onchange = updateBulkPreview;
  });
  updateBulkPreview();

  document.getElementById('bulk-inc-form').onsubmit = (ev) => {
    ev.preventDefault();
    const targets = getTargets();
    const type = document.getElementById('bulk-type').value;
    const val = Math.max(0, Number(document.getElementById('bulk-val').value) || 0);
    const eff = document.getElementById('bulk-eff').value;
    const rem = document.getElementById('bulk-rem').value;
    targets.forEach((e) => {
      const existing = state.store.increments.find((r) => r.employee_id === e.id && r.fy === targetFy);
      const oldApp = existing && existing.applied_to_ctc ? Number(existing.increment_amount || 0) : 0;
      const prevBase = Math.max(0, roundMoney(Number(e.base_gross || 0) - oldApp));
      const amt = type === 'pct' ? roundMoney((prevBase * val) / 100) : roundMoney(val);
      applyIncrementRecord({ empId: e.id, fy: targetFy, effectiveMonth: eff, amount: amt, autoAdjustCtc: true, syncPayroll: true, remarks: rem });
    });
    closeDrawer();
    render();
    scheduleAutosave(`Applied ${targetFy} bulk increment to ${targets.length} staff`);
  };
}

function ensureAttendanceStore() {
  if (!state.store) return;
  if (!Array.isArray(state.store.leaves)) state.store.leaves = [];
  if (!Array.isArray(state.store.policies.duty_codes)) state.store.policies.duty_codes = [];
}

function calcLeaveDays(fromDate, toDate, isHalfDay) {
  if (isHalfDay) return 0.5;
  if (!fromDate || !toDate) return 1;
  const d1 = new Date(fromDate + 'T00:00:00');
  const d2 = new Date(toDate + 'T00:00:00');
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime()) || d2 < d1) return 1;
  return Math.round((d2 - d1) / 86400000) + 1;
}

function syncLeaveEffect(lv, direction) {
  // direction: +1 apply approved leave, -1 reverse approved leave
  const emp = getEmpMap().get(lv.employee_id);
  const days = Number(lv.days || 0) * direction;
  if (!emp || days === 0) return;

  if (lv.type === 'CL') {
    emp.balance_cl = Math.max(0, Math.round(((Number(emp.balance_cl ?? 12) - days) * 100)) / 100);
  }
  const ym = String(lv.from_date || '').slice(0, 7);
  const mobj = state.store.payroll_months?.[ym];
  if (mobj && !isMonthLocked(mobj)) {
    const rec = mobj.records?.find((r) => r.employee_id === lv.employee_id);
    if (rec) {
      if (lv.type === 'CL') {
        rec.cl_used = Math.max(0, Math.round(((Number(rec.cl_used || 0) + days) * 100)) / 100);
        recalcRecord(rec, mobj, emp, true);
      } else if (lv.type === 'LOP') {
        rec.present_from_system = Math.max(0, Math.round(((Number(rec.present_from_system || 0) - days) * 100)) / 100);
        recalcRecord(rec, mobj, emp, true);
      }
    }
  }
}

function setLeaveStatus(leaveId, newStatus) {
  ensureAttendanceStore();
  const lv = state.store.leaves.find((x) => x.id === leaveId);
  if (!lv || lv.status === newStatus) return;
  const wasApproved = lv.status === 'approved';
  const nowApproved = newStatus === 'approved';
  if (wasApproved && !nowApproved) syncLeaveEffect(lv, -1);
  if (!wasApproved && nowApproved) syncLeaveEffect(lv, +1);
  lv.status = newStatus;
}

function deleteLeaveRecord(leaveId) {
  ensureAttendanceStore();
  const idx = state.store.leaves.findIndex((x) => x.id === leaveId);
  if (idx === -1) return;
  const lv = state.store.leaves[idx];
  if (lv.status === 'approved') syncLeaveEffect(lv, -1);
  state.store.leaves.splice(idx, 1);
}

function exportAttendanceCSV(ym) {
  const mobj = state.store.payroll_months?.[ym];
  if (!mobj) return;
  const emap = getEmpMap();
  const rows = [['Month', 'Code', 'Employee', 'Branch', 'Department', 'Target Days', 'Present Days', 'CL Used', 'Late Count', 'Late Ded Days', 'Att Delta', 'Payable Days', 'CL Balance', 'Notes']];
  for (const r of mobj.records) {
    const e = emap.get(r.employee_id) || {};
    rows.push([
      ym, e.code || '', e.name || r.employee_id, r.branch, r.department,
      mobj.target_days, r.present_from_system, r.cl_used, r.late_count || 0,
      r.late_deduction_days, r.attendance_delta, r.payable_days, e.balance_cl ?? 12, r.notes || ''
    ]);
  }
  const csv = rows.map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Attendance_${ym}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported Attendance_${ym}.csv`);
}

function openLeaveDrawer() {
  ensureAttendanceStore();
  const activeEmps = (state.store.employees || []).filter((e) => e.status === 'active');
  const today = new Date().toISOString().slice(0, 10);
  openDrawer('Apply / Record Employee Leave', `
    <form id="leave-form" class="form-grid">
      <div class="field" style="grid-column:1 / -1">
        <label for="lv-emp">Employee</label>
        <select id="lv-emp" name="employee_id" required>
          ${activeEmps.map((e) => `<option value="${e.id}">${esc(e.name)} (${esc(e.code)} · ${esc(e.branch)} · CL Bal: ${e.balance_cl ?? 12})</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label for="lv-type">Leave Type</label>
        <select id="lv-type" name="type">
          <option value="CL">Casual Leave (CL)</option>
          <option value="SL">Sick Leave (SL)</option>
          <option value="EL">Earned / Privilege Leave (EL)</option>
          <option value="LOP">Loss of Pay (LOP / Unpaid)</option>
          <option value="CO">Compensatory Off (Comp-Off)</option>
        </select>
      </div>
      <div class="field">
        <label for="lv-status">Approval Status</label>
        <select id="lv-status" name="status">
          <option value="approved">Approved (Auto-sync CL &amp; Payroll)</option>
          <option value="pending">Pending Approval</option>
          <option value="rejected">Rejected</option>
        </select>
      </div>
      <div class="field">
        <label for="lv-from">From Date</label>
        <input type="date" id="lv-from" name="from_date" value="${today}" required />
      </div>
      <div class="field">
        <label for="lv-to">To Date</label>
        <input type="date" id="lv-to" name="to_date" value="${today}" required />
      </div>
      <div class="field" style="grid-column:1 / -1">
        <label class="check"><input type="checkbox" id="lv-half" name="half_day" /> Half-Day Leave (0.5 day)</label>
      </div>
      <div class="field" style="grid-column:1 / -1">
        <label for="lv-reason">Reason / Remarks</label>
        <input type="text" id="lv-reason" name="reason" placeholder="e.g., Family function, Medical rest…" />
      </div>
      <div style="grid-column:1 / -1" class="inc-preview-box" id="lv-preview"></div>
      <div style="grid-column:1 / -1;display:flex;justify-content:flex-end">
        <button type="submit" class="btn btn-primary">Save Leave &amp; Autosave</button>
      </div>
    </form>
  `);

  const updatePrev = () => {
    const days = calcLeaveDays(document.getElementById('lv-from').value, document.getElementById('lv-to').value, document.getElementById('lv-half').checked);
    const type = document.getElementById('lv-type').value;
    const emp = getEmpMap().get(document.getElementById('lv-emp').value);
    const bal = Number(emp?.balance_cl ?? 12);
    document.getElementById('lv-preview').innerHTML = `
      <div style="font-size:12.5px;color:var(--ink)">Leave Duration: <strong>${days} day(s)</strong> (${esc(type)})</div>
      <div style="font-size:12px;color:var(--ink-2)">${type === 'CL' ? `CL Balance after approval: <strong>${Math.max(0, bal - days)}</strong> days (currently ${bal})` : 'Synced automatically to Leave Register &amp; Monthly Payroll.'}</div>
    `;
  };
  ['lv-emp', 'lv-type', 'lv-from', 'lv-to', 'lv-half'].forEach((id) => {
    const el = document.getElementById(id);
    el.onchange = updatePrev;
    el.oninput = updatePrev;
  });
  updatePrev();

  document.getElementById('leave-form').onsubmit = (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const fromDate = String(fd.get('from_date'));
    const toDate = String(fd.get('to_date'));
    const isHalf = fd.get('half_day') === 'on';
    const days = calcLeaveDays(fromDate, toDate, isHalf);
    const lv = {
      id: `lv-${Date.now()}`,
      employee_id: String(fd.get('employee_id')),
      type: String(fd.get('type')),
      from_date: fromDate,
      to_date: isHalf ? fromDate : toDate,
      days,
      status: String(fd.get('status')),
      reason: String(fd.get('reason') || '').trim(),
      created_at: new Date().toISOString()
    };
    state.store.leaves.unshift(lv);
    if (lv.status === 'approved') syncLeaveEffect(lv, +1);
    closeDrawer();
    render();
    scheduleAutosave(`Recorded ${days}d ${lv.type} leave`);
  };
}

function renderAttendance() {
  ensureAttendanceStore();
  const s = state.attState;
  const months = Object.keys(state.store.payroll_months || {}).sort();
  const ym = state.selectedMonth && /^\d{4}-\d{2}$/.test(state.selectedMonth)
    ? state.selectedMonth
    : (months[months.length - 1] || '');
  const mobj = ym ? state.store.payroll_months[ym] : null;
  if (!mobj && s.tab === 'sheet' && ym) {
    return renderUninitializedPeriodCard(ym, 'Attendance & Leaves Sheet');
  }
  const emap = getEmpMap();
  const branches = state.store.policies.branches || [];
  const dutyCodes = state.store.policies.duty_codes || [];
  const p = state.store.policies;
  const compName = state.store.company?.name || state.store?.meta?.company_name || 'Active Company';
  const isAttMonthLocked = isMonthLocked(mobj);
  const attLockAttr = isAttMonthLocked ? 'disabled title="Month is locked — reopen via Payroll Wizard to edit"' : '';

  // In open/live months, exclude employees marked as Left (locked historical months stay intact)
  const allSheetRows = (mobj?.records || []).filter((r) => isAttMonthLocked || String(emap.get(r.employee_id)?.status || '').toLowerCase() !== 'left');
  const allSheetCount = allSheetRows.length;
  const extraCount = allSheetRows.filter((r) => Number(r.attendance_delta || 0) > 0).length;
  const lateStaffCount = allSheetRows.filter((r) => Number(r.late_deduction_days || 0) > 0 || Number(r.late_count || 0) > 0).length;
  const clUsedCount = allSheetRows.filter((r) => Number(r.cl_used || 0) > 0).length;
  const shortCount = allSheetRows.filter((r) => Number(r.attendance_delta || 0) < 0).length;

  const q = String(s.search || '').trim().toLowerCase();
  const sheetRows = allSheetRows.filter((r) => {
    const e = emap.get(r.employee_id) || {};
    if (s.branch !== 'ALL' && r.branch !== s.branch) return false;
    if (s.dept !== 'ALL' && r.department !== s.dept) return false;
    if (s.attFlag === 'extra' && !(Number(r.attendance_delta || 0) > 0)) return false;
    if (s.attFlag === 'late' && !(Number(r.late_deduction_days || 0) > 0 || Number(r.late_count || 0) > 0)) return false;
    if (s.attFlag === 'cl' && !(Number(r.cl_used || 0) > 0)) return false;
    if (s.attFlag === 'short' && !(Number(r.attendance_delta || 0) < 0)) return false;
    if (q && !`${e.name || ''} ${e.code || ''} ${r.branch} ${r.department} ${r.notes || ''}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const attDir = s.sortDir === 'desc' ? -1 : 1;
  const strCmp = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
  sheetRows.sort((A, B) => {
    const eA = emap.get(A.employee_id) || {};
    const eB = emap.get(B.employee_id) || {};
    let cmp = 0;
    switch (s.sortBy) {
      case 'branch': cmp = strCmp(A.branch, B.branch) || strCmp(A.department, B.department); break;
      case 'present': cmp = (Number(A.present_from_system) || 0) - (Number(B.present_from_system) || 0); break;
      case 'cl_used': cmp = (Number(A.cl_used) || 0) - (Number(B.cl_used) || 0); break;
      case 'late_count': cmp = (Number(A.late_count) || 0) - (Number(B.late_count) || 0); break;
      case 'late_ded': cmp = (Number(A.late_deduction_days) || 0) - (Number(B.late_deduction_days) || 0); break;
      case 'delta': cmp = (Number(A.attendance_delta) || 0) - (Number(B.attendance_delta) || 0); break;
      case 'payable_days': cmp = (Number(A.payable_days) || 0) - (Number(B.payable_days) || 0); break;
      case 'balance_cl': cmp = (Number(eA.balance_cl ?? 12)) - (Number(eB.balance_cl ?? 12)); break;
      case 'name':
      default: cmp = strCmp(eA.name, eB.name); break;
    }
    if (cmp === 0) cmp = strCmp(eA.name, eB.name);
    return cmp * attDir;
  });

  const avgPresentNum = sheetRows.length > 0
    ? sheetRows.reduce((a, r) => a + Number(r.present_from_system || 0), 0) / sheetRows.length
    : 0;
  const avgPresent = avgPresentNum.toFixed(1);
  const targetDays = Number(mobj?.target_days || 26);
  const avgAttPct = targetDays > 0 ? Math.min(100, Math.round((avgPresentNum / targetDays) * 100)) : 0;
  const sumCl = sheetRows.reduce((a, r) => a + Number(r.cl_used || 0), 0);
  const sumLateDed = sheetRows.reduce((a, r) => a + Number(r.late_deduction_days || 0), 0);
  const sumExtraDays = sheetRows.reduce((a, r) => a + Math.max(0, Number(r.attendance_delta || 0)), 0);

  const allLeaves = state.store.leaves || [];
  const approvedLeaves = allLeaves.filter((lv) => lv.status === 'approved');
  const pendingLeaves = allLeaves.filter((lv) => lv.status === 'pending');
  const rejectedLeaves = allLeaves.filter((lv) => lv.status === 'rejected');
  const approvedDays = approvedLeaves.reduce((a, lv) => a + Number(lv.days || 0), 0);

  const leaves = allLeaves.filter((lv) => {
    const e = emap.get(lv.employee_id) || {};
    if (s.leaveStatus !== 'ALL' && lv.status !== s.leaveStatus) return false;
    if (s.leaveType !== 'ALL' && lv.type !== s.leaveType) return false;
    if (s.branch !== 'ALL' && e.branch !== s.branch) return false;
    if (q && !`${e.name || ''} ${e.code || ''} ${lv.reason || ''} ${lv.type}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const lvDir = s.leaveSortDir === 'desc' ? -1 : 1;
  leaves.sort((A, B) => {
    const eA = emap.get(A.employee_id) || {};
    const eB = emap.get(B.employee_id) || {};
    let cmp = 0;
    switch (s.leaveSortBy) {
      case 'name': cmp = strCmp(eA.name, eB.name); break;
      case 'type': cmp = strCmp(A.type, B.type); break;
      case 'days': cmp = (Number(A.days) || 0) - (Number(B.days) || 0); break;
      case 'status': cmp = strCmp(A.status, B.status); break;
      case 'date':
      default: cmp = strCmp(A.from_date, B.from_date); break;
    }
    if (cmp === 0) cmp = strCmp(eA.name, eB.name);
    return cmp * lvDir;
  });

  const activeEmpsForCl = (state.store.employees || []).filter((e) => e.status === 'active' && (s.branch === 'ALL' || e.branch === s.branch));
  const clQuota = Number(p.default_annual_cl || 12);
  const avgClBal = activeEmpsForCl.length > 0
    ? (activeEmpsForCl.reduce((a, e) => a + Number(e.balance_cl ?? clQuota), 0) / activeEmpsForCl.length).toFixed(1)
    : '0.0';

  const attActiveFilters = [
    s.branch !== 'ALL',
    s.dept !== 'ALL',
    s.attFlag !== 'ALL',
    s.leaveStatus !== 'ALL',
    s.leaveType !== 'ALL',
    q !== ''
  ].filter(Boolean).length;

  const drawerCount = s.tab === 'sheet'
    ? [s.branch !== 'ALL', s.dept !== 'ALL'].filter(Boolean).length
    : [s.branch !== 'ALL', s.leaveType !== 'ALL'].filter(Boolean).length;
  const filtersOpen = Boolean(s.filtersOpen) || drawerCount > 0;

  const attSortTh = (key, label, isNum = false) => {
    const isActive = s.sortBy === key;
    const arrow = isActive ? (s.sortDir === 'asc' ? '▲' : '▼') : '⇅';
    const sticky = key === 'name' ? 'col-sticky-emp ' : '';
    return `<th class="${sticky}${isNum ? 'num ' : ''}sort-th ${isActive ? 'sort-active' : ''}" data-att-sort="${key}" title="Sort by ${label}"><span>${label}</span><span class="sort-ind">${arrow}</span></th>`;
  };

  const leaveTypeBadge = (t) => {
    const code = String(t || 'CL').toUpperCase();
    const map = { CL: 'lv-type-cl', SL: 'lv-type-sl', EL: 'lv-type-el', LOP: 'lv-type-lop', CO: 'lv-type-co' };
    return `<span class="lv-type-badge ${map[code] || 'lv-type-cl'}">${esc(code)}</span>`;
  };

  // isAttMonthLocked & attLockAttr computed above

  return `
    <div class="view att-hub">
      <!-- TOP COLORFUL ATTENDANCE & LEAVE COMMAND HERO -->
      <div class="att-hero">
        <div class="att-hero-top">
          <div>
            <div class="rules-eyebrow">
              <span class="rules-company-pill">${esc(compName)}</span>
              <span class="rules-autosave-pill"><span class="rules-dot"></span>${isAttMonthLocked ? 'Locked Month (Read-Only)' : 'Auto-Syncs to Payroll'}</span>
              <span class="att-rule-pill">${p.grace_minutes || 10}m Grace · ${p.lates_per_half_day || 3} Lates = ½ Day</span>
            </div>
            <div class="pay-month-heading">
              <h2 class="rules-title" style="margin:0">Attendance &amp; Leave Hub</h2>
              ${s.tab === 'sheet' && mobj ? `
                <select id="att-month" class="att-month-select" aria-label="Attendance Month">
                  ${months.map((m) => `<option value="${m}" ${m === ym ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}
                </select>
              ` : ''}
            </div>
            <p class="rules-subtitle" style="margin-top:4px">Track daily attendance, approve leaves, monitor CL balances, and manage shift timings — all color-coded and synced live.</p>
          </div>

          <div class="att-hero-actions">
            <button type="button" class="btn btn-primary" id="btn-new-leave">+ Apply / Record Leave</button>
            ${s.tab === 'sheet' && mobj ? `
              <div class="pay-hero-subactions">
                <button type="button" class="btn btn-sm" id="btn-att-mark-all" ${isAttMonthLocked ? 'disabled title="Reopen locked month via Payroll Wizard first"' : 'title="Set Present = Target Working Days for filtered staff"'}>Mark All Full (${mobj.target_days}d)</button>
                <button type="button" class="btn btn-sm" id="btn-att-sync-payroll" ${attLockAttr}>Sync to Payroll</button>
                <button type="button" class="btn btn-sm" id="btn-att-export">Export CSV</button>
              </div>
            ` : ''}
          </div>
        </div>

        <!-- 3 COLORFUL NAVIGATION TABS -->
        <div class="att-tab-nav" role="tablist" aria-label="Attendance & Leave sections">
          <button type="button" class="att-tab-btn att-tab-emerald ${s.tab === 'sheet' ? 'active' : ''}" data-att-tab="sheet" role="tab" aria-selected="${s.tab === 'sheet'}">
            <span class="att-tab-num">1</span>
            <span class="rules-tab-text">
              <strong>Monthly Attendance Sheet</strong>
              <small>${mobj ? `${allSheetCount} staff · ${monthLabel(ym)}` : 'Start first month'}</small>
            </span>
          </button>
          <button type="button" class="att-tab-btn att-tab-violet ${s.tab === 'leaves' ? 'active' : ''}" data-att-tab="leaves" role="tab" aria-selected="${s.tab === 'leaves'}">
            <span class="att-tab-num">2</span>
            <span class="rules-tab-text">
              <strong>Leave Register &amp; CL (${allLeaves.length})</strong>
              <small>${pendingLeaves.length > 0 ? `${pendingLeaves.length} pending approval` : 'All leaves reviewed'}</small>
            </span>
          </button>
          <button type="button" class="att-tab-btn att-tab-amber ${s.tab === 'rules' ? 'active' : ''}" data-att-tab="rules" role="tab" aria-selected="${s.tab === 'rules'}">
            <span class="att-tab-num">3</span>
            <span class="rules-tab-text">
              <strong>Shift Rules &amp; Duty Codes</strong>
              <small>${branches.length} branches · ${dutyCodes.length} codes</small>
            </span>
          </button>
        </div>
      </div>

      ${s.tab === 'sheet' && !mobj ? `
        <div class="empty-state-card">
          <h3>No Attendance Sheet Yet</h3>
          <p>Start your first payroll month to record monthly attendance for <strong>${esc(compName)}</strong>.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn btn-primary" id="btn-new-month-2">+ Start First Payroll Month</button>
            <button type="button" class="btn" id="btn-empty-add-emp">+ Add Employee</button>
          </div>
        </div>
      ` : s.tab === 'sheet' ? `
        <!-- TAB 1: COLORFUL 5-CARD ATTENDANCE KPI STRIP -->
        <div class="att-kpi-grid">
          <div class="att-kpi-card att-kpi-emerald">
            <div class="att-kpi-lbl">Avg Present Days</div>
            <div class="att-kpi-val">${avgPresent}d <span class="att-kpi-unit">/ ${targetDays}d</span></div>
            <div class="att-mini-bar"><div class="att-mini-fill fill-emerald" style="width:${avgAttPct}%"></div></div>
            <div class="att-kpi-sub">${avgAttPct}% of target · ${mobj.calendar_days} cal days</div>
          </div>
          <div class="att-kpi-card att-kpi-teal">
            <div class="att-kpi-lbl">Extra Days Worked</div>
            <div class="att-kpi-val">+${sumExtraDays}d</div>
            <div class="att-kpi-sub"><strong>${extraCount}</strong> staff worked above target</div>
          </div>
          <div class="att-kpi-card att-kpi-violet">
            <div class="att-kpi-lbl">Casual Leaves Used</div>
            <div class="att-kpi-val">${sumCl}d</div>
            <div class="att-kpi-sub"><strong>${clUsedCount}</strong> staff took CL in ${monthLabel(ym)}</div>
          </div>
          <div class="att-kpi-card att-kpi-amber">
            <div class="att-kpi-lbl">Late Deductions</div>
            <div class="att-kpi-val">${sumLateDed}d</div>
            <div class="att-kpi-sub"><strong>${lateStaffCount}</strong> staff with late marks</div>
          </div>
          <div class="att-kpi-card att-kpi-rose">
            <div class="att-kpi-lbl">Short Attendance</div>
            <div class="att-kpi-val">${shortCount}</div>
            <div class="att-kpi-sub">Staff below ${targetDays}d target</div>
          </div>
        </div>

        <!-- QUICK FILTER PILLS + ON-DEMAND DRAWER -->
        <div class="pay-control-card">
          <div class="pay-control-bar">
            <div class="pay-status-pills" role="group" aria-label="Quick attendance filters">
              <button type="button" class="att-pill ${s.attFlag === 'ALL' ? 'active' : ''}" data-att-flag-pill="ALL">All Staff <span>${allSheetCount}</span></button>
              <button type="button" class="att-pill att-pill-emerald ${s.attFlag === 'extra' ? 'active' : ''}" data-att-flag-pill="extra">Extra Days <span>${extraCount}</span></button>
              <button type="button" class="att-pill att-pill-amber ${s.attFlag === 'late' ? 'active' : ''}" data-att-flag-pill="late">Late Marks <span>${lateStaffCount}</span></button>
              <button type="button" class="att-pill att-pill-violet ${s.attFlag === 'cl' ? 'active' : ''}" data-att-flag-pill="cl">CL Used <span>${clUsedCount}</span></button>
              <button type="button" class="att-pill att-pill-rose ${s.attFlag === 'short' ? 'active' : ''}" data-att-flag-pill="short">Short <span>${shortCount}</span></button>
            </div>

            <div class="pay-control-right">
              <input type="text" id="att-search" class="pay-search-input" placeholder="Search name, code, remark…" value="${esc(s.search)}" aria-label="Search attendance" />
              <button type="button" class="btn btn-sm ${filtersOpen ? 'btn-primary' : ''}" id="btn-att-toggle-filters">
                Filters &amp; Sort${drawerCount > 0 ? ` (${drawerCount})` : ''}
              </button>
              ${attActiveFilters > 0 ? `<button type="button" class="btn btn-sm" id="btn-att-reset">Reset (${attActiveFilters})</button>` : ''}
            </div>
          </div>

          <div class="pay-filter-drawer ${filtersOpen ? 'open' : ''}">
            <div class="filter-grid filter-grid-4">
              <div class="filter-item">
                <label for="att-branch">Branch</label>
                <select id="att-branch">
                  <option value="ALL">All Branches</option>
                  ${getActiveBranches().map((b) => `<option value="${esc(b)}" ${s.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
                </select>
              </div>
              <div class="filter-item">
                <label for="att-dept">Department</label>
                <select id="att-dept">
                  <option value="ALL">All Depts</option>
                  ${getActiveDepartments().map((d) => `<option value="${esc(d)}" ${s.dept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
                </select>
              </div>
              <div class="filter-item">
                <label for="att-flag">Attendance Flag</label>
                <select id="att-flag">
                  <option value="ALL" ${s.attFlag === 'ALL' ? 'selected' : ''}>All Records</option>
                  <option value="extra" ${s.attFlag === 'extra' ? 'selected' : ''}>Extra Days Worked</option>
                  <option value="late" ${s.attFlag === 'late' ? 'selected' : ''}>Late Deductions</option>
                  <option value="cl" ${s.attFlag === 'cl' ? 'selected' : ''}>CL Used</option>
                  <option value="short" ${s.attFlag === 'short' ? 'selected' : ''}>Short Attendance</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="att-sort">Sort By</label>
                <div class="sort-controls">
                  <select id="att-sort">
                    <option value="name" ${s.sortBy === 'name' ? 'selected' : ''}>Name</option>
                    <option value="branch" ${s.sortBy === 'branch' ? 'selected' : ''}>Branch</option>
                    <option value="present" ${s.sortBy === 'present' ? 'selected' : ''}>Present Days</option>
                    <option value="cl_used" ${s.sortBy === 'cl_used' ? 'selected' : ''}>CL Used</option>
                    <option value="late_count" ${s.sortBy === 'late_count' ? 'selected' : ''}>Late Count</option>
                    <option value="late_ded" ${s.sortBy === 'late_ded' ? 'selected' : ''}>Late Ded</option>
                    <option value="delta" ${s.sortBy === 'delta' ? 'selected' : ''}>Att. Delta</option>
                    <option value="payable_days" ${s.sortBy === 'payable_days' ? 'selected' : ''}>Payable Days</option>
                    <option value="balance_cl" ${s.sortBy === 'balance_cl' ? 'selected' : ''}>CL Balance</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="btn-att-sort-dir">${s.sortDir === 'asc' ? '▲' : '▼'}</button>
                </div>
              </div>
            </div>
          </div>

          <div class="pay-tip-strip">
            <span>Showing <strong>${sheetRows.length}</strong> of <strong>${allSheetCount}</strong> staff · Edit any cell to <strong>autosave &amp; sync to Payroll</strong></span>
            <span>Late count automatically calculates deductions (${p.lates_per_half_day || 3} lates = 0.5 day)</span>
          </div>
        </div>

        ${sheetRows.length === 0 ? `
          <div class="empty-state-card">
            <h3>No Matching Attendance Records</h3>
            <p>Clear your filters or search text to see all ${allSheetCount} employees for ${monthLabel(ym)}.</p>
            <div class="empty-state-actions">
              <button type="button" class="btn btn-primary" id="btn-att-reset-empty">Clear All Filters</button>
            </div>
          </div>
        ` : `
          <div class="table-wrap">
            <table class="responsive-table emp-table att-sheet-table">
              <thead>
                <tr>
                  ${attSortTh('name', 'Employee')}
                  ${attSortTh('branch', 'Branch / Dept')}
                  ${attSortTh('present', 'Present', true)}
                  ${attSortTh('cl_used', 'CL Used', true)}
                  ${attSortTh('late_count', 'Lates', true)}
                  ${attSortTh('late_ded', 'Late Ded (d)', true)}
                  ${attSortTh('delta', 'Delta', true)}
                  ${attSortTh('payable_days', 'Pay Days', true)}
                  ${attSortTh('balance_cl', 'CL Bal', true)}
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                ${sheetRows.map((r) => {
                  const e = emap.get(r.employee_id) || {};
                  const delta = Number(r.attendance_delta || 0);
                  const presPct = targetDays > 0 ? Math.min(100, Math.round((Number(r.present_from_system || 0) / targetDays) * 100)) : 0;
                  const barTone = delta > 0 ? 'fill-emerald' : delta < 0 ? 'fill-rose' : 'fill-teal';
                  const clBal = Number(e.balance_cl ?? clQuota);
                  return `
                    <tr data-att-row="${r.employee_id}">
                      <td data-label="Employee" class="col-sticky-emp">
                        <div class="emp-name">${esc(e.name || r.employee_id)}</div>
                        <div class="emp-sub">${esc(e.code || '')}</div>
                        <div class="att-row-bar" title="${presPct}% of target working days"><div class="att-mini-fill ${barTone}" style="width:${presPct}%"></div></div>
                      </td>
                      <td data-label="Branch / Dept">
                        <div class="dept-main">${esc(r.branch)}</div>
                        <div class="dept-sub">${esc(r.department)}</div>
                      </td>
                      <td data-label="Present" class="num"><input class="cell-input input-days" type="number" step="0.5" data-att-field="present_from_system" value="${r.present_from_system}" ${attLockAttr} /></td>
                      <td data-label="CL Used" class="num"><input class="cell-input input-days" type="number" step="0.5" data-att-field="cl_used" value="${r.cl_used}" ${attLockAttr} /></td>
                      <td data-label="Lates" class="num"><input class="cell-input input-days" type="number" step="1" min="0" data-att-field="late_count" value="${r.late_count || 0}" title="${isAttMonthLocked ? 'Month is locked — reopen via Payroll Wizard to edit' : `Auto-calculates Late Ded using ${p.lates_per_half_day || 3} lates = 0.5d`}" ${isAttMonthLocked ? 'disabled' : ''} /></td>
                      <td data-label="Late Ded (d)" class="num"><input class="cell-input input-days" type="number" step="0.5" min="0" data-att-field="late_deduction_days" value="${r.late_deduction_days}" ${attLockAttr} /></td>
                      <td data-label="Delta" class="num">
                        <span class="att-delta-badge ${delta > 0 ? 'delta-pos' : delta < 0 ? 'delta-neg' : 'delta-zero'}">${delta > 0 ? '+' : ''}${delta}d</span>
                      </td>
                      <td data-label="Pay Days" class="num pay-days-val">${r.payable_days}</td>
                      <td data-label="CL Bal" class="num"><span class="badge ${clBal <= 2 ? 'badge-warn' : 'badge-pass'}">${clBal}d</span></td>
                      <td data-label="Remarks"><input type="text" data-att-field="notes" value="${esc(r.notes || '')}" placeholder="Note…" style="width:140px;padding:4px 7px;font-size:12px" ${attLockAttr} /></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      ` : s.tab === 'leaves' ? `
        <!-- TAB 2: LEAVE REGISTER & CL BALANCES -->
        <div class="att-kpi-grid att-kpi-grid-4">
          <div class="att-kpi-card att-kpi-emerald">
            <div class="att-kpi-lbl">Approved Leaves</div>
            <div class="att-kpi-val">${approvedLeaves.length}</div>
            <div class="att-kpi-sub">${approvedDays} total approved days</div>
          </div>
          <div class="att-kpi-card att-kpi-amber">
            <div class="att-kpi-lbl">Pending Review</div>
            <div class="att-kpi-val">${pendingLeaves.length}</div>
            <div class="att-kpi-sub">Waiting for approve / reject</div>
          </div>
          <div class="att-kpi-card att-kpi-rose">
            <div class="att-kpi-lbl">Rejected Leaves</div>
            <div class="att-kpi-val">${rejectedLeaves.length}</div>
            <div class="att-kpi-sub">Logged in history</div>
          </div>
          <div class="att-kpi-card att-kpi-violet">
            <div class="att-kpi-lbl">Avg Remaining CL</div>
            <div class="att-kpi-val">${avgClBal}d <span class="att-kpi-unit">/ ${clQuota}d</span></div>
            <div class="att-kpi-sub">Across ${activeEmpsForCl.length} active staff</div>
          </div>
        </div>

        <div class="pay-control-card">
          <div class="pay-control-bar">
            <div class="pay-status-pills" role="group" aria-label="Filter leaves by status">
              <button type="button" class="att-pill ${s.leaveStatus === 'ALL' ? 'active' : ''}" data-leave-status-pill="ALL">All <span>${allLeaves.length}</span></button>
              <button type="button" class="att-pill att-pill-emerald ${s.leaveStatus === 'approved' ? 'active' : ''}" data-leave-status-pill="approved">Approved <span>${approvedLeaves.length}</span></button>
              <button type="button" class="att-pill att-pill-amber ${s.leaveStatus === 'pending' ? 'active' : ''}" data-leave-status-pill="pending">Pending <span>${pendingLeaves.length}</span></button>
              <button type="button" class="att-pill att-pill-rose ${s.leaveStatus === 'rejected' ? 'active' : ''}" data-leave-status-pill="rejected">Rejected <span>${rejectedLeaves.length}</span></button>
            </div>
            <div class="pay-control-right">
              <input type="text" id="att-search" class="pay-search-input" placeholder="Search employee, reason, type…" value="${esc(s.search)}" aria-label="Search leaves" />
              <button type="button" class="btn btn-sm ${filtersOpen ? 'btn-primary' : ''}" id="btn-att-toggle-filters">
                Filters &amp; Sort${drawerCount > 0 ? ` (${drawerCount})` : ''}
              </button>
              ${attActiveFilters > 0 ? `<button type="button" class="btn btn-sm" id="btn-att-reset">Reset (${attActiveFilters})</button>` : ''}
            </div>
          </div>

          <div class="pay-filter-drawer ${filtersOpen ? 'open' : ''}">
            <div class="filter-grid filter-grid-4">
              <div class="filter-item">
                <label for="att-branch">Branch</label>
                <select id="att-branch">
                  <option value="ALL">All Branches</option>
                  ${getActiveBranches().map((b) => `<option value="${esc(b)}" ${s.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
                </select>
              </div>
              <div class="filter-item">
                <label for="leave-filter-status">Approval Status</label>
                <select id="leave-filter-status">
                  <option value="ALL" ${s.leaveStatus === 'ALL' ? 'selected' : ''}>All Status</option>
                  <option value="approved" ${s.leaveStatus === 'approved' ? 'selected' : ''}>Approved</option>
                  <option value="pending" ${s.leaveStatus === 'pending' ? 'selected' : ''}>Pending</option>
                  <option value="rejected" ${s.leaveStatus === 'rejected' ? 'selected' : ''}>Rejected</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="leave-filter-type">Leave Type</label>
                <select id="leave-filter-type">
                  <option value="ALL" ${s.leaveType === 'ALL' ? 'selected' : ''}>All Types</option>
                  <option value="CL" ${s.leaveType === 'CL' ? 'selected' : ''}>CL (Casual)</option>
                  <option value="SL" ${s.leaveType === 'SL' ? 'selected' : ''}>SL (Sick)</option>
                  <option value="EL" ${s.leaveType === 'EL' ? 'selected' : ''}>EL (Earned)</option>
                  <option value="LOP" ${s.leaveType === 'LOP' ? 'selected' : ''}>LOP (Unpaid)</option>
                  <option value="CO" ${s.leaveType === 'CO' ? 'selected' : ''}>Comp-Off</option>
                </select>
              </div>
              <div class="filter-item">
                <label for="leave-sort">Sort By</label>
                <div class="sort-controls">
                  <select id="leave-sort">
                    <option value="date" ${s.leaveSortBy === 'date' ? 'selected' : ''}>Leave Date</option>
                    <option value="name" ${s.leaveSortBy === 'name' ? 'selected' : ''}>Employee Name</option>
                    <option value="type" ${s.leaveSortBy === 'type' ? 'selected' : ''}>Leave Type</option>
                    <option value="days" ${s.leaveSortBy === 'days' ? 'selected' : ''}>Duration (Days)</option>
                    <option value="status" ${s.leaveSortBy === 'status' ? 'selected' : ''}>Status</option>
                  </select>
                  <button type="button" class="btn btn-sm" id="btn-leave-sort-dir">${s.leaveSortDir === 'asc' ? '▲' : '▼'}</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Leave Applications &amp; History Log</h3>
              <p class="rule-help">Approved CL leaves automatically deduct from CL Balance and update that month's Payroll.</p>
            </div>
            <div class="lv-legend">
              <span class="lv-type-badge lv-type-cl">CL</span>
              <span class="lv-type-badge lv-type-sl">SL</span>
              <span class="lv-type-badge lv-type-el">EL</span>
              <span class="lv-type-badge lv-type-lop">LOP</span>
              <span class="lv-type-badge lv-type-co">CO</span>
            </div>
          </div>
          <div class="table-wrap">
            <table class="responsive-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Type</th>
                  <th>Dates</th>
                  <th class="num">Days</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${leaves.length === 0 ? `
                  <tr><td colspan="7" style="text-align:center;padding:24px;color:var(--muted)">No leave records match this view. Click <strong>+ Apply / Record Leave</strong> to log a CL, SL, EL, LOP, or Comp-Off.</td></tr>
                ` : leaves.map((lv) => {
                  const e = emap.get(lv.employee_id) || {};
                  return `
                    <tr>
                      <td data-label="Employee"><div class="emp-name">${esc(e.name || lv.employee_id)}</div><div class="emp-sub">${esc(e.code || '')} · ${esc(e.branch || '')}</div></td>
                      <td data-label="Type">${leaveTypeBadge(lv.type)}</td>
                      <td data-label="Dates" class="mono">${esc(lv.from_date)}${lv.to_date && lv.to_date !== lv.from_date ? ' → ' + esc(lv.to_date) : ''}</td>
                      <td data-label="Days" class="num"><strong>${lv.days}d</strong></td>
                      <td data-label="Reason">${esc(lv.reason || '—')}</td>
                      <td data-label="Status">
                        <select class="status-select ${lv.status === 'approved' ? 'st-paid' : lv.status === 'rejected' ? 'st-hold' : 'st-pending'}" data-leave-status="${lv.id}">
                          <option value="approved" ${lv.status === 'approved' ? 'selected' : ''}>Approved</option>
                          <option value="pending" ${lv.status === 'pending' ? 'selected' : ''}>Pending</option>
                          <option value="rejected" ${lv.status === 'rejected' ? 'selected' : ''}>Rejected</option>
                        </select>
                      </td>
                      <td data-label="Action"><button type="button" class="btn btn-danger btn-sm" data-leave-del="${lv.id}">Delete</button></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Casual Leave (CL) Balances</h3>
              <p class="rule-help">Visual progress bars show each employee's remaining CL quota. Edit any number directly — saves automatically.</p>
            </div>
            <button type="button" class="btn btn-sm" id="btn-reset-cl-all">Reset All Active to ${clQuota}d</button>
          </div>
          <div class="table-wrap">
            <table class="responsive-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Branch / Dept</th>
                  <th style="min-width:160px">Remaining Meter</th>
                  <th class="num">Annual Quota</th>
                  <th class="num">Balance CL</th>
                </tr>
              </thead>
              <tbody>
                ${activeEmpsForCl.map((e) => {
                  const bal = Number(e.balance_cl ?? clQuota);
                  const pct = clQuota > 0 ? Math.min(100, Math.max(0, Math.round((bal / clQuota) * 100))) : 0;
                  const tone = pct > 50 ? 'fill-emerald' : pct > 20 ? 'fill-amber' : 'fill-rose';
                  return `
                    <tr>
                      <td data-label="Employee"><strong>${esc(e.name)}</strong> <span class="emp-sub mono">${esc(e.code)}</span></td>
                      <td data-label="Branch / Dept">${esc(e.branch)} · ${esc(e.department)}</td>
                      <td data-label="Remaining Meter">
                        <div class="cl-meter-wrap">
                          <div class="att-mini-bar" style="flex:1"><div class="att-mini-fill ${tone}" style="width:${pct}%"></div></div>
                          <span class="cl-meter-pct">${pct}%</span>
                        </div>
                      </td>
                      <td data-label="Annual Quota" class="num">${clQuota}d</td>
                      <td data-label="Balance CL" class="num"><input class="cell-input input-days" type="number" step="0.5" data-cl-emp="${e.id}" value="${bal}" /></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : `
        <!-- TAB 3: SHIFT RULES & ATTENDANCE CODES -->
        <div class="grid-2">
          <div class="rule-card att-card-teal">
            <div class="rule-card-head">
              <div>
                <h3>Branch Shift Reporting Times &amp; Caps</h3>
                <p class="rule-help">Edit shift start times or extra-work caps — changes apply immediately to attendance &amp; payroll.</p>
              </div>
              <span class="badge badge-pass">Live Rules</span>
            </div>
            <div class="table-wrap">
              <table class="responsive-table">
                <thead><tr><th>Branch</th><th>Sales In</th><th>Service In</th><th>Cap?</th><th>Max Extra</th></tr></thead>
                <tbody>
                  ${branches.map((b, i) => `
                    <tr>
                      <td data-label="Branch"><strong>${esc(b.name)}</strong></td>
                      <td data-label="Sales In"><input type="time" value="${esc(b.sales_time)}" data-br-idx="${i}" data-br-key="sales_time" /></td>
                      <td data-label="Service In"><input type="time" value="${esc(b.service_time)}" data-br-idx="${i}" data-br-key="service_time" /></td>
                      <td data-label="Cap?"><input type="checkbox" ${b.cap_enabled ? 'checked' : ''} data-br-idx="${i}" data-br-key="cap_enabled" /></td>
                      <td data-label="Max Extra"><input type="number" class="cell-input input-days" value="${b.extra_work_cap}" data-br-idx="${i}" data-br-key="extra_work_cap" /></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            <div class="grid-2" style="margin-top:14px">
              <div class="field">
                <label>Late Grace Window</label>
                <div class="input-unit-wrap">
                  <input type="number" value="${p.grace_minutes}" data-pol="grace_minutes" />
                  <span class="input-unit">min</span>
                </div>
              </div>
              <div class="field">
                <label>Lates per Half-Day Cut</label>
                <div class="input-unit-wrap">
                  <input type="number" value="${p.lates_per_half_day}" data-pol="lates_per_half_day" />
                  <span class="input-unit">lates</span>
                </div>
              </div>
            </div>
            <div class="rule-live-preview" style="margin-top:12px">
              <strong>Active Rule:</strong> Up to <strong>${p.grace_minutes || 10} min</strong> grace after shift time; every <strong>${p.lates_per_half_day || 3} lates</strong> triggers a <strong>0.5-day</strong> salary deduction.
            </div>
          </div>

          <div class="rule-card att-card-violet">
            <div class="rule-card-head">
              <div>
                <h3>Attendance Status Codes</h3>
                <p class="rule-help">Define which attendance codes count toward Present days.</p>
              </div>
              <span class="badge badge-info">${dutyCodes.length} Codes</span>
            </div>
            <div class="table-wrap">
              <table class="responsive-table">
                <thead><tr><th>Code</th><th>Meaning</th><th>Counts Present?</th><th></th></tr></thead>
                <tbody>
                  ${dutyCodes.map((d, i) => `
                    <tr>
                      <td data-label="Code"><input type="text" value="${esc(d.code)}" data-dc-idx="${i}" data-dc-key="code" style="width:68px" class="mono" /></td>
                      <td data-label="Meaning"><input type="text" value="${esc(d.label)}" data-dc-idx="${i}" data-dc-key="label" style="width:155px" /></td>
                      <td data-label="Counts Present?">
                        <label class="check" style="margin:0">
                          <input type="checkbox" ${d.counts_as_present ? 'checked' : ''} data-dc-idx="${i}" data-dc-key="counts_as_present" />
                          <span class="badge ${d.counts_as_present ? 'badge-pass' : 'badge-risk'}">${d.counts_as_present ? 'Present' : 'Absent'}</span>
                        </label>
                      </td>
                      <td data-label="Delete"><button type="button" class="btn btn-danger btn-sm" data-dc-del="${i}">×</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
            <div class="toolbar" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
              <input type="text" id="new-dc-code" placeholder="Code (e.g. WO)" style="width:95px" />
              <input type="text" id="new-dc-label" placeholder="Meaning (e.g. Weekly Off)" style="flex:1;min-width:130px" />
              <label class="check" style="font-size:12px"><input type="checkbox" id="new-dc-present" checked /> Present</label>
              <button type="button" class="btn btn-primary btn-sm" id="btn-add-duty-code">+ Add</button>
            </div>
          </div>
        </div>
      `}
    </div>
  `;
}

function computeSimPreview() {
  const p = state.store.policies;
  const s = state.sim;
  const calDays = Math.max(1, Number(s.cal_days) || 30);
  const targetDays = Math.max(1, Number(s.target_days) || 26);
  const workedDays = Math.max(0, Number(s.worked_days) || 0);
  const delta = workedDays - targetDays;
  const payableDays = Math.max(0, calDays + delta);
  const extraDays = Math.max(0, payableDays - calDays);
  const basisDays = p.extra_day_basis === 'target_days' ? targetDays : calDays;
  const fixedBand = Math.max(0, Number(s.fixed_ctc) || 0);

  const bandTargetCtc = extraDays > 0 ? fixedBand : roundMoney((fixedBand / calDays) * payableDays);
  const rev = solveReverseCTC(bandTargetCtc, {
    pf_enabled: s.pf_enabled,
    esi_enabled: s.esi_enabled,
    ptax_enabled: s.ptax_enabled,
    basic_fixed: 0,
    esi_wages_fixed: 0
  }, p);
  const extraDayPay = extraDays > 0 ? roundMoney((fixedBand / basisDays) * extraDays) : 0;
  const inHand = roundMoney(rev.net_pay + extraDayPay);
  const totalOutflow = roundMoney(rev.total_ctc + extraDayPay);

  return { ...rev, extraDays, extraDayPay, inHand, totalOutflow, payableDays };
}

function renderSettings() {
  const p = state.store.policies;
  const defMode = p.default_salary_mode || 'gross';
  const extraBasis = p.extra_day_basis || 'calendar_days';
  const basicPct = Math.round(Number(p.pf_basic_ratio ?? 0.5) * 100);
  const pfEmpPct = Number((Number(p.pf_employee_rate ?? 0.12) * 100).toFixed(2));
  const pfComPct = Number((Number(p.pf_employer_rate ?? 0.12) * 100).toFixed(2));
  const esiEmpPct = Number((Number(p.esi_employee_rate ?? 0.0075) * 100).toFixed(2));
  const esiComPct = Number((Number(p.esi_employer_rate ?? 0.0325) * 100).toFixed(2));
  const activeTab = state.settingsTab || 'salary';
  const compName = state.store.company?.name || 'Active Company';

  const activeEmps = (state.store.employees || []).filter((e) => e.status === 'active');
  const ctcCount = activeEmps.filter((e) => (e.salary_mode || defMode) === 'ctc_reverse').length;
  const grossCount = activeEmps.length - ctcCount;

  // Dynamic plain-English examples for Statutory tab
  const sampleGross = 20000;
  const sampleBasic = Math.round(sampleGross * (basicPct / 100));
  const samplePfEmp = Math.round(sampleBasic * (pfEmpPct / 100));
  const samplePfCom = Math.round(sampleBasic * (pfComPct / 100));
  const sampleEsiEmp = Math.ceil(sampleGross * (esiEmpPct / 100));
  const sampleEsiCom = Math.ceil(sampleGross * (esiComPct / 100));

  // P.Tax quick tester
  const testGross = Math.max(0, Number(state.ptaxTestGross ?? 20000) || 0);
  const testPtax = calcPTax(testGross);

  // Simulator preview + stacked visual bar ratios
  const simRes = computeSimPreview();
  const totalFlow = Math.max(1, Number(simRes.totalOutflow) || 1);
  const empStatTotal = Math.max(0, Number(simRes.pf_emp || 0) + Number(simRes.esi_emp || 0) + Number(simRes.ptax || 0));
  const orgStatTotal = Math.max(0, Number(simRes.pf_com || 0) + Number(simRes.esi_com || 0));
  const inHandShare = Math.min(100, Math.max(0, (simRes.inHand / totalFlow) * 100));
  const empStatShare = Math.min(100 - inHandShare, Math.max(0, (empStatTotal / totalFlow) * 100));
  const orgStatShare = Math.max(0, 100 - inHandShare - empStatShare);

  const branches = Array.isArray(p.branches) ? p.branches : [];
  const ptaxSlabs = Array.isArray(p.ptax_slabs) ? p.ptax_slabs : [];

  return `
    <div class="view rules-hub">
      <!-- Top Summary Hero -->
      <div class="rules-hero">
        <div class="rules-hero-top">
          <div>
            <div class="rules-eyebrow">
              <span class="rules-company-pill">${esc(compName)}</span>
              <span class="rules-autosave-pill"><span class="rules-dot"></span>Autosaves Instantly</span>
            </div>
            <h2 class="rules-title">Payroll Rules &amp; Policies</h2>
            <p class="rules-subtitle">Set how monthly salaries, PF/ESI/P.Tax, late arrivals, and branch timings work for this company. Every option is explained in plain English.</p>
          </div>
          <div class="rules-summary-pills">
            <div class="rules-stat-chip">
              <span class="rules-stat-lbl">Pay Mode</span>
              <span class="rules-stat-val">${defMode === 'ctc_reverse' ? 'Fixed CTC Band' : 'Standard Gross'}</span>
            </div>
            <div class="rules-stat-chip">
              <span class="rules-stat-lbl">EPF</span>
              <span class="rules-stat-val">${pfEmpPct}% + ${pfComPct}%</span>
            </div>
            <div class="rules-stat-chip">
              <span class="rules-stat-lbl">ESIC</span>
              <span class="rules-stat-val">${esiEmpPct}% + ${esiComPct}%</span>
            </div>
            <div class="rules-stat-chip">
              <span class="rules-stat-lbl">Late Rule</span>
              <span class="rules-stat-val">${p.grace_minutes}m · ${p.lates_per_half_day} = ½d</span>
            </div>
            <div class="rules-stat-chip">
              <span class="rules-stat-lbl">Annual CL</span>
              <span class="rules-stat-val">${p.default_annual_cl} days</span>
            </div>
          </div>
        </div>

        <!-- 4-Tab Segmented Navigation -->
        <div class="rules-tab-nav" role="tablist" aria-label="Payroll rule sections">
          <button type="button" class="rules-tab-btn ${activeTab === 'salary' ? 'active' : ''}" data-settings-tab="salary" role="tab" aria-selected="${activeTab === 'salary'}">
            <span class="rules-tab-num">1</span>
            <span class="rules-tab-text">
              <strong>Salary &amp; Pay Mode</strong>
              <small>Gross vs Fixed CTC, rounding</small>
            </span>
          </button>
          <button type="button" class="rules-tab-btn ${activeTab === 'statutory' ? 'active' : ''}" data-settings-tab="statutory" role="tab" aria-selected="${activeTab === 'statutory'}">
            <span class="rules-tab-num">2</span>
            <span class="rules-tab-text">
              <strong>PF, ESI &amp; P.Tax</strong>
              <small>Rates &amp; tax slabs</small>
            </span>
          </button>
          <button type="button" class="rules-tab-btn ${activeTab === 'attendance' ? 'active' : ''}" data-settings-tab="attendance" role="tab" aria-selected="${activeTab === 'attendance'}">
            <span class="rules-tab-num">3</span>
            <span class="rules-tab-text">
              <strong>Attendance &amp; Shifts</strong>
              <small>Grace time, CL &amp; branches</small>
            </span>
          </button>
          <button type="button" class="rules-tab-btn ${activeTab === 'simulator' ? 'active' : ''}" data-settings-tab="simulator" role="tab" aria-selected="${activeTab === 'simulator'}">
            <span class="rules-tab-num">4</span>
            <span class="rules-tab-text">
              <strong>Live Calculator</strong>
              <small>Test any salary band</small>
            </span>
          </button>
        </div>
      </div>

      ${activeTab === 'salary' ? `
        <!-- TAB 1: SALARY & PAY MODE -->
        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Step 1: Choose How You Quote Monthly Salaries</h3>
              <p class="rule-help">Pick your default calculation style for new staff. You can always customize an individual employee's mode from their profile.</p>
            </div>
          </div>

          <div class="mode-choice-grid">
            <button type="button" class="mode-choice-card ${defMode === 'gross' ? 'selected' : ''}" data-mode-pick="gross">
              <div class="mode-choice-top">
                <span class="mode-choice-title">Standard Gross (Traditional)</span>
                <span class="mode-choice-badge">${defMode === 'gross' ? 'Active Default' : 'Select'}</span>
              </div>
              <p class="mode-choice-desc">You promise a fixed <strong>Gross Salary</strong>. Employee PF, ESI &amp; P.Tax are deducted from Gross; Employer PF &amp; ESI are paid on top by the company.</p>
              <div class="mode-choice-example">
                <span>Example (₹20,000 Gross):</span>
                <strong>Employee gets ~₹18,520 · Company pays ~₹21,850</strong>
              </div>
            </button>

            <button type="button" class="mode-choice-card ${defMode === 'ctc_reverse' ? 'selected' : ''}" data-mode-pick="ctc_reverse">
              <div class="mode-choice-top">
                <span class="mode-choice-title">Fixed Monthly CTC (Reverse Band)</span>
                <span class="mode-choice-badge">${defMode === 'ctc_reverse' ? 'Active Default' : 'Select'}</span>
              </div>
              <p class="mode-choice-desc">You lock the company's <strong>total monthly budget</strong>. Software reverse-calculates Gross so In-Hand + all PF, ESI &amp; P.Tax fit strictly inside the budget.</p>
              <div class="mode-choice-example">
                <span>Example (₹20,000 CTC Band):</span>
                <strong>Total Company Cost = ₹20,000 Exact (+ extra days if worked)</strong>
              </div>
            </button>
          </div>

          <div class="rule-bulk-bar">
            <div class="rule-bulk-info">
              <strong>Apply Mode to Existing Staff</strong>
              <span>Currently <strong>${activeEmps.length}</strong> active staff: <strong>${grossCount}</strong> in Standard Gross · <strong>${ctcCount}</strong> in Fixed CTC Band.</span>
            </div>
            <div class="toolbar-group">
              <button type="button" class="btn btn-sm ${ctcCount === activeEmps.length && activeEmps.length > 0 ? 'btn-primary' : ''}" id="btn-all-ctc">Apply Fixed CTC to All Active</button>
              <button type="button" class="btn btn-sm ${grossCount === activeEmps.length && activeEmps.length > 0 ? 'btn-primary' : ''}" id="btn-all-gross">Apply Standard Gross to All</button>
            </div>
          </div>
        </div>

        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Step 2: Extra Days &amp; Rounding Preferences</h3>
              <p class="rule-help">Fine-tune how extra worked days and final rupee rounding behave across payslips and bank payout sheets.</p>
            </div>
          </div>
          <div class="grid-3">
            <div class="field">
              <label for="pol-sal-mode">Default Mode for New Employees</label>
              <select id="pol-sal-mode" data-pol="default_salary_mode">
                <option value="gross" ${defMode === 'gross' ? 'selected' : ''}>Standard Gross (Traditional)</option>
                <option value="ctc_reverse" ${defMode === 'ctc_reverse' ? 'selected' : ''}>Fixed Monthly CTC (Reverse Band)</option>
              </select>
              <span class="field-hint">Synced with the cards above.</span>
            </div>
            <div class="field">
              <label for="pol-extra-basis">Extra Day Salary Rate Basis</label>
              <select id="pol-extra-basis" data-pol="extra_day_basis">
                <option value="calendar_days" ${extraBasis === 'calendar_days' ? 'selected' : ''}>Calendar Days (Monthly ÷ 30/31)</option>
                <option value="target_days" ${extraBasis === 'target_days' ? 'selected' : ''}>Target Working Days (Monthly ÷ 26)</option>
              </select>
              <span class="field-hint">Formula used when someone works extra days.</span>
            </div>
            <div class="field">
              <label for="pol-round">Salary Rounding Mode</label>
              <select id="pol-round" data-pol="rounding_mode">
                <option value="nearest_rupee" ${p.rounding_mode === 'nearest_rupee' ? 'selected' : ''}>Nearest Rupee (Recommended)</option>
                <option value="ceil" ${p.rounding_mode === 'ceil' ? 'selected' : ''}>Round Up (₹ Ceil)</option>
                <option value="floor" ${p.rounding_mode === 'floor' ? 'selected' : ''}>Round Down (₹ Floor)</option>
                <option value="exact_paise" ${p.rounding_mode === 'exact_paise' ? 'selected' : ''}>Exact Paise (2 decimals)</option>
              </select>
              <span class="field-hint">Applies to payslips, registers &amp; bank payouts.</span>
            </div>
          </div>
        </div>
      ` : ''}

      ${activeTab === 'statutory' ? `
        <!-- TAB 2: PF, ESI & P.TAX -->
        <div class="rule-section-bar">
          <div>
            <h3>India Statutory Contribution Rates</h3>
            <p class="rule-help">Enter simple percentages (like <strong>12%</strong> or <strong>0.75%</strong>) — no confusing decimals needed.</p>
          </div>
          <button type="button" class="btn btn-sm" id="btn-reset-statutory">Restore India 2026 Defaults</button>
        </div>

        <div class="grid-2" style="margin-bottom:16px">
          <div class="rule-card" style="margin-bottom:0">
            <div class="rule-card-head">
              <div>
                <h3>EPF (Provident Fund)</h3>
                <p class="rule-help">Calculated on PF Basic Wage (capped at ₹15,000 if configured per staff).</p>
              </div>
              <span class="badge badge-info">Statutory</span>
            </div>
            <div class="grid-2" style="margin-bottom:12px">
              <div class="field">
                <label for="pol-pf-e">Employee PF Share</label>
                <div class="input-unit-wrap">
                  <input id="pol-pf-e" type="number" min="0" max="50" step="0.5" value="${pfEmpPct}" data-pol-pct="pf_employee_rate" />
                  <span class="input-unit">%</span>
                </div>
                <span class="field-hint">Deducted from employee</span>
              </div>
              <div class="field">
                <label for="pol-pf-c">Employer PF Share</label>
                <div class="input-unit-wrap">
                  <input id="pol-pf-c" type="number" min="0" max="50" step="0.5" value="${pfComPct}" data-pol-pct="pf_employer_rate" />
                  <span class="input-unit">%</span>
                </div>
                <span class="field-hint">Company contribution</span>
              </div>
            </div>
            <div class="field">
              <label for="pol-pf-basic">Default Basic % of Gross (when not fixed per employee)</label>
              <div class="input-unit-wrap">
                <input id="pol-pf-basic" type="number" min="10" max="100" step="5" value="${basicPct}" />
                <span class="input-unit">%</span>
              </div>
            </div>
            <div class="rule-live-preview" style="margin-top:12px">
              <strong>Live Example:</strong> On ₹20,000 Gross (${basicPct}% Basic = ${fmtINR(sampleBasic)}), Emp PF = <strong>${fmtINR(samplePfEmp)}</strong> and Org PF = <strong>${fmtINR(samplePfCom)}</strong>.
            </div>
          </div>

          <div class="rule-card" style="margin-bottom:0">
            <div class="rule-card-head">
              <div>
                <h3>ESIC (State Insurance)</h3>
                <p class="rule-help">Applies to eligible staff with monthly ESI wages up to ₹21,000.</p>
              </div>
              <span class="badge badge-info">Statutory</span>
            </div>
            <div class="grid-2" style="margin-bottom:12px">
              <div class="field">
                <label for="pol-esi-e">Employee ESI Share</label>
                <div class="input-unit-wrap">
                  <input id="pol-esi-e" type="number" min="0" max="20" step="0.05" value="${esiEmpPct}" data-pol-pct="esi_employee_rate" />
                  <span class="input-unit">%</span>
                </div>
                <span class="field-hint">Standard India rate: 0.75%</span>
              </div>
              <div class="field">
                <label for="pol-esi-c">Employer ESI Share</label>
                <div class="input-unit-wrap">
                  <input id="pol-esi-c" type="number" min="0" max="20" step="0.05" value="${esiComPct}" data-pol-pct="esi_employer_rate" />
                  <span class="input-unit">%</span>
                </div>
                <span class="field-hint">Standard India rate: 3.25%</span>
              </div>
            </div>
            <div class="rule-live-preview" style="margin-top:12px">
              <strong>Live Example:</strong> On ₹20,000 Gross, Emp ESI = <strong>${fmtINR(sampleEsiEmp)}</strong> and Org ESI = <strong>${fmtINR(sampleEsiCom)}</strong> (rounded up to next rupee per ESIC rule).
            </div>
          </div>
        </div>

        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>West Bengal Professional Tax (P.Tax) Slabs</h3>
              <p class="rule-help">Monthly P.Tax is picked automatically based on an employee's earned Gross salary.</p>
            </div>
            <div class="toolbar-group">
              <button type="button" class="btn btn-sm" id="btn-add-ptax-slab">+ Add Slab</button>
              <button type="button" class="btn btn-sm" id="btn-reset-ptax">Restore WB 2026 Slabs</button>
            </div>
          </div>

          <div class="ptax-tester-bar">
            <span class="ptax-tester-lbl">Quick Slab Tester:</span>
            <div class="input-unit-wrap" style="max-width:190px">
              <span class="input-unit input-unit-left">₹</span>
              <input id="ptax-quick-gross" type="number" step="500" value="${testGross}" aria-label="Test Gross Salary for P.Tax" />
            </div>
            <span class="ptax-tester-res">Monthly P.Tax Deduction: <strong>${fmtINR(testPtax)}</strong></span>
          </div>

          <div class="table-wrap">
            <table class="responsive-table">
              <thead>
                <tr>
                  <th>Slab Range</th>
                  <th>Min Gross (₹)</th>
                  <th>Max Gross (₹)</th>
                  <th>Monthly P.Tax (₹)</th>
                  <th style="width:70px;text-align:center">Remove</th>
                </tr>
              </thead>
              <tbody>
                ${ptaxSlabs.map((s, i) => `
                  <tr>
                    <td data-label="Slab Range"><span class="badge">${fmtINR(s.min)} – ${Number(s.max) >= 999999 ? 'Above' : fmtINR(s.max)}</span></td>
                    <td data-label="Min Gross (₹)"><input type="number" class="cell-input input-wide" value="${s.min}" data-pt-idx="${i}" data-pt-key="min" /></td>
                    <td data-label="Max Gross (₹)"><input type="number" class="cell-input input-wide" value="${s.max}" data-pt-idx="${i}" data-pt-key="max" /></td>
                    <td data-label="Monthly P.Tax (₹)"><input type="number" class="cell-input input-wide" value="${s.amount}" data-pt-idx="${i}" data-pt-key="amount" /></td>
                    <td data-label="Remove" style="text-align:center">
                      <button type="button" class="btn btn-sm btn-ghost" data-pt-del="${i}" title="Remove slab" ${ptaxSlabs.length <= 1 ? 'disabled' : ''}>✕</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${activeTab === 'attendance' ? `
        <!-- TAB 3: ATTENDANCE & BRANCH SHIFTS -->
        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Late Arrival &amp; Leave Defaults</h3>
              <p class="rule-help">Define grace minutes before marking an employee late, how late arrivals convert to half-day cuts, and annual Casual Leave quota.</p>
            </div>
          </div>
          <div class="grid-3">
            <div class="field">
              <label for="pol-grace">Late Grace Window</label>
              <div class="input-unit-wrap">
                <input id="pol-grace" type="number" min="0" max="120" value="${p.grace_minutes}" data-pol="grace_minutes" />
                <span class="input-unit">min</span>
              </div>
              <span class="field-hint">Allowed buffer after shift start time.</span>
            </div>
            <div class="field">
              <label for="pol-lates">Lates per Half-Day Cut</label>
              <div class="input-unit-wrap">
                <input id="pol-lates" type="number" min="1" max="30" value="${p.lates_per_half_day}" data-pol="lates_per_half_day" />
                <span class="input-unit">lates</span>
              </div>
              <span class="field-hint">Triggers 0.5 day salary deduction.</span>
            </div>
            <div class="field">
              <label for="pol-cl">Default Annual CL Quota</label>
              <div class="input-unit-wrap">
                <input id="pol-cl" type="number" min="0" max="60" value="${p.default_annual_cl}" data-pol="default_annual_cl" />
                <span class="input-unit">days</span>
              </div>
              <span class="field-hint">Default Casual Leave per year for new staff.</span>
            </div>
          </div>
          <div class="rule-live-preview" style="margin-top:14px">
            <strong>Plain-English Summary:</strong> Arriving up to <strong>${p.grace_minutes} minutes</strong> past shift time counts as On Time. Every <strong>${p.lates_per_half_day} late arrivals</strong> in a month deducts <strong>0.5 day</strong> of pay. New employees receive <strong>${p.default_annual_cl} Casual Leave</strong> days per year.
          </div>
        </div>

        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Branch Reporting Times &amp; Extra-Work Caps</h3>
              <p class="rule-help">Set Sales &amp; Service shift start times and optional monthly extra-day limits for each branch of <strong>${esc(compName)}</strong>.</p>
            </div>
            <button type="button" class="btn btn-sm" id="btn-rules-go-branches">Manage Branches →</button>
          </div>
          ${branches.length === 0 ? `
            <div class="rule-live-preview">
              No branches configured yet for this company. Click <strong>Manage Branches →</strong> above to add your first branch.
            </div>
          ` : `
            <div class="table-wrap">
              <table class="responsive-table">
                <thead>
                  <tr>
                    <th>Branch</th>
                    <th>Sales Shift Start</th>
                    <th>Service Shift Start</th>
                    <th>Cap Extra Days?</th>
                    <th>Max Extra Days / Mo</th>
                  </tr>
                </thead>
                <tbody>
                  ${branches.map((b, i) => `
                    <tr>
                      <td data-label="Branch"><strong>${esc(b.name)}</strong></td>
                      <td data-label="Sales Shift Start"><input type="time" value="${esc(b.sales_time || '09:30')}" data-br-idx="${i}" data-br-key="sales_time" /></td>
                      <td data-label="Service Shift Start"><input type="time" value="${esc(b.service_time || '09:00')}" data-br-idx="${i}" data-br-key="service_time" /></td>
                      <td data-label="Cap Extra Days?">
                        <label class="check" style="margin:0">
                          <input type="checkbox" ${b.cap_enabled ? 'checked' : ''} data-br-idx="${i}" data-br-key="cap_enabled" />
                          <span>${b.cap_enabled ? 'Enabled' : 'No Cap'}</span>
                        </label>
                      </td>
                      <td data-label="Max Extra Days / Mo"><input type="number" min="0" max="31" class="cell-input input-days" value="${b.extra_work_cap ?? 4}" data-br-idx="${i}" data-br-key="extra_work_cap" /></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      ` : ''}

      ${activeTab === 'simulator' ? `
        <!-- TAB 4: LIVE SALARY CALCULATOR -->
        <div class="rule-card">
          <div class="rule-card-head">
            <div>
              <h3>Live Reverse CTC Salary Calculator</h3>
              <p class="rule-help">Test any monthly CTC budget safely here — nothing changes in your real payroll. Uses your live PF, ESI &amp; P.Tax rules.</p>
            </div>
          </div>

          <div class="sim-preset-row">
            <span class="sim-preset-lbl">Quick Presets:</span>
            ${[12000, 15000, 20000, 25000, 35000, 50000].map((amt) => `
              <button type="button" class="sim-preset-chip ${Number(state.sim.fixed_ctc) === amt ? 'active' : ''}" data-sim-preset="${amt}">${fmtINR(amt)}</button>
            `).join('')}
          </div>

          <div class="grid-3" style="margin-top:12px">
            <div class="field">
              <label for="sim-ctc">Fixed Monthly Salary Band (₹)</label>
              <div class="input-unit-wrap">
                <span class="input-unit input-unit-left">₹</span>
                <input id="sim-ctc" type="number" step="500" value="${state.sim.fixed_ctc}" />
              </div>
            </div>
            <div class="field">
              <label for="sim-cal">Calendar Days / Target Days</label>
              <div style="display:flex;gap:8px">
                <input id="sim-cal" type="number" value="${state.sim.cal_days}" style="width:50%" title="Calendar days in month" />
                <input id="sim-target" type="number" value="${state.sim.target_days}" style="width:50%" title="Target working days" />
              </div>
            </div>
            <div class="field">
              <label for="sim-worked">Days Worked (Try 26 vs 27)</label>
              <input id="sim-worked" type="number" step="0.5" value="${state.sim.worked_days}" />
            </div>
          </div>

          <div class="toggle-row" style="padding-top:12px;padding-bottom:6px">
            <label class="check"><input type="checkbox" id="sim-pf" ${state.sim.pf_enabled ? 'checked' : ''} /> Include PF (Emp + Org)</label>
            <label class="check"><input type="checkbox" id="sim-esi" ${state.sim.esi_enabled ? 'checked' : ''} /> Include ESI (Emp + Org)</label>
            <label class="check"><input type="checkbox" id="sim-ptax" ${state.sim.ptax_enabled ? 'checked' : ''} /> Include WB P.Tax</label>
          </div>

          <!-- Visual Cost Split Bar -->
          <div class="sim-split-wrap">
            <div class="sim-split-bar" aria-label="Monthly salary cost breakdown">
              <div class="sim-split-seg seg-inhand" style="width:${inHandShare.toFixed(1)}%" title="Employee In-Hand: ${fmtINR(simRes.inHand)}"></div>
              <div class="sim-split-seg seg-empstat" style="width:${empStatShare.toFixed(1)}%" title="Employee Deductions: ${fmtINR(empStatTotal)}"></div>
              <div class="sim-split-seg seg-orgstat" style="width:${orgStatShare.toFixed(1)}%" title="Employer Statutory: ${fmtINR(orgStatTotal)}"></div>
            </div>
            <div class="sim-legend">
              <span><i class="sim-dot seg-inhand"></i> Employee In-Hand: <strong>${fmtINR(simRes.inHand)}</strong> (${inHandShare.toFixed(1)}%)</span>
              <span><i class="sim-dot seg-empstat"></i> Employee Deductions: <strong>${fmtINR(empStatTotal)}</strong> (${empStatShare.toFixed(1)}%)</span>
              <span><i class="sim-dot seg-orgstat"></i> Employer Statutory: <strong>${fmtINR(orgStatTotal)}</strong> (${orgStatShare.toFixed(1)}%)</span>
            </div>
          </div>

          <div class="sim-results">
            <div class="sim-metric">
              <div class="sim-metric-label">Reverse Gross</div>
              <div class="sim-metric-val">${fmtINR(simRes.gross)}</div>
            </div>
            <div class="sim-metric">
              <div class="sim-metric-label">PF (Emp + Org)</div>
              <div class="sim-metric-val">${fmtINR(simRes.pf_emp)} + ${fmtINR(simRes.pf_com)}</div>
            </div>
            <div class="sim-metric">
              <div class="sim-metric-label">ESI (Emp + Org)</div>
              <div class="sim-metric-val">${fmtINR(simRes.esi_emp)} + ${fmtINR(simRes.esi_com)}</div>
            </div>
            <div class="sim-metric">
              <div class="sim-metric-label">P.Tax Deduction</div>
              <div class="sim-metric-val">${fmtINR(simRes.ptax)}</div>
            </div>
            <div class="sim-metric">
              <div class="sim-metric-label">Extra Day Pay (${simRes.extraDays}d)</div>
              <div class="sim-metric-val" style="color:var(--accent)">+${fmtINR(simRes.extraDayPay)}</div>
            </div>
            <div class="sim-metric highlight">
              <div class="sim-metric-label">Employee In-Hand Bank</div>
              <div class="sim-metric-val">${fmtINR(simRes.inHand)}</div>
            </div>
            <div class="sim-metric highlight" style="grid-column: span 2">
              <div class="sim-metric-label">Total All-Inclusive Company Cost</div>
              <div class="sim-metric-val">${fmtINR(simRes.totalOutflow)} <span style="font-size:12px;font-weight:500;color:var(--ink-2)">(${simRes.extraDays > 0 ? `Band ${fmtINR(simRes.total_ctc)} + Extra ${fmtINR(simRes.extraDayPay)}` : 'Strictly inside fixed band'})</span></div>
            </div>
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

function renderQA() {
  const h = state.health || {};
  const gates = state.store.qa_qc_gates || [];
  return `
    <div class="view">
      <div class="grid-2">
        <div class="card">
          <h2>Zero Internal Drive Storage Proof</h2>
          <div class="table-wrap">
            <table class="responsive-table">
              <tbody>
                <tr><td data-label="External Project Root"><strong>External Project Root</strong></td><td data-label="Path" class="mono path-break">${esc(h.payroll_root)}</td></tr>
                <tr><td data-label="Live Autosave Store"><strong>Live Autosave Store</strong></td><td data-label="Path" class="mono path-break">${esc(h.store_path)}</td></tr>
                <tr><td data-label="PostgreSQL 16 Data Dir"><strong>PostgreSQL 16 Data Dir</strong></td><td data-label="Path" class="mono path-break">${esc(h.db_data_directory)}</td></tr>
                <tr><td data-label="Rolling Autosave Backups"><strong>Rolling Autosave Backups</strong></td><td data-label="Count"><strong>${h.autosave_backups ?? 0}</strong> snapshots inside <span class="mono">./data/backups/</span></td></tr>
                <tr><td data-label="Localhost Binding"><strong>Localhost Binding</strong></td><td data-label="Address" class="mono">${esc(h.bind_host)}:${esc(h.port)} (Private)</td></tr>
                <tr><td data-label="Internal Drive Writes"><strong>Internal Drive Writes</strong></td><td data-label="Status"><span class="badge badge-pass">0 Bytes</span></td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <h2>QA / QC Gate History (Min 95 / 100)</h2>
          <div class="table-wrap">
            <table class="responsive-table">
              <thead><tr><th>Gate</th><th class="num">Score</th><th>Status</th><th>Reviewer</th></tr></thead>
              <tbody>
                ${gates.map((g) => {
                  const label = g.gate_label || g.gate_name || g.name || g.phase || 'Release Gate';
                  const score = Number(g.score_total ?? g.score ?? 0);
                  const maxScore = Number(g.max_score || 100);
                  const status = g.status || (score >= 95 ? 'PASS' : 'REVIEW');
                  const reviewer = g.reviewed_by || g.reviewer || 'QA/QC Gate';
                  return `
                  <tr>
                    <td data-label="Gate">${esc(label)}</td>
                    <td data-label="Score" class="num"><strong>${score}/${maxScore}</strong></td>
                    <td data-label="Status"><span class="badge ${status === 'PASS' ? 'badge-pass' : 'badge-risk'}">${esc(status)}</span></td>
                    <td data-label="Reviewer" class="mono">${esc(reviewer)}</td>
                  </tr>
                `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

// ---------- Modals & Drawers ----------
function openEmployeeDrawer(empId = null) {
  const isNew = !empId;
  const defMode = state.store.policies.default_salary_mode || 'gross';
  const e = isNew ? {
    id: `emp-${String(state.store.employees.length + 1).padStart(3, '0')}`,
    code: `NEW-${state.store.employees.length + 1}`,
    name: '', branch: getActiveBranches()[0] || 'Head Office', department: getActiveDepartments()[0] || 'Sales', doj: new Date().toISOString().slice(0, 10),
    dol: '',
    status: 'active', salary_mode: defMode, base_gross: 20000, balance_cl: 12,
    pf_enabled: false, esi_enabled: false, ptax_enabled: true,
    bank_account: '', ifsc: '', inc_25_26: 0, inc_26_27: 0
  } : state.store.employees.find((x) => x.id === empId);

  const curMode = e.salary_mode || defMode;
  const needsDol = e.status !== 'active';

  openDrawer(isNew ? 'Add New Employee' : `Edit ${e.name}`, `
    <form id="emp-form" class="form-grid">
      <div class="field"><label>Full Name *</label><input required name="name" value="${esc(e.name)}" /></div>
      <div class="field"><label>Employee Code *</label><input required name="code" value="${esc(e.code)}" /></div>
      <div class="field"><label>Branch</label>
        <select name="branch">${getActiveBranches().map((b) => `<option value="${esc(b)}" ${e.branch === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>
      </div>
      <div class="field"><label>Department</label>
        <select name="department">${getActiveDepartments().map((d) => `<option value="${esc(d)}" ${e.department === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      </div>
      <div class="field">
        <label for="emp-status-sel">Employment Status</label>
        <select name="status" id="emp-status-sel">
          <option value="active" ${e.status === 'active' ? 'selected' : ''}>Active</option>
          <option value="hold" ${e.status === 'hold' ? 'selected' : ''}>On Hold (Inactive)</option>
          <option value="left" ${e.status === 'left' ? 'selected' : ''}>Left / Resigned</option>
        </select>
      </div>
      <div class="field">
        <label for="emp-doj">Date of Joining (DOJ) <span style="color:var(--risk-ink)">*</span></label>
        <input type="date" id="emp-doj" name="doj" value="${esc(e.doj || '')}" required />
      </div>
      <div class="field" style="grid-column:1 / -1">
        <label for="emp-dol" id="emp-dol-label">
          Date of Leaving / Inactive Date (DOL) ${needsDol ? '<span style="color:var(--risk-ink);font-weight:700">* Mandatory for Left / Inactive</span>' : '<span style="color:var(--muted);font-weight:400">(Optional while Active)</span>'}
        </label>
        <input type="date" id="emp-dol" name="dol" value="${esc(e.dol || '')}" ${needsDol ? 'required' : ''} />
        <div id="emp-dol-error" style="display:none;font-size:12px;color:var(--risk-ink);font-weight:600;margin-top:3px"></div>
      </div>
      <div class="field" style="grid-column:1 / -1">
        <label>Salary Calculation Mode</label>
        <select name="salary_mode" id="emp-salary-mode">
          <option value="gross" ${curMode === 'gross' ? 'selected' : ''}>Standard Gross (Excel Mode)</option>
          <option value="ctc_reverse" ${curMode === 'ctc_reverse' ? 'selected' : ''}>Fixed Monthly CTC (Reverse Calc — All-Inclusive Band + Extra Day Pay)</option>
        </select>
      </div>
      <div class="field">
        <label id="emp-salary-label">${curMode === 'ctc_reverse' ? 'Fixed Monthly CTC Band (₹)' : 'Monthly Base Gross (₹)'}</label>
        <input type="number" name="base_gross" value="${e.base_gross}" />
      </div>
      <div class="field"><label>Balance CL</label><input type="number" step="0.5" name="balance_cl" value="${e.balance_cl ?? 12}" /></div>
      <div class="field"><label>Bank Account Number</label><input name="bank_account" value="${esc(e.bank_account)}" /></div>
      <div class="field"><label>IFSC Code</label><input name="ifsc" value="${esc(e.ifsc)}" /></div>
      <div style="grid-column:1 / -1" class="toggle-row">
        <label class="check"><input type="checkbox" name="pf_enabled" ${e.pf_enabled ? 'checked' : ''} /> PF Applicable</label>
        <label class="check"><input type="checkbox" name="esi_enabled" ${e.esi_enabled ? 'checked' : ''} /> ESI Applicable</label>
        <label class="check"><input type="checkbox" name="ptax_enabled" ${e.ptax_enabled ? 'checked' : ''} /> P.Tax Applicable</label>
      </div>
      <div style="grid-column:1 / -1;font-size:12px;color:var(--ink-2);background:var(--surface-2);border:1px solid var(--border);border-radius:7px;padding:10px" id="emp-ctc-hint">
        ${curMode === 'ctc_reverse'
          ? 'In <strong>Reverse CTC</strong> mode, PF (Emp+Org), ESI (Emp+Org), P.Tax &amp; In-Hand stay strictly inside this fixed monthly amount for full target days. Any extra worked day adds extra day salary on top.'
          : 'In <strong>Standard Gross</strong> mode, employer PF &amp; ESI are added on top of Gross (matches 2026 Excel sheets).'}
      </div>
      <div style="grid-column:1 / -1;display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button type="submit" class="btn btn-primary">Save &amp; Autosave</button>
      </div>
    </form>
  `);

  const statusSel = document.getElementById('emp-status-sel');
  const dolInput = document.getElementById('emp-dol');
  const dolLabel = document.getElementById('emp-dol-label');
  const dolErr = document.getElementById('emp-dol-error');

  const syncDolRequirement = () => {
    const req = statusSel.value !== 'active';
    dolInput.required = req;
    dolLabel.innerHTML = req
      ? 'Date of Leaving / Inactive Date (DOL) <span style="color:var(--risk-ink);font-weight:700">* Mandatory for Left / Inactive</span>'
      : 'Date of Leaving / Inactive Date (DOL) <span style="color:var(--muted);font-weight:400">(Optional while Active)</span>';
    if (!req) {
      dolErr.style.display = 'none';
      dolInput.style.borderColor = '';
    }
  };
  statusSel.onchange = syncDolRequirement;
  dolInput.oninput = () => {
    if (dolInput.value) {
      dolErr.style.display = 'none';
      dolInput.style.borderColor = '';
    }
  };

  const modeSel = document.getElementById('emp-salary-mode');
  modeSel.onchange = () => {
    const isCtc = modeSel.value === 'ctc_reverse';
    document.getElementById('emp-salary-label').textContent = isCtc ? 'Fixed Monthly CTC Band (₹)' : 'Monthly Base Gross (₹)';
    document.getElementById('emp-ctc-hint').innerHTML = isCtc
      ? 'In <strong>Reverse CTC</strong> mode, PF (Emp+Org), ESI (Emp+Org), P.Tax &amp; In-Hand stay strictly inside this fixed monthly amount for full target days. Any extra worked day adds extra day salary on top.'
      : 'In <strong>Standard Gross</strong> mode, employer PF &amp; ESI are added on top of Gross (matches 2026 Excel sheets).';
  };

  document.getElementById('emp-form').onsubmit = (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const statusVal = String(fd.get('status'));
    const dojVal = String(fd.get('doj') || '').trim();
    const dolVal = String(fd.get('dol') || '').trim();

    if (statusVal !== 'active' && !dolVal) {
      dolErr.textContent = 'Leaving Date (DOL) is mandatory when marking an employee as Left or Inactive/On Hold.';
      dolErr.style.display = 'block';
      dolInput.style.borderColor = 'var(--risk-ink)';
      dolInput.focus();
      showToast('Please enter the Leaving Date before saving.');
      return;
    }
    if (dojVal && dolVal && dolVal < dojVal) {
      dolErr.textContent = 'Leaving Date (DOL) cannot be earlier than Date of Joining (DOJ).';
      dolErr.style.display = 'block';
      dolInput.style.borderColor = 'var(--risk-ink)';
      dolInput.focus();
      showToast('Leaving Date must be on or after Joining Date.');
      return;
    }

    const updated = {
      ...e,
      name: String(fd.get('name')).trim(),
      code: String(fd.get('code')).trim(),
      branch: String(fd.get('branch')),
      department: String(fd.get('department')),
      doj: dojVal,
      dol: statusVal === 'active' ? dolVal : dolVal,
      status: statusVal,
      salary_mode: String(fd.get('salary_mode')),
      base_gross: Number(fd.get('base_gross')) || 0,
      balance_cl: Number(fd.get('balance_cl')) || 0,
      bank_account: String(fd.get('bank_account')).trim(),
      ifsc: String(fd.get('ifsc')).trim().toUpperCase(),
      pf_enabled: fd.get('pf_enabled') === 'on',
      esi_enabled: fd.get('esi_enabled') === 'on',
      ptax_enabled: fd.get('ptax_enabled') === 'on'
    };
    const buildFreshPayrollRec = (empObj, mobj) => {
      const calDays = Number(mobj.calendar_days || 30);
      const targetDays = Number(mobj.target_days || (calDays - 4));
      const rec = {
        employee_id: empObj.id, branch: empObj.branch, department: empObj.department,
        salary_mode: empObj.salary_mode || state.store.policies.default_salary_mode || 'gross',
        present_from_system: targetDays, cl_used: 0, attendance_delta: 0,
        late_deduction_days: 0, payable_days: calDays, base_gross: empObj.base_gross,
        gross_on_attendance: empObj.base_gross, extra_days_count: 0, extra_day_pay: 0,
        inc_25_26: empObj.inc_25_26 || 0, inc_26_27: empObj.inc_26_27 || 0,
        extra_h: 0, extra_cl: 0, advance_deduction: 0,
        pf_deduction: 0, esi_deduction: 0, ptax_deduction: 0,
        net_pay: empObj.base_gross, in_hand_bank: empObj.base_gross, com_pf: 0, com_esi: 0,
        total_company_cost: empObj.base_gross, payment_status: 'pending', notes: ''
      };
      return recalcRecord(rec, mobj, empObj, true);
    };

    if (isNew) {
      state.store.employees.push(updated);
      const mobj = state.store.payroll_months?.[state.selectedMonth];
      if (updated.status === 'active' && mobj && !isMonthLocked(mobj) && !mobj.records.some((r) => r.employee_id === updated.id)) {
        mobj.records.push(buildFreshPayrollRec(updated, mobj));
      }
    } else {
      Object.assign(e, updated);
      if (String(updated.status || '').toLowerCase() === 'left') {
        // Immediately remove Left employee from all open/live (non-locked) payroll months
        for (const m of Object.values(state.store.payroll_months || {})) {
          if (m && !isMonthLocked(m) && Array.isArray(m.records)) {
            m.records = m.records.filter((r) => r.employee_id !== e.id);
          }
        }
      } else {
        const mobj = state.store.payroll_months?.[state.selectedMonth];
        if (mobj && !isMonthLocked(mobj)) {
          const rec = mobj.records.find((r) => r.employee_id === e.id);
          if (rec) {
            rec.base_gross = updated.base_gross;
            rec.salary_mode = updated.salary_mode;
            rec.branch = updated.branch;
            rec.department = updated.department;
            recalcRecord(rec, mobj, updated, false);
          } else if (updated.status === 'active') {
            mobj.records.push(buildFreshPayrollRec(updated, mobj));
          }
        }
      }
    }
    closeDrawer();
    render();
    const selM = state.store.payroll_months?.[state.selectedMonth];
    const saveMsg = isNew
      ? 'Employee added & saved'
      : (String(updated.status || '').toLowerCase() === 'left'
        ? 'Employee marked as Left & removed from open monthly payroll'
        : (selM && isMonthLocked(selM) ? 'Employee updated (locked month preserved)' : 'Employee updated & payroll recalculated'));
    scheduleAutosave(saveMsg);
  };
}

function numberToWordsINR(num) {
  const n = Math.round(Math.max(0, Number(num) || 0));
  if (n === 0) return 'Rupees Zero Only';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (x) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ' ' + ones[x % 10] : ''}`);
  const threeDigits = (x) => {
    const h = Math.floor(x / 100);
    const rem = x % 100;
    return `${h ? ones[h] + ' Hundred' : ''}${h && rem ? ' ' : ''}${rem ? twoDigits(rem) : ''}`;
  };
  let parts = [];
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `Rupees ${parts.join(' ')} Only`;
}

function buildPayslipHTML(r, e, mobj, ym) {
  const isCtc = getSalaryMode(r, e) === 'ctc_reverse';
  const extraDayPay = Number(r.extra_day_pay || 0);
  const otherExtras = Number(r.inc_25_26 || 0) + Number(r.inc_26_27 || 0) + Number(r.extra_h || 0) + Number(r.extra_cl || 0);
  const totalEarnings = Number(r.gross_on_attendance || 0) + extraDayPay + otherExtras;
  const pfEmp = Number(r.pf_deduction || 0);
  const esiEmp = Number(r.esi_deduction || 0);
  const ptax = Number(r.ptax_deduction || 0);
  const adv = Number(r.advance_deduction || 0);
  const totalDeductions = pfEmp + esiEmp + ptax + adv;
  const pfOrg = Number(r.com_pf || 0);
  const esiOrg = Number(r.com_esi || 0);
  const totalOrg = pfOrg + esiOrg;

  const cmpMeta = state.store?.meta || {};
  const cmpName = cmpMeta.company_name || 'Simple HR';
  const cmpLogo = cmpMeta.company_logo || '';
  const cmpAddrParts = [cmpMeta.company_address, cmpMeta.company_city, cmpMeta.company_state, cmpMeta.company_pincode].filter(Boolean);
  const cmpAddr = cmpAddrParts.join(', ');
  return `
    <div class="ps-sheet">
      <div class="ps-header">
        <div class="ps-header-brand">
          ${cmpLogo ? `<img src="${esc(cmpLogo)}" alt="${esc(cmpName)}" class="ps-logo-img" />` : ''}
          <div>
            <div class="ps-company">${esc(cmpName)}</div>
            <div class="ps-subtitle">SALARY SLIP / PAYSLIP · ${esc(r.branch)} Branch (${esc(r.department)})</div>
            ${cmpAddr ? `<div class="ps-subtitle" style="font-size:10.5px;margin-top:2px">${esc(cmpAddr)}</div>` : ''}
          </div>
        </div>
        <div class="ps-period-box">
          <div class="ps-period-title">Pay Period</div>
          <div class="ps-period-val">${monthLabel(ym)}</div>
          <div style="margin-top:4px">
            <span class="badge ${isCtc ? 'badge-pass' : 'badge-info'}">${isCtc ? 'Reverse CTC Band' : 'Standard Gross'}</span>
            <span class="badge ${r.payment_status === 'paid' ? 'badge-pass' : r.payment_status === 'hold' ? 'badge-warn' : 'badge-info'}">${esc(String(r.payment_status || 'pending').toUpperCase())}</span>
          </div>
        </div>
      </div>

      <div class="ps-meta-grid">
        <div class="ps-meta-item"><div class="ps-meta-lbl">Employee Name</div><div class="ps-meta-val">${esc(e.name || r.employee_id)}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Employee Code</div><div class="ps-meta-val mono">${esc(e.code || '—')}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Branch / Dept</div><div class="ps-meta-val">${esc(r.branch)} · ${esc(r.department)}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Date of Joining</div><div class="ps-meta-val mono">${esc(e.doj || '—')}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Bank A/C Number</div><div class="ps-meta-val mono">${esc(e.bank_account || 'Not Provided')}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">IFSC Code</div><div class="ps-meta-val mono">${esc(e.ifsc || 'Not Provided')}</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Month / Target Days</div><div class="ps-meta-val">${mobj.calendar_days} cal / ${mobj.target_days} target</div></div>
        <div class="ps-meta-item"><div class="ps-meta-lbl">Present / CL / Late / Pay Days</div><div class="ps-meta-val">${r.present_from_system}P + ${r.cl_used}CL − ${r.late_deduction_days}L = <strong>${r.payable_days}d</strong></div></div>
      </div>

      <div class="ps-two-col">
        <table class="ps-table">
          <thead>
            <tr><th class="ps-earn-h">Earnings</th><th class="ps-earn-h num">Amount (₹)</th></tr>
          </thead>
          <tbody>
            <tr><td>${isCtc ? 'Fixed Monthly CTC Band' : 'Base Monthly Gross'}</td><td class="num" style="color:#6B7280">${fmtINR(r.base_gross)}</td></tr>
            <tr><td>${isCtc ? 'Reverse-Calculated Gross' : 'Earned Gross on Attendance'}</td><td class="num"><strong>${fmtINR(r.gross_on_attendance)}</strong></td></tr>
            ${extraDayPay > 0 ? `<tr><td>Extra Day Salary (${r.extra_days_count} extra day)</td><td class="num">${fmtINR(extraDayPay)}</td></tr>` : ''}
            ${otherExtras > 0 ? `<tr><td>Increments / Extra Allowances</td><td class="num">${fmtINR(otherExtras)}</td></tr>` : ''}
            <tr class="ps-total-row"><td>Total Earnings</td><td class="num">${fmtINR(totalEarnings)}</td></tr>
          </tbody>
        </table>

        <table class="ps-table">
          <thead>
            <tr><th class="ps-ded-h">Employee Deductions</th><th class="ps-ded-h num">Amount (₹)</th></tr>
          </thead>
          <tbody>
            <tr><td>Employee PF (EPF ${Math.round(Number(state.store.policies.pf_employee_rate ?? 0.12) * 100)}%)</td><td class="num">${fmtINR(pfEmp)}</td></tr>
            <tr><td>Employee ESI (${(Number(state.store.policies.esi_employee_rate ?? 0.0075) * 100).toFixed(2)}%)</td><td class="num">${fmtINR(esiEmp)}</td></tr>
            <tr><td>West Bengal Professional Tax (P.Tax)</td><td class="num">${fmtINR(ptax)}</td></tr>
            <tr><td>Advance / Other Deduction</td><td class="num">${fmtINR(adv)}</td></tr>
            <tr class="ps-total-row"><td>Total Deductions</td><td class="num">${fmtINR(totalDeductions)}</td></tr>
          </tbody>
        </table>
      </div>

      <div class="ps-net-banner">
        <div>
          <div class="ps-net-lbl">Net In-Hand Bank Pay</div>
          <div class="ps-net-words">${esc(numberToWordsINR(r.in_hand_bank))}</div>
        </div>
        <div class="ps-net-amt">${fmtINR(r.in_hand_bank)}</div>
      </div>

      <div class="ps-ctc-box">
        <div><div class="ps-ctc-lbl">Employer PF (Org)</div><div class="ps-ctc-val">${fmtINR(pfOrg)}</div></div>
        <div><div class="ps-ctc-lbl">Employer ESI (Org)</div><div class="ps-ctc-val">${fmtINR(esiOrg)}</div></div>
        <div><div class="ps-ctc-lbl">Total Org Statutory</div><div class="ps-ctc-val">${fmtINR(totalOrg)}</div></div>
        <div><div class="ps-ctc-lbl">Total Company Cost (CTC)</div><div class="ps-ctc-val" style="color:#0F5132">${fmtINR(r.total_company_cost)}</div></div>
      </div>

      ${isCtc ? `<div class="ps-note"><strong>Reverse CTC Calculation Note:</strong> Employee &amp; Employer PF, Employee &amp; Employer ESI, and WB P.Tax are reverse-calculated strictly inside the fixed monthly CTC band of ${fmtINR(r.base_gross)}.${extraDayPay > 0 ? ` Extra worked day pay (+${fmtINR(extraDayPay)}) is added on top.` : ''}</div>` : ''}
      ${r.notes ? `<div class="ps-note"><strong>Remarks:</strong> ${esc(r.notes)}</div>` : ''}

      <div class="ps-sign-row">
        <div class="ps-sign-box">Employee Signature</div>
        <div class="ps-sign-box">Authorized Signatory</div>
      </div>
      <div class="ps-note" style="text-align:center;margin-top:12px;color:#6B7280">Computer-generated payslip · Printed on ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
    </div>
  `;
}

function openPayslip(empId) {
  const ym = state.selectedMonth;
  const mobj = state.store.payroll_months[ym];
  const r = mobj.records.find((x) => x.employee_id === empId);
  const e = getEmpMap().get(empId) || {};
  if (!r) return;

  const html = buildPayslipHTML(r, e, mobj, ym);
  openDrawer(`Payslip Preview — ${e.name || empId} (${monthLabel(ym)})`, `
    ${html}
    <div class="no-print" style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;flex-wrap:wrap">
      <button class="btn" id="btn-print-payslip-close">Close</button>
      <button class="btn" id="btn-print-payslip">Print A4</button>
      <button class="btn btn-primary" id="btn-download-payslip-pdf">Download PDF</button>
    </div>
  `, true);

  const printRoot = document.getElementById('print-payslip-root');
  if (printRoot) printRoot.innerHTML = html;

  const closeBtn = document.getElementById('btn-print-payslip-close');
  if (closeBtn) closeBtn.onclick = closeDrawer;

  const printBtn = document.getElementById('btn-print-payslip');
  if (printBtn) {
    printBtn.onclick = () => {
      if (printRoot) printRoot.innerHTML = html;
      window.print();
    };
  }

  const pdfBtn = document.getElementById('btn-download-payslip-pdf');
  if (pdfBtn) pdfBtn.onclick = () => downloadPayslipPDF(empId);
}

async function downloadPayslipPDF(empId) {
  const ym = state.selectedMonth;
  if (!ym || !empId) return;
  try {
    // Flush any pending unsaved edits so the downloaded PDF matches the screen 100%
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      const headers = { 'Content-Type': 'application/json' };
      const csrf = window.HRMS_V2?.state?.csrfToken;
      if (csrf) headers['X-CSRF-Token'] = csrf;
      await fetch('/api/save', {
        method: 'POST',
        headers,
        body: JSON.stringify({ store: state.store })
      });
      setAutosavePill('saved', 'All changes saved');
    }
    const url = `/api/payslip-pdf/${encodeURIComponent(ym)}/${encodeURIComponent(empId)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Downloading A4 PDF payslip…');
  } catch (e) {
    showToast(`PDF download error: ${e.message}`);
  }
}

function createNewMonth(explicitYm) {
  const months = Object.keys(state.store.payroll_months || {}).sort();
  const last = months[months.length - 1];
  let y, m;
  if (typeof explicitYm === 'string' && /^\d{4}-\d{2}$/.test(explicitYm)) {
    [y, m] = explicitYm.split('-').map(Number);
  } else if (!last) {
    const now = new Date();
    y = now.getFullYear();
    m = now.getMonth() + 1;
  } else {
    [y, m] = last.split('-').map(Number);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  const nextYm = `${y}-${String(m).padStart(2, '0')}`;
  if (state.store.payroll_months[nextYm]) {
    setGlobalActiveMonth(nextYm, { quiet: true });
    return;
  }
  const calDays = new Date(y, m, 0).getDate();
  const targetDays = calDays - 4;
  const activeEmps = state.store.employees.filter((e) => e.status === 'active');
  const records = activeEmps.map((e) => {
    const rec = {
      employee_id: e.id, branch: e.branch, department: e.department,
      salary_mode: e.salary_mode || state.store.policies.default_salary_mode || 'gross',
      present_from_system: targetDays, cl_used: 0, attendance_delta: 0,
      late_deduction_days: 0, payable_days: calDays, base_gross: e.base_gross,
      gross_on_attendance: e.base_gross, extra_days_count: 0, extra_day_pay: 0,
      inc_25_26: e.inc_25_26 || 0, inc_26_27: e.inc_26_27 || 0,
      extra_h: 0, extra_cl: 0, advance_deduction: 0,
      pf_deduction: 0, esi_deduction: 0, ptax_deduction: 0,
      net_pay: e.base_gross, in_hand_bank: e.base_gross, com_pf: 0, com_esi: 0,
      total_company_cost: e.base_gross, payment_status: 'pending', notes: ''
    };
    return recalcRecord(rec, { calendar_days: calDays, target_days: targetDays }, e, true);
  });
  state.store.payroll_months[nextYm] = {
    month: nextYm, calendar_days: calDays, target_days: targetDays,
    status: 'draft', source_file: 'Generated in HRMS', records
  };
  if (!['dashboard', 'payroll', 'attendance', 'reports'].includes(state.view)) {
    state.view = 'payroll';
  }
  setGlobalActiveMonth(nextYm, { quiet: true, silent: true });
  render();
  scheduleAutosave(`Created ${monthLabel(nextYm)} payroll run`);
}
window.createNewMonth = createNewMonth;

// ---------- Main Render & Event Wiring ----------
const VIEW_TITLES = {
  dashboard: 'Dashboard',
  payroll: 'Monthly Payroll',
  employees: 'Employees',
  increments: 'Salary Raises',
  attendance: 'Attendance & Leaves',
  reports: 'Reports',
  ai: 'Smart Assistant',
  compliance: 'Tax & Compliance',
  operations: 'Loans & Bank Matching',
  company: 'Company & Branches',
  settings: 'Payroll Rules',
  local_share: 'Local Share',
  qa: 'Backups & Access'
};
const VALID_VIEWS = new Set(Object.keys(VIEW_TITLES));
const navHistory = [];

function closeMobileRail() {
  document.getElementById('app-rail')?.classList.remove('open');
  document.getElementById('rail-backdrop')?.classList.remove('open');
}

function updateNavChrome() {
  const title = VIEW_TITLES[state.view] || 'Simple HR';
  const pageTitleEl = document.getElementById('page-title');
  if (pageTitleEl) pageTitleEl.textContent = title;
  const crumbCur = document.getElementById('crumb-current');
  if (crumbCur) crumbCur.textContent = title;
  const crumbHome = document.getElementById('crumb-home');
  if (crumbHome) crumbHome.disabled = state.view === 'dashboard';

  const backBtn = document.getElementById('btn-nav-back');
  if (backBtn) {
    const prev = navHistory.length ? navHistory[navHistory.length - 1] : null;
    backBtn.disabled = !prev;
    backBtn.title = prev ? `Back to ${VIEW_TITLES[prev] || prev}` : 'No previous page';
  }
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  const dockPrimaryViews = new Set(['dashboard', 'payroll', 'employees', 'attendance']);
  document.querySelectorAll('#mobile-bottom-dock [data-dock-view]').forEach((b) => {
    const isActive = b.dataset.dockView === state.view;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-current', isActive ? 'page' : 'false');
  });
  const moreDockBtn = document.getElementById('btn-dock-more');
  if (moreDockBtn) {
    const isMoreActive = !dockPrimaryViews.has(state.view);
    moreDockBtn.classList.toggle('active', isMoreActive);
  }
}

async function navigateToView(view, { push = true, resetSearch = true } = {}) {
  const target = VALID_VIEWS.has(view) ? view : 'dashboard';
  closeMobileRail();
  window.UI_LOADER?.start();
  try {
    if (push && state.view && state.view !== target) {
      navHistory.push(state.view);
      if (navHistory.length > 30) navHistory.shift();
      try { window.history.pushState({ view: target }, '', `#${target}`); } catch (err) { console.warn('History push skipped:', err.message); }
    } else if (!window.location.hash || window.location.hash.slice(1) !== target) {
      try { window.history.replaceState({ view: target }, '', `#${target}`); } catch (err) { console.warn('History replace skipped:', err.message); }
    }
    state.view = target;
    if (resetSearch) state.search = '';
    if (target === 'ai' && window.AI_SENTINEL) {
      await window.AI_SENTINEL.loadHubData();
    } else if (target === 'local_share' && window.LOCAL_SHARE_UI) {
      await window.LOCAL_SHARE_UI.loadData();
    } else if (window.HRMS_V2 && (target === 'compliance' || target === 'qa' || target === 'operations' || target === 'reports')) {
      await window.HRMS_V2.loadViewData(target);
    }
    render();
  } finally {
    window.UI_LOADER?.done();
  }
}
window.navigateToView = navigateToView;

function goBackView() {
  if (navHistory.length > 0) {
    const prev = navHistory.pop();
    navigateToView(prev, { push: false });
  } else if (state.view !== 'dashboard') {
    navigateToView('dashboard', { push: false });
  }
}
window.goBackView = goBackView;

function render() {
  if (!VALID_VIEWS.has(state.view)) state.view = 'dashboard';
  updateNavChrome();

  const root = document.getElementById('app-root');
  const sameView = render._lastView === state.view;
  const savedPageScrollY = sameView ? window.scrollY : 0;
  const savedScrolls = sameView
    ? Array.from(root.querySelectorAll('.table-wrap')).map((w) => ({ l: w.scrollLeft, t: w.scrollTop }))
    : [];
  render._lastView = state.view;

  if (state.view === 'dashboard') root.innerHTML = renderDashboard();
  else if (state.view === 'payroll') root.innerHTML = renderPayroll();
  else if (state.view === 'employees') root.innerHTML = renderEmployees();
  else if (state.view === 'increments') root.innerHTML = renderIncrements();
  else if (state.view === 'attendance') root.innerHTML = renderAttendance();
  else if (state.view === 'reports' && window.HRMS_V2) root.innerHTML = window.HRMS_V2.renderReportsView();
  else if (state.view === 'ai' && window.AI_SENTINEL) root.innerHTML = window.AI_SENTINEL.renderHubView();
  else if (state.view === 'compliance' && window.HRMS_V2) root.innerHTML = window.HRMS_V2.renderComplianceView();
  else if (state.view === 'operations' && window.HRMS_V2) root.innerHTML = window.HRMS_V2.renderOperationsView();
  else if (state.view === 'company' && window.HRMS_V2) root.innerHTML = window.HRMS_V2.renderCompanyView();
  else if (state.view === 'settings') root.innerHTML = renderSettings();
  else if (state.view === 'local_share' && window.LOCAL_SHARE_UI) root.innerHTML = window.LOCAL_SHARE_UI.renderView();
  else if (state.view === 'qa' && window.HRMS_V2) root.innerHTML = window.HRMS_V2.renderGovernanceView();

  if (!sameView) {
    root.classList.remove('m3-view-enter');
    void root.offsetWidth;
    root.classList.add('m3-view-enter');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  animateKPIs();
  bindEvents();
  if (state.view === 'ai' && window.AI_SENTINEL) window.AI_SENTINEL.wireHubView();
  if (state.view === 'local_share' && window.LOCAL_SHARE_UI) window.LOCAL_SHARE_UI.bindEvents();
  window.AI_SENTINEL?.onViewChanged?.(state.view);
  window.LOCAL_SHARE_UI?.onViewChanged?.(state.view);
  enhanceWideTables(root);
  if (sameView) {
    if (savedScrolls.length) {
      const newWraps = root.querySelectorAll('.table-wrap');
      savedScrolls.forEach((pos, idx) => {
        const w = newWraps[idx];
        if (w) {
          w.scrollLeft = pos.l;
          w.scrollTop = pos.t;
          if (w._twSync) w._twSync();
        }
      });
    }
    if (savedPageScrollY > 0) window.scrollTo(0, savedPageScrollY);
  }
}

function bindEvents() {
  const bind = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
  bind('dash-month', 'onchange', (e) => { setGlobalActiveMonth(e.target.value); });
  bind('btn-go-payroll', 'onclick', () => navigateToView('payroll'));
  bind('btn-new-month', 'onclick', () => createNewMonth());
  bind('btn-new-month-2', 'onclick', () => createNewMonth());
  bind('btn-empty-add-emp', 'onclick', () => openEmployeeDrawer(null));
  bind('btn-empty-go-company', 'onclick', () => navigateToView('company'));
  document.querySelectorAll('[data-init-ym]').forEach((btn) => {
    btn.onclick = () => createNewMonth(btn.dataset.initYm);
  });
  document.querySelectorAll('[data-jump-ym]').forEach((btn) => {
    btn.onclick = () => setGlobalActiveMonth(btn.dataset.jumpYm);
  });

  bind('pay-month', 'onchange', (e) => { setGlobalActiveMonth(e.target.value); });
  const resetPayrollFilters = () => {
    state.branchFilter = 'ALL';
    state.deptFilter = 'ALL';
    state.payrollStatusFilter = 'ALL';
    state.payrollStatFilter = 'ALL';
    state.search = '';
    state.payrollSortBy = 'name';
    state.payrollSortDir = 'asc';
    render();
  };
  bind('btn-pay-reset', 'onclick', resetPayrollFilters);
  bind('btn-pay-reset-empty', 'onclick', resetPayrollFilters);

  // v2.10 Monthly Payroll Hub: Status pills, Simple/Full density toggle & Filter drawer
  document.querySelectorAll('[data-pay-status-pill]').forEach((pill) => {
    pill.onclick = () => {
      state.payrollStatusFilter = pill.dataset.payStatusPill;
      render();
    };
  });
  document.querySelectorAll('[data-pay-density]').forEach((btn) => {
    btn.onclick = () => {
      state.payrollDensity = btn.dataset.payDensity;
      render();
    };
  });
  bind('btn-pay-toggle-filters', 'onclick', () => {
    state.payrollFiltersOpen = !state.payrollFiltersOpen;
    render();
  });
  bind('pay-branch', 'onchange', (e) => { state.branchFilter = e.target.value; render(); });
  bind('pay-dept', 'onchange', (e) => { state.deptFilter = e.target.value; render(); });
  bind('pay-status', 'onchange', (e) => { state.payrollStatusFilter = e.target.value; render(); });
  bind('pay-stat-filter', 'onchange', (e) => { state.payrollStatFilter = e.target.value; render(); });
  bind('pay-sort-by', 'onchange', (e) => { state.payrollSortBy = e.target.value; render(); });
  bind('btn-pay-sort-dir', 'onclick', () => {
    state.payrollSortDir = state.payrollSortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  document.querySelectorAll('[data-pay-sort]').forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.paySort;
      if (state.payrollSortBy === col) {
        state.payrollSortDir = state.payrollSortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.payrollSortBy = col;
        state.payrollSortDir = ['name', 'code', 'branch', 'department', 'status'].includes(col) ? 'asc' : 'desc';
      }
      render();
    };
  });
  bind('pay-search', 'oninput', (e) => {
    const pos = e.target.selectionStart;
    state.search = e.target.value;
    render();
    const s = document.getElementById('pay-search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  bind('btn-recalc-all', 'onclick', () => {
    const mobj = state.store.payroll_months[state.selectedMonth];
    if (!mobj || isMonthLocked(mobj)) {
      showToast('This payroll month is locked. Reopen it via the Payroll Wizard to recalculate.');
      return;
    }
    const emap = getEmpMap();
    mobj.records.forEach((r) => recalcRecord(r, mobj, emap.get(r.employee_id), true));
    render();
    scheduleAutosave('Recalculated month with custom rules');
  });

  // View mode toggle (Auto / Table / Cards)
  document.querySelectorAll('[data-pmode]').forEach((btn) => {
    btn.onclick = () => {
      state.payrollViewMode = btn.dataset.pmode;
      render();
    };
  });

  // Inline Payroll edits (works in BOTH Table & Card views!) + Excel-style vertical Tab navigation
  const focusPayrollCell = (empId, field) => {
    if (!empId || !field) return false;
    const table = document.querySelector('.payroll-table');
    const scope = table || document;
    const target = scope.querySelector(`[data-emp-id="${empId}"] [data-field="${field}"]:not(:disabled)`);
    if (!target) return false;
    target.focus({ preventScroll: false });
    if (typeof target.select === 'function') target.select();
    return true;
  };
  document.querySelectorAll('[data-emp-id] [data-field]').forEach((el) => {
    el.onkeydown = (ev) => {
      const isTab = ev.key === 'Tab';
      const isEnter = ev.key === 'Enter' && el.tagName === 'INPUT';
      if (!isTab && !isEnter) return;
      const table = el.closest('.payroll-table');
      if (!table) return;
      const field = el.dataset.field;
      const colCells = Array.from(table.querySelectorAll(`tbody tr[data-emp-id] [data-field="${field}"]:not(:disabled)`));
      const idx = colCells.indexOf(el);
      if (idx === -1) return;
      const step = (isTab && ev.shiftKey) ? -1 : 1;
      const nextEl = colCells[idx + step];
      if (!nextEl) return;
      ev.preventDefault();
      const targetEmpId = nextEl.closest('[data-emp-id]')?.dataset.empId || '';
      state.pendingPayrollFocus = { empId: targetEmpId, field };
      el.blur();
      if (state.pendingPayrollFocus) {
        const pending = state.pendingPayrollFocus;
        state.pendingPayrollFocus = null;
        focusPayrollCell(pending.empId, pending.field);
      }
    };
    el.onchange = (ev) => {
      const container = ev.target.closest('[data-emp-id]');
      const empId = container.dataset.empId;
      const field = ev.target.dataset.field;
      const mobj = state.store.payroll_months[state.selectedMonth];
      if (!mobj || isMonthLocked(mobj)) {
        showToast('This payroll month is locked. Reopen it via the Payroll Wizard to edit.');
        render();
        return;
      }
      const rec = mobj.records.find((r) => r.employee_id === empId);
      if (!rec) return;
      if (field === 'payment_status') {
        rec.payment_status = ev.target.value;
      } else if (field === 'extra_h') {
        rec.inc_25_26 = 0; rec.inc_26_27 = 0; rec.extra_cl = 0;
        rec.extra_h = Number(ev.target.value) || 0;
      } else {
        rec[field] = Number(ev.target.value) || 0;
      }
      const useAutoDelta = field === 'present_from_system' || field === 'cl_used';
      recalcRecord(rec, mobj, getEmpMap().get(empId), useAutoDelta);
      render();
      scheduleAutosave('Row updated & autosaved');
    };
  });
  if (state.pendingPayrollFocus) {
    const pending = state.pendingPayrollFocus;
    state.pendingPayrollFocus = null;
    focusPayrollCell(pending.empId, pending.field);
  }

  document.querySelectorAll('[data-payslip]').forEach((b) => { b.onclick = () => openPayslip(b.dataset.payslip); });
  document.querySelectorAll('[data-payslip-pdf]').forEach((b) => { b.onclick = () => downloadPayslipPDF(b.dataset.payslipPdf); });

  // Employees Directory — Advanced Filters, Search & Sort Everything
  const resetEmpFilters = () => {
    state.empFilter = {
      status: 'active', branch: 'ALL', dept: 'ALL', mode: 'ALL',
      statutory: 'ALL', bank: 'ALL', minSal: '', maxSal: '',
      search: '', sortBy: 'name', sortDir: 'asc'
    };
    render();
  };
  document.querySelectorAll('[data-emp-status]').forEach((btn) => {
    btn.onclick = () => { state.empFilter.status = btn.dataset.empStatus; render(); };
  });
  bind('emp-branch', 'onchange', (e) => { state.empFilter.branch = e.target.value; render(); });
  bind('emp-dept', 'onchange', (e) => { state.empFilter.dept = e.target.value; render(); });
  bind('emp-mode', 'onchange', (e) => { state.empFilter.mode = e.target.value; render(); });
  bind('emp-statutory', 'onchange', (e) => { state.empFilter.statutory = e.target.value; render(); });
  bind('emp-bank', 'onchange', (e) => { state.empFilter.bank = e.target.value; render(); });
  bind('emp-min-sal', 'onchange', (e) => { state.empFilter.minSal = e.target.value; render(); });
  bind('emp-max-sal', 'onchange', (e) => { state.empFilter.maxSal = e.target.value; render(); });
  bind('emp-sort-by', 'onchange', (e) => { state.empFilter.sortBy = e.target.value; render(); });
  bind('btn-emp-sort-dir', 'onclick', () => {
    state.empFilter.sortDir = state.empFilter.sortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  bind('emp-search', 'oninput', (e) => {
    const pos = e.target.selectionStart;
    state.empFilter.search = e.target.value;
    render();
    const s = document.getElementById('emp-search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  document.querySelectorAll('[data-emp-sort]').forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.empSort;
      if (state.empFilter.sortBy === col) {
        state.empFilter.sortDir = state.empFilter.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.empFilter.sortBy = col;
        state.empFilter.sortDir = (col === 'gross' || col === 'ctc' || col === 'net_pay' || col === 'balance_cl') ? 'desc' : 'asc';
      }
      render();
    };
  });
  bind('btn-emp-reset', 'onclick', resetEmpFilters);
  bind('btn-emp-reset-empty', 'onclick', resetEmpFilters);
  bind('btn-add-emp', 'onclick', () => openEmployeeDrawer(null));
  bind('btn-emp-bulk-hub', 'onclick', () => { if (window.HRMS_V2 && window.HRMS_V2.openEmployeeBulkHub) window.HRMS_V2.openEmployeeBulkHub(); });
  bind('btn-emp-bulk-edit', 'onclick', () => { if (window.HRMS_V2 && window.HRMS_V2.openEmployeeBulkEditDrawer) window.HRMS_V2.openEmployeeBulkEditDrawer(state.selectedEmpIds || []); });
  const selAll = document.getElementById('emp-select-all');
  if (selAll) {
    const boxes = Array.from(document.querySelectorAll('[data-emp-chk]'));
    selAll.checked = boxes.length > 0 && boxes.every((c) => c.checked);
    selAll.onchange = () => {
      const ids = boxes.map((c) => c.dataset.empChk);
      if (selAll.checked) {
        state.selectedEmpIds = Array.from(new Set([...(state.selectedEmpIds || []), ...ids]));
      } else {
        state.selectedEmpIds = (state.selectedEmpIds || []).filter((id) => !ids.includes(id));
      }
      render();
    };
  }
  // Employees top tab switcher (Directory vs Master Editor)
  document.querySelectorAll('[data-emp-tab]').forEach((btn) => {
    btn.onclick = () => {
      const nextTab = btn.dataset.empTab;
      state.empTab = nextTab;
      if (nextTab === 'master' && !Array.isArray(state.empMaster.draftOrder)) {
        initEmpMasterDraft();
      }
      render();
    };
  });

  // Employees Master Editor handlers (active ONLY when Master Edit Mode is enabled)
  bind('btn-master-toggle', 'onclick', () => {
    state.empMaster.enabled = !state.empMaster.enabled;
    if (state.empMaster.enabled) {
      initEmpMasterDraft();
      showToast('Master Edit Mode enabled — drag rows, auto-serial codes, toggle PF/ESI/P.Tax, or edit CTC.');
    } else {
      initEmpMasterDraft();
      showToast('Master Edit Mode disabled (read-only).');
    }
    render();
  });
  bind('master-status-filter', 'onchange', (e) => { state.empMaster.status = e.target.value; render(); });
  bind('master-branch-filter', 'onchange', (e) => { state.empMaster.branch = e.target.value; render(); });
  bind('master-dept-filter', 'onchange', (e) => { state.empMaster.dept = e.target.value; render(); });
  document.querySelectorAll('[data-master-sort]').forEach((th) => {
    th.onclick = () => {
      applyEmpMasterSort(th.dataset.masterSort);
      render();
    };
  });
  bind('master-search', 'oninput', (e) => {
    const pos = e.target.selectionStart;
    state.empMaster.search = e.target.value;
    render();
    const s = document.getElementById('master-search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  bind('master-serial-mode', 'onchange', (e) => { if (!state.empMaster.enabled) return; state.empMaster.serialMode = e.target.value; render(); });
  bind('master-custom-prefix', 'oninput', (e) => { if (!state.empMaster.enabled) return; state.empMaster.customPrefix = e.target.value; });
  bind('master-start-num', 'onchange', (e) => { if (!state.empMaster.enabled) return; state.empMaster.startNum = Math.max(1, Number(e.target.value) || 1); });
  bind('master-pad-len', 'onchange', (e) => { if (!state.empMaster.enabled) return; state.empMaster.padLen = Math.min(6, Math.max(1, Number(e.target.value) || 3)); });
  bind('master-auto-renumber', 'onchange', (e) => { if (!state.empMaster.enabled) return; state.empMaster.autoRenumberOnDrop = Boolean(e.target.checked); });
  bind('btn-master-run-serial', 'onclick', () => {
    if (!state.empMaster.enabled) return;
    const n = runEmpMasterAutoSerial();
    render();
    showToast(n > 0 ? `Auto-serialized ${n} Emp Code(s) — click Save All Master Changes to apply.` : 'All visible Emp Codes are already in serial order.');
  });
  document.querySelectorAll('[data-master-bulk-stat]').forEach((btn) => {
    btn.onclick = () => {
      if (!state.empMaster.enabled) return;
      const [field, valStr] = btn.dataset.masterBulkStat.split(':');
      const val = valStr === '1';
      getEmpMasterVisibleList().forEach((raw) => setEmpMasterField(raw.id, field, val));
      render();
    };
  });
  document.querySelectorAll('[data-master-code]').forEach((inp) => {
    inp.onchange = (ev) => {
      if (!state.empMaster.enabled) return;
      setEmpMasterField(inp.dataset.masterCode, 'code', ev.target.value.trim());
      render();
    };
  });
  document.querySelectorAll('[data-master-stat]').forEach((chk) => {
    chk.onchange = (ev) => {
      if (!state.empMaster.enabled) return;
      const [field, empId] = chk.dataset.masterStat.split(':');
      setEmpMasterField(empId, field, Boolean(ev.target.checked));
      render();
    };
  });
  document.querySelectorAll('[data-master-ctc]').forEach((inp) => {
    inp.onchange = (ev) => {
      if (!state.empMaster.enabled) return;
      setEmpMasterField(inp.dataset.masterCtc, 'base_gross', Math.max(0, Number(ev.target.value) || 0));
      render();
    };
  });
  if (state.empMaster.lastMovedId) {
    state.empMaster.lastMovedId = null;
  }
  const reorderMasterRows = (fromId, toId, position = 'before') => {
    if (!state.empMaster.enabled || !fromId || !toId || fromId === toId) return;
    const order = getEmpMasterOrderedAll().map((e) => e.id);
    const fromIdx = order.indexOf(fromId);
    if (fromIdx === -1 || order.indexOf(toId) === -1) return;
    const [moved] = order.splice(fromIdx, 1);
    const targetIdx = order.indexOf(toId);
    if (targetIdx === -1) return;
    const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
    order.splice(insertIdx, 0, moved);
    state.empMaster.draftOrder = order;
    state.empMaster.sortBy = 'manual';
    state.empMaster.lastMovedId = fromId;
    if (state.empMaster.autoRenumberOnDrop) runEmpMasterAutoSerial();
    render();
  };
  document.querySelectorAll('[data-master-move]').forEach((btn) => {
    btn.onclick = () => {
      if (!state.empMaster.enabled) return;
      const [dir, empId] = btn.dataset.masterMove.split(':');
      const visIds = getEmpMasterVisibleList().map((e) => e.id);
      const pos = visIds.indexOf(empId);
      if (dir === 'up' && pos > 0) reorderMasterRows(empId, visIds[pos - 1], 'before');
      if (dir === 'down' && pos >= 0 && pos < visIds.length - 1) reorderMasterRows(empId, visIds[pos + 1], 'after');
    };
  });
  if (state.empTab === 'master' && state.empMaster.enabled) {
    let dragEmpId = null;
    let dragDropPos = 'before';
    const masterTable = document.querySelector('.master-editor-table');
    const clearDropIndicators = () => {
      document.querySelectorAll('.master-drop-before, .master-drop-after').forEach((r) => {
        r.classList.remove('master-drop-before', 'master-drop-after');
      });
    };
    document.querySelectorAll('[data-master-row]').forEach((row) => {
      const handle = row.querySelector('[data-master-handle]');
      if (handle) {
        handle.onmousedown = () => { row.draggable = true; };
        handle.onmouseup = () => { if (!dragEmpId) row.draggable = false; };
      }
      row.ondragstart = (ev) => {
        if (!row.draggable) {
          ev.preventDefault();
          return;
        }
        dragEmpId = row.dataset.masterRow;
        row.classList.add('master-dragging');
        if (masterTable) masterTable.classList.add('master-is-dragging');
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', dragEmpId);
          const label = row.dataset.masterLabel || dragEmpId;
          const ghost = document.createElement('div');
          ghost.className = 'master-drag-ghost';
          ghost.textContent = `⋮⋮  ${label}`;
          document.body.appendChild(ghost);
          ev.dataTransfer.setDragImage(ghost, 22, 18);
          requestAnimationFrame(() => ghost.remove());
        }
      };
      row.ondragover = (ev) => {
        if (!dragEmpId) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        if (row.dataset.masterRow === dragEmpId) {
          clearDropIndicators();
          return;
        }
        const rect = row.getBoundingClientRect();
        const placeAfter = (ev.clientY - rect.top) > (rect.height / 2);
        dragDropPos = placeAfter ? 'after' : 'before';
        clearDropIndicators();
        row.classList.add(placeAfter ? 'master-drop-after' : 'master-drop-before');
      };
      row.ondragleave = (ev) => {
        if (!row.contains(ev.relatedTarget)) {
          row.classList.remove('master-drop-before', 'master-drop-after');
        }
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const pos = row.classList.contains('master-drop-after') ? 'after' : dragDropPos;
        clearDropIndicators();
        const srcId = dragEmpId || (ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '');
        row.draggable = false;
        if (masterTable) masterTable.classList.remove('master-is-dragging');
        dragEmpId = null;
        reorderMasterRows(srcId, row.dataset.masterRow, pos);
      };
      row.ondragend = () => {
        row.draggable = false;
        row.classList.remove('master-dragging');
        if (masterTable) masterTable.classList.remove('master-is-dragging');
        clearDropIndicators();
        dragEmpId = null;
      };
    });
  }
  bind('btn-master-save', 'onclick', saveEmpMasterChanges);
  bind('btn-master-discard', 'onclick', () => {
    initEmpMasterDraft();
    render();
    showToast('Master edits discarded.');
  });

  document.querySelectorAll('[data-emp-chk]').forEach((chk) => {
    chk.onchange = () => {
      const id = chk.dataset.empChk;
      const set = new Set(state.selectedEmpIds || []);
      if (chk.checked) set.add(id); else set.delete(id);
      state.selectedEmpIds = Array.from(set);
      render();
    };
  });
  document.querySelectorAll('[data-edit-emp]').forEach((b) => { b.onclick = () => openEmployeeDrawer(b.dataset.editEmp); });

  // FY Increments & Year-on-Year (YoY)
  document.querySelectorAll('[data-inc-fy]').forEach((btn) => {
    btn.onclick = () => { state.incState.fy = btn.dataset.incFy; render(); };
  });
  document.querySelectorAll('[data-inc-tab]').forEach((btn) => {
    btn.onclick = () => { state.incState.tab = btn.dataset.incTab; render(); };
  });
  bind('btn-add-next-fy', 'onclick', () => {
    ensureIncrementsStore();
    const fys = getAllFiscalYears();
    const nextFy = formatFy(parseFyStartYear(fys[fys.length - 1]) + 1);
    if (!state.store.policies.fiscal_years.includes(nextFy)) {
      state.store.policies.fiscal_years.push(nextFy);
    }
    state.incState.fy = nextFy;
    render();
    scheduleAutosave(`Added ${nextFy} (Apr–Mar)`);
  });
  bind('inc-branch', 'onchange', (e) => { state.incState.branch = e.target.value; render(); });
  bind('inc-dept', 'onchange', (e) => { state.incState.dept = e.target.value; render(); });
  bind('inc-status', 'onchange', (e) => { state.incState.status = e.target.value; render(); });
  bind('inc-sort', 'onchange', (e) => { state.incState.sortBy = e.target.value; render(); });
  bind('btn-inc-sort-dir', 'onclick', () => {
    state.incState.sortDir = state.incState.sortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  document.querySelectorAll('[data-inc-sort]').forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.incSort;
      if (state.incState.sortBy === col) {
        state.incState.sortDir = state.incState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.incState.sortBy = col;
        state.incState.sortDir = ['name', 'branch'].includes(col) ? 'asc' : 'desc';
      }
      render();
    };
  });
  bind('yoy-only-inc', 'onchange', (e) => { state.incState.yoyOnlyInc = e.target.value === 'only'; render(); });
  bind('yoy-sort', 'onchange', (e) => { state.incState.yoySortBy = e.target.value; render(); });
  bind('btn-yoy-sort-dir', 'onclick', () => {
    state.incState.yoySortDir = state.incState.yoySortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  bind('btn-inc-reset', 'onclick', () => {
    state.incState.branch = 'ALL';
    state.incState.dept = 'ALL';
    state.incState.status = 'ALL';
    state.incState.search = '';
    state.incState.sortBy = 'name';
    state.incState.sortDir = 'asc';
    state.incState.yoyOnlyInc = false;
    state.incState.yoySortBy = 'total_inc';
    state.incState.yoySortDir = 'desc';
    render();
  });
  bind('inc-search', 'oninput', (e) => {
    const pos = e.target.selectionStart;
    state.incState.search = e.target.value;
    render();
    const s = document.getElementById('inc-search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  bind('btn-new-inc', 'onclick', () => openIncrementDrawer(null, state.incState.fy));
  bind('btn-bulk-inc', 'onclick', () => openBulkIncrementDrawer(state.incState.fy));
  bind('btn-export-inc', 'onclick', () => exportIncrementsCSV(state.incState.tab === 'yoy' ? 'yoy' : 'register'));
  document.querySelectorAll('[data-open-inc]').forEach((el) => {
    el.onclick = () => openIncrementDrawer(el.dataset.openInc, el.dataset.openFy || state.incState.fy);
  });

  // Attendance & Leaves Command Center
  document.querySelectorAll('[data-att-tab]').forEach((btn) => {
    btn.onclick = () => { state.attState.tab = btn.dataset.attTab; render(); };
  });
  bind('att-month', 'onchange', (e) => { setGlobalActiveMonth(e.target.value); });
  bind('att-branch', 'onchange', (e) => { state.attState.branch = e.target.value; render(); });
  bind('att-dept', 'onchange', (e) => { state.attState.dept = e.target.value; render(); });
  bind('att-flag', 'onchange', (e) => { state.attState.attFlag = e.target.value; render(); });
  bind('att-sort', 'onchange', (e) => { state.attState.sortBy = e.target.value; render(); });
  bind('btn-att-sort-dir', 'onclick', () => {
    state.attState.sortDir = state.attState.sortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  document.querySelectorAll('[data-att-sort]').forEach((th) => {
    th.onclick = () => {
      const col = th.dataset.attSort;
      if (state.attState.sortBy === col) {
        state.attState.sortDir = state.attState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.attState.sortBy = col;
        state.attState.sortDir = ['name', 'branch'].includes(col) ? 'asc' : 'desc';
      }
      render();
    };
  });
  bind('leave-sort', 'onchange', (e) => { state.attState.leaveSortBy = e.target.value; render(); });
  bind('btn-leave-sort-dir', 'onclick', () => {
    state.attState.leaveSortDir = state.attState.leaveSortDir === 'asc' ? 'desc' : 'asc';
    render();
  });
  const resetAttendanceFilters = () => {
    state.attState.branch = 'ALL';
    state.attState.dept = 'ALL';
    state.attState.search = '';
    state.attState.attFlag = 'ALL';
    state.attState.sortBy = 'name';
    state.attState.sortDir = 'asc';
    state.attState.leaveStatus = 'ALL';
    state.attState.leaveType = 'ALL';
    state.attState.leaveSortBy = 'date';
    state.attState.leaveSortDir = 'desc';
    render();
  };
  bind('btn-att-reset', 'onclick', resetAttendanceFilters);
  bind('btn-att-reset-empty', 'onclick', resetAttendanceFilters);

  // v2.11 Attendance & Leave Hub: Quick Flag Pills, Leave Status Pills & Filter Drawer
  document.querySelectorAll('[data-att-flag-pill]').forEach((pill) => {
    pill.onclick = () => {
      state.attState.attFlag = pill.dataset.attFlagPill;
      render();
    };
  });
  document.querySelectorAll('[data-leave-status-pill]').forEach((pill) => {
    pill.onclick = () => {
      state.attState.leaveStatus = pill.dataset.leaveStatusPill;
      render();
    };
  });
  bind('btn-att-toggle-filters', 'onclick', () => {
    state.attState.filtersOpen = !state.attState.filtersOpen;
    render();
  });
  bind('att-search', 'oninput', (e) => {
    const pos = e.target.selectionStart;
    state.attState.search = e.target.value;
    render();
    const s = document.getElementById('att-search');
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  });
  bind('btn-att-export', 'onclick', () => exportAttendanceCSV(state.selectedMonth));
  bind('btn-att-mark-all', 'onclick', () => {
    const ym = state.selectedMonth;
    const mobj = state.store.payroll_months[ym];
    if (!mobj) return;
    if (isMonthLocked(mobj)) {
      showToast('This month is locked. Reopen it via the Payroll Wizard to edit attendance.');
      return;
    }
    const emap = getEmpMap();
    const br = state.attState.branch;
    const dp = state.attState.dept;
    let cnt = 0;
    mobj.records.forEach((r) => {
      if (br !== 'ALL' && r.branch !== br) return;
      if (dp !== 'ALL' && r.department !== dp) return;
      r.present_from_system = mobj.target_days;
      r.cl_used = 0;
      r.late_count = 0;
      r.late_deduction_days = 0;
      recalcRecord(r, mobj, emap.get(r.employee_id), true);
      cnt += 1;
    });
    render();
    scheduleAutosave(`Marked full attendance (${mobj.target_days}d) for ${cnt} staff & synced payroll`);
  });
  bind('btn-att-sync-payroll', 'onclick', () => {
    const ym = state.selectedMonth;
    const mobj = state.store.payroll_months[ym];
    if (!mobj) return;
    if (isMonthLocked(mobj)) {
      showToast('This month is locked. Reopen it via the Payroll Wizard to sync attendance.');
      return;
    }
    const emap = getEmpMap();
    mobj.records.forEach((r) => recalcRecord(r, mobj, emap.get(r.employee_id), true));
    render();
    scheduleAutosave(`Synced ${monthLabel(ym)} attendance to Monthly Payroll`);
  });
  document.querySelectorAll('[data-att-row] [data-att-field]').forEach((el) => {
    el.onchange = (ev) => {
      const empId = ev.target.closest('[data-att-row]').dataset.attRow;
      const field = ev.target.dataset.attField;
      const mobj = state.store.payroll_months[state.selectedMonth];
      if (!mobj || isMonthLocked(mobj)) {
        showToast('This month is locked. Reopen it via the Payroll Wizard to edit attendance.');
        render();
        return;
      }
      const rec = mobj.records.find((r) => r.employee_id === empId);
      const emp = getEmpMap().get(empId);
      if (!rec) return;
      if (field === 'notes') {
        rec.notes = ev.target.value;
      } else if (field === 'cl_used') {
        const oldCl = Number(rec.cl_used || 0);
        const newCl = Math.max(0, Number(ev.target.value) || 0);
        rec.cl_used = newCl;
        if (emp) emp.balance_cl = Math.max(0, Math.round(((Number(emp.balance_cl ?? 12) - (newCl - oldCl)) * 100)) / 100);
        recalcRecord(rec, mobj, emp, true);
      } else if (field === 'late_count') {
        const lates = Math.max(0, Math.round(Number(ev.target.value) || 0));
        rec.late_count = lates;
        const perHalf = Math.max(1, Number(state.store.policies.lates_per_half_day) || 3);
        rec.late_deduction_days = Math.floor(lates / perHalf) * 0.5;
        recalcRecord(rec, mobj, emp, true);
      } else if (field === 'late_deduction_days') {
        rec.late_deduction_days = Math.max(0, Number(ev.target.value) || 0);
        recalcRecord(rec, mobj, emp, false);
      } else if (field === 'present_from_system') {
        rec.present_from_system = Math.max(0, Number(ev.target.value) || 0);
        recalcRecord(rec, mobj, emp, true);
      }
      render();
      scheduleAutosave('Attendance updated & synced to Monthly Payroll');
    };
  });

  // Leave Register & CL Balances
  bind('btn-new-leave', 'onclick', () => openLeaveDrawer());
  bind('leave-filter-status', 'onchange', (e) => { state.attState.leaveStatus = e.target.value; render(); });
  bind('leave-filter-type', 'onchange', (e) => { state.attState.leaveType = e.target.value; render(); });
  document.querySelectorAll('[data-leave-status]').forEach((sel) => {
    sel.onchange = (ev) => {
      setLeaveStatus(ev.target.dataset.leaveStatus, ev.target.value);
      render();
      scheduleAutosave('Leave status updated & CL synced');
    };
  });
  document.querySelectorAll('[data-leave-del]').forEach((btn) => {
    btn.onclick = () => {
      deleteLeaveRecord(btn.dataset.leaveDel);
      render();
      scheduleAutosave('Leave record removed & CL restored');
    };
  });
  bind('btn-reset-cl-all', 'onclick', () => {
    const quota = Number(state.store.policies.default_annual_cl) || 12;
    state.store.employees.forEach((e) => { if (e.status === 'active') e.balance_cl = quota; });
    render();
    scheduleAutosave(`Reset CL balance to ${quota} days for all active staff`);
  });

  // Editable Attendance Status Codes
  document.querySelectorAll('[data-dc-idx]').forEach((el) => {
    el.onchange = (ev) => {
      const i = Number(ev.target.dataset.dcIdx);
      const k = ev.target.dataset.dcKey;
      const dc = state.store.policies.duty_codes[i];
      if (!dc) return;
      dc[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value.trim();
      scheduleAutosave('Duty code updated');
    };
  });
  document.querySelectorAll('[data-dc-del]').forEach((btn) => {
    btn.onclick = () => {
      const i = Number(btn.dataset.dcDel);
      state.store.policies.duty_codes.splice(i, 1);
      render();
      scheduleAutosave('Duty code removed');
    };
  });
  bind('btn-add-duty-code', 'onclick', () => {
    const code = String(document.getElementById('new-dc-code')?.value || '').trim().toUpperCase();
    const label = String(document.getElementById('new-dc-label')?.value || '').trim();
    const present = Boolean(document.getElementById('new-dc-present')?.checked);
    if (!code || !label) { showToast('Enter both code and meaning'); return; }
    state.store.policies.duty_codes.push({ code, label, counts_as_present: present });
    render();
    scheduleAutosave(`Added duty code ${code}`);
  });

  // CL balances
  document.querySelectorAll('[data-cl-emp]').forEach((el) => {
    el.onchange = (ev) => {
      const emp = getEmpMap().get(ev.target.dataset.clEmp);
      if (emp) { emp.balance_cl = Number(ev.target.value) || 0; scheduleAutosave('CL balance autosaved'); }
    };
  });

  // Bulk Reverse CTC / Gross switches
  bind('btn-all-ctc', 'onclick', () => {
    state.store.policies.default_salary_mode = 'ctc_reverse';
    state.store.employees.forEach((e) => { if (e.status === 'active') e.salary_mode = 'ctc_reverse'; });
    const mobj = state.store.payroll_months[state.selectedMonth];
    const emap = getEmpMap();
    if (mobj && !isMonthLocked(mobj)) {
      mobj.records.forEach((r) => {
        const e = emap.get(r.employee_id);
        if (e?.status === 'active') {
          r.salary_mode = 'ctc_reverse';
          recalcRecord(r, mobj, e, false);
        }
      });
    }
    render();
    scheduleAutosave('Enabled Reverse CTC Band for all active staff');
  });

  bind('btn-all-gross', 'onclick', () => {
    state.store.policies.default_salary_mode = 'gross';
    state.store.employees.forEach((e) => { e.salary_mode = 'gross'; });
    const mobj = state.store.payroll_months[state.selectedMonth];
    const emap = getEmpMap();
    if (mobj && !isMonthLocked(mobj)) {
      mobj.records.forEach((r) => {
        r.salary_mode = 'gross';
        recalcRecord(r, mobj, emap.get(r.employee_id), false);
      });
    }
    render();
    scheduleAutosave('Switched all staff to Standard Gross mode');
  });

  // PF Basic % helper
  bind('pol-pf-basic', 'onchange', (e) => {
    const pct = Math.min(100, Math.max(10, Number(e.target.value) || 50));
    state.store.policies.pf_basic_ratio = pct / 100;
    render();
    scheduleAutosave('PF Basic % saved');
  });

  // Live Reverse CTC Simulator inputs
  const updateSim = () => {
    state.sim.fixed_ctc = Number(document.getElementById('sim-ctc')?.value) || 0;
    state.sim.cal_days = Number(document.getElementById('sim-cal')?.value) || 30;
    state.sim.target_days = Number(document.getElementById('sim-target')?.value) || 26;
    state.sim.worked_days = Number(document.getElementById('sim-worked')?.value) || 0;
    state.sim.pf_enabled = !!document.getElementById('sim-pf')?.checked;
    state.sim.esi_enabled = !!document.getElementById('sim-esi')?.checked;
    state.sim.ptax_enabled = !!document.getElementById('sim-ptax')?.checked;
    render();
  };
  ['sim-ctc', 'sim-cal', 'sim-target', 'sim-worked', 'sim-pf', 'sim-esi', 'sim-ptax'].forEach((id) => {
    bind(id, 'onchange', updateSim);
  });

  // Settings policies
  document.querySelectorAll('[data-pol]').forEach((el) => {
    el.onchange = (ev) => {
      const k = ev.target.dataset.pol;
      state.store.policies[k] = ev.target.type === 'number' ? Number(ev.target.value) : ev.target.value;
      render();
      scheduleAutosave('Policy saved');
    };
  });
  document.querySelectorAll('[data-br-idx]').forEach((el) => {
    el.onchange = (ev) => {
      const i = Number(ev.target.dataset.brIdx);
      const k = ev.target.dataset.brKey;
      state.store.policies.branches[i][k] = ev.target.type === 'checkbox' ? ev.target.checked : (ev.target.type === 'number' ? Number(ev.target.value) : ev.target.value);
      if (ev.target.type === 'checkbox') render();
      scheduleAutosave('Branch rule saved');
    };
  });
  document.querySelectorAll('[data-pt-idx]').forEach((el) => {
    el.onchange = (ev) => {
      const i = Number(ev.target.dataset.ptIdx);
      const k = ev.target.dataset.ptKey;
      state.store.policies.ptax_slabs[i][k] = Number(ev.target.value) || 0;
      render();
      scheduleAutosave('P.Tax slab saved');
    };
  });

  // v2.9 Rules Hub: 4-Tab switcher, Mode Cards, % Inputs, Presets, Statutory & P.Tax helpers
  document.querySelectorAll('[data-settings-tab]').forEach((btn) => {
    btn.onclick = () => {
      state.settingsTab = btn.dataset.settingsTab;
      render();
    };
  });
  document.querySelectorAll('[data-mode-pick]').forEach((card) => {
    card.onclick = () => {
      state.store.policies.default_salary_mode = card.dataset.modePick;
      render();
      scheduleAutosave(card.dataset.modePick === 'ctc_reverse' ? 'Default set to Fixed CTC Band' : 'Default set to Standard Gross');
    };
  });
  document.querySelectorAll('[data-pol-pct]').forEach((el) => {
    el.onchange = (ev) => {
      const k = ev.target.dataset.polPct;
      const pct = Math.max(0, Math.min(100, Number(ev.target.value) || 0));
      state.store.policies[k] = Number((pct / 100).toFixed(6));
      render();
      scheduleAutosave('Statutory rate saved');
    };
  });
  bind('btn-reset-statutory', 'onclick', () => {
    state.store.policies.pf_basic_ratio = 0.5;
    state.store.policies.pf_employee_rate = 0.12;
    state.store.policies.pf_employer_rate = 0.12;
    state.store.policies.esi_employee_rate = 0.0075;
    state.store.policies.esi_employer_rate = 0.0325;
    render();
    scheduleAutosave('Restored India 2026 PF & ESI defaults');
    showToast('Restored India 2026 PF & ESI defaults');
  });
  bind('btn-add-ptax-slab', 'onclick', () => {
    const slabs = state.store.policies.ptax_slabs || (state.store.policies.ptax_slabs = []);
    const lastMax = slabs.length ? Number(slabs[slabs.length - 1].max) || 0 : 0;
    const nextMin = lastMax >= 999999 ? 50001 : lastMax + 1;
    slabs.push({ min: nextMin, max: 9999999, amount: 200 });
    render();
    scheduleAutosave('Added P.Tax slab');
  });
  document.querySelectorAll('[data-pt-del]').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.ptDel);
      if (state.store.policies.ptax_slabs.length > 1) {
        state.store.policies.ptax_slabs.splice(idx, 1);
        render();
        scheduleAutosave('Removed P.Tax slab');
      }
    };
  });
  bind('btn-reset-ptax', 'onclick', () => {
    state.store.policies.ptax_slabs = [
      { min: 0, max: 10000, amount: 0 },
      { min: 10001, max: 15000, amount: 110 },
      { min: 15001, max: 25000, amount: 130 },
      { min: 25001, max: 40000, amount: 150 },
      { min: 40001, max: 9999999, amount: 200 }
    ];
    render();
    scheduleAutosave('Restored WB 2026 P.Tax slabs');
    showToast('Restored West Bengal 2026 P.Tax slabs');
  });
  bind('ptax-quick-gross', 'onchange', (ev) => {
    state.ptaxTestGross = Math.max(0, Number(ev.target.value) || 0);
    render();
  });
  document.querySelectorAll('[data-sim-preset]').forEach((chip) => {
    chip.onclick = () => {
      state.sim.fixed_ctc = Number(chip.dataset.simPreset) || 20000;
      render();
    };
  });
  bind('btn-rules-go-branches', 'onclick', () => {
    state.view = 'company';
    if (window.HRMS_V2 && typeof window.HRMS_V2.setCompanyTab === 'function') {
      window.HRMS_V2.setCompanyTab('branches');
    }
    render();
  });

  // v2.0 Hooks: 4-Step Wizard, Employee 360°, Saved Views & Extra Modules
  bind('btn-open-wizard', 'onclick', () => window.HRMS_V2?.openPayrollWizard());
  document.querySelectorAll('[data-emp-360]').forEach((b) => {
    b.onclick = () => window.HRMS_V2?.openEmployee360(b.getAttribute('data-emp-360'));
  });
  document.querySelectorAll('[data-saved-view]').forEach((b) => {
    b.onclick = () => {
      const preset = b.dataset.savedView;
      state.empFilter = {
        status: 'active', branch: 'ALL', dept: 'ALL', mode: 'ALL',
        statutory: 'ALL', bank: 'ALL', minSal: '', maxSal: '',
        search: '', sortBy: 'name', sortDir: 'asc'
      };
      if (preset === 'missing_bank') state.empFilter.bank = 'missing';
      else if (preset === 'reverse_ctc') state.empFilter.mode = 'ctc_reverse';
      else if (preset === 'pf_covered') state.empFilter.statutory = 'pf';
      else if (preset === 'esi_covered') state.empFilter.statutory = 'esi';
      else if (preset === 'high_ctc') { state.empFilter.minSal = '25000'; state.empFilter.sortBy = 'ctc'; state.empFilter.sortDir = 'desc'; }
      render();
    };
  });
  const mobResetEmpty = document.getElementById('btn-emp-reset-empty-mob');
  if (mobResetEmpty) {
    mobResetEmpty.onclick = () => {
      state.empFilter = { status: 'active', branch: 'ALL', dept: 'ALL', mode: 'ALL', statutory: 'ALL', bank: 'ALL', minSal: '', maxSal: '', search: '', sortBy: 'name', sortDir: 'asc' };
      render();
    };
  }
  document.querySelectorAll('.emp-mcard[data-mcard-360]').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('button, input, label, a, select')) return;
      const id = card.getAttribute('data-mcard-360');
      if (id && window.HRMS_V2?.openEmployee360) window.HRMS_V2.openEmployee360(id);
    });
  });
  window.HRMS_V2?.bindExtraEvents();
}

// Expose shared bridge for modules_extra.js (HRMS_V2)
window.state = state;
window.render = render;
window.getActiveBranches = getActiveBranches;
window.getActiveDepartments = getActiveDepartments;
window.getEmpMap = getEmpMap;
window.getEmployeeComp = getEmployeeComp;
window.openDrawer = openDrawer;
window.closeDrawer = closeDrawer;
window.openEmployeeDrawer = openEmployeeDrawer;
window.openPayslip = openPayslip;
window.downloadPayslipPDF = downloadPayslipPDF;
window.scheduleAutosave = scheduleAutosave;
window.isMonthLocked = isMonthLocked;
window.captureLockedMonthSnapshots = captureLockedMonthSnapshots;
window.resetCompanyTransientState = () => {
  state.selectedMonth = '';
  state.branchFilter = 'ALL';
  state.deptFilter = 'ALL';
  state.search = '';
  state.selectedEmpIds = [];
  if (state.empFilter) { state.empFilter.status = 'active'; state.empFilter.branch = 'ALL'; state.empFilter.dept = 'ALL'; state.empFilter.search = ''; }
  state.empTab = 'directory';
  if (state.empMaster) { state.empMaster.enabled = false; state.empMaster.branch = 'ALL'; state.empMaster.search = ''; state.empMaster.draftOrder = null; state.empMaster.draftEdits = {}; }
  if (state.incState) { state.incState.branch = 'ALL'; state.incState.dept = 'ALL'; state.incState.search = ''; }
  if (state.attState) { state.attState.branch = 'ALL'; state.attState.dept = 'ALL'; state.attState.search = ''; }
};

document.querySelectorAll('.nav-btn').forEach((b) => {
  b.addEventListener('click', () => navigateToView(b.dataset.view));
});
document.querySelectorAll('#mobile-bottom-dock [data-dock-view]').forEach((b) => {
  b.addEventListener('click', () => navigateToView(b.dataset.dockView));
});
document.getElementById('btn-dock-more')?.addEventListener('click', () => {
  const rail = document.getElementById('app-rail');
  const bd = document.getElementById('rail-backdrop');
  if (rail?.classList.contains('open')) {
    closeMobileRail();
  } else {
    rail?.classList.add('open');
    bd?.classList.add('open');
  }
});
document.getElementById('btn-nav-back')?.addEventListener('click', () => goBackView());
document.getElementById('crumb-home')?.addEventListener('click', () => navigateToView('dashboard'));
document.getElementById('btn-mobile-menu')?.addEventListener('click', () => {
  document.getElementById('app-rail')?.classList.add('open');
  document.getElementById('rail-backdrop')?.classList.add('open');
});
document.getElementById('btn-close-mobile-menu')?.addEventListener('click', closeMobileRail);
document.getElementById('rail-backdrop')?.addEventListener('click', closeMobileRail);

window.addEventListener('popstate', (ev) => {
  const hashView = (window.location.hash || '').replace(/^#/, '');
  const target = (ev.state && ev.state.view) || hashView || 'dashboard';
  if (VALID_VIEWS.has(target) && target !== state.view) {
    navigateToView(target, { push: false });
  }
});

document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  const rail = document.getElementById('app-rail');
  if (rail && rail.classList.contains('open')) { closeMobileRail(); return; }
  const aiPanel = document.getElementById('ai-sentinel-panel');
  if (aiPanel && aiPanel.classList.contains('open')) { aiPanel.classList.remove('open'); return; }
  const drawer = document.getElementById('drawer-backdrop');
  if (drawer && drawer.classList.contains('open') && typeof closeDrawer === 'function') { closeDrawer(); }
});

async function loadAuthenticatedStore() {
  window.UI_LOADER?.start();
  try {
  const [hRes, sRes, aRes] = await Promise.all([
    fetch('/api/health'),
    fetch('/api/store'),
    fetch('/api/alerts')
  ]);
  if (sRes.status === 401) {
    window.HRMS_V2?.showAuthGate();
    return;
  }
  state.health = await hRes.json();
  const sJson = await sRes.json();
  state.store = sJson.store;
  ensureIncrementsStore();
  captureLockedMonthSnapshots(state.store);
  const aJson = await aRes.json().catch(() => ({ ok: false, alerts: [] }));
  if (window.HRMS_V2 && aJson.ok) window.HRMS_V2.state.alerts = aJson.alerts || [];

  const iso = document.getElementById('isolation-pill');
  if (iso) {
    iso.className = state.health.external_only ? 'badge badge-pass' : 'badge badge-risk';
    iso.textContent = state.health.external_only ? 'Portable Folder' : 'Check Storage';
  }
  const initialHash = (window.location.hash || '').replace(/^#/, '');
  if (VALID_VIEWS.has(initialHash) && initialHash !== state.view) {
    state.view = initialHash;
  }

  const g = state.health.latest_gate;
  if (g) {
    const qp = document.getElementById('qa-pill');
    qp.className = g.status === 'PASS' ? 'badge badge-pass' : 'badge badge-risk';
    qp.textContent = `QA/QC ${g.score_total}/100 (${g.status})`;
  }
  state.selectedMonth = resolveStartupActiveMonth(state.store);
  if (window.HRMS_V2) {
    window.HRMS_V2.applyCompanyBranding?.(state.store);
    window.HRMS_V2.syncGlobalPeriodSwitcher?.(state.store);
    window.HRMS_V2.checkFirstTimeCompanySetup?.(state.store);
  }
  if (window.HRMS_V2 && (state.view === 'compliance' || state.view === 'qa' || state.view === 'operations' || state.view === 'reports')) {
    await window.HRMS_V2.loadViewData(state.view);
  }
  render();
  window.AI_SENTINEL?.start?.();
  } finally {
    window.UI_LOADER?.done();
  }
}
window.HRMS_LOAD_STORE = loadAuthenticatedStore;
window.HRMS_ACTIVE_MONTH = () => state.selectedMonth;

// ---------- Accessible In-App Dialogs (replaces native confirm/prompt) & Delegated Drawer Close ----------
(function installUiDialogsAndDelegation() {
  document.addEventListener('click', (e) => {
    const closeBtn = e.target && e.target.closest ? e.target.closest('[data-close-drawer]') : null;
    if (closeBtn && typeof window.closeDrawer === 'function') {
      e.preventDefault();
      window.closeDrawer();
    }
  });

  function openUiModal({ title, message, mode = 'confirm', defaultValue = '', placeholder = '', inputType = 'text', confirmText = 'Confirm', cancelText = 'Cancel', danger = false, minLength = 0 }) {
    return new Promise((resolve) => {
      const prevFocus = document.activeElement;
      const backdrop = document.createElement('div');
      backdrop.className = 'ui-modal-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.setAttribute('aria-label', title || 'Confirmation');

      const card = document.createElement('div');
      card.className = 'ui-modal-card';

      const h = document.createElement('h3');
      h.className = 'ui-modal-title';
      h.textContent = title || (mode === 'prompt' ? 'Input Required' : 'Please Confirm');
      card.appendChild(h);

      const p = document.createElement('p');
      p.className = 'ui-modal-msg';
      p.textContent = String(message || '');
      card.appendChild(p);

      let input = null;
      let errEl = null;
      if (mode === 'prompt') {
        input = document.createElement('input');
        input.className = 'ui-modal-input';
        input.type = inputType || 'text';
        input.value = defaultValue || '';
        input.placeholder = placeholder || '';
        input.autocomplete = inputType === 'password' ? 'new-password' : 'off';
        card.appendChild(input);

        errEl = document.createElement('div');
        errEl.className = 'ui-modal-err';
        errEl.setAttribute('role', 'alert');
        card.appendChild(errEl);
      }

      const actions = document.createElement('div');
      actions.className = 'ui-modal-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm';
      cancelBtn.textContent = cancelText;

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = danger ? 'btn btn-sm btn-danger' : 'btn btn-primary btn-sm';
      okBtn.textContent = confirmText;

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      card.appendChild(actions);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);

      function cleanup(val) {
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
        resolve(val);
      }

      function submit() {
        if (mode === 'prompt') {
          const val = input.value.trim();
          if (minLength > 0 && val.length < minLength) {
            errEl.textContent = `Please enter at least ${minLength} characters.`;
            input.focus();
            return;
          }
          cleanup(val);
        } else {
          cleanup(true);
        }
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup(mode === 'prompt' ? null : false);
        } else if (e.key === 'Enter' && (mode === 'prompt' || document.activeElement === okBtn)) {
          e.preventDefault();
          submit();
        }
      }

      cancelBtn.onclick = () => cleanup(mode === 'prompt' ? null : false);
      okBtn.onclick = submit;
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) cleanup(mode === 'prompt' ? null : false);
      });
      document.addEventListener('keydown', onKey);

      if (input) {
        input.focus();
        input.select();
      } else {
        okBtn.focus();
      }
    });
  }

  function normalizeModalArgs(messageOrOpts, opts = {}, mode = 'confirm') {
    const raw = (messageOrOpts && typeof messageOrOpts === 'object')
      ? { ...messageOrOpts, ...opts }
      : { ...opts, message: messageOrOpts };
    return {
      ...raw,
      title: raw.title,
      message: raw.message != null ? String(raw.message) : '',
      confirmText: raw.confirmText || raw.confirmLabel || 'Confirm',
      cancelText: raw.cancelText || raw.cancelLabel || 'Cancel',
      mode
    };
  }

  window.uiConfirm = (messageOrOpts, opts = {}) => openUiModal(normalizeModalArgs(messageOrOpts, opts, 'confirm'));
  window.uiPrompt = (messageOrOpts, opts = {}) => openUiModal(normalizeModalArgs(messageOrOpts, opts, 'prompt'));
})();

async function bootstrap() {
  if (window.HRMS_V2) {
    window.HRMS_V2.initTheme();
    window.HRMS_V2.wireAuthUI();
    window.HRMS_V2.initCmdK();
    window.HRMS_V2.loadPublicBranding?.();
    try {
      const meRes = await fetch('/api/auth/me');
      const me = await meRes.json();
      if (!me.authenticated) {
        window.HRMS_V2.showAuthGate();
        return;
      }
      window.HRMS_V2.state.csrfToken = me.csrfToken;
      window.HRMS_V2.applyUserChrome(me.user);
      window.HRMS_V2.hideAuthGate();
    } catch (_) {
      window.HRMS_V2.showAuthGate();
      return;
    }
  }
  await loadAuthenticatedStore();
}

bootstrap().catch((err) => {
  console.error('[SimpleHR] Boot failure:', err);
  if (window.HRMS_V2?.showAuthGate) {
    window.HRMS_V2.showAuthGate();
  } else {
    const shell = document.getElementById('app-shell');
    if (shell) shell.style.display = 'flex';
  }
  const errEl = document.getElementById('login-error');
  if (errEl) {
    errEl.textContent = 'Startup error: ' + (err?.message || 'Unable to load workspace. Please refresh.');
    errEl.style.display = 'block';
  }
});
