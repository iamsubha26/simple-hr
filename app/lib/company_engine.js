'use strict';

// ============================================================================
// Simple HR v3.7 — Multi-Company Workspace, Branch, Department & Logo Engine
// Zero external dependencies · 100% Portable inside single data/ folder
// ============================================================================

const crypto = require('node:crypto');

const MAX_LOGO_DATA_URL_LEN = 750000; // ~550 KB binary image cap for fast ACID JSON saves

const DEFAULT_DEPARTMENTS = ['Sales', 'Service', 'Back Office', 'Accounts', 'Admin', 'Operations', 'HR'];
const CORE_DEFAULT_DEPARTMENTS = ['Sales', 'Service', 'Back Office'];

const WORKSPACE_KEYS = [
  'employees',
  'payroll_months',
  'increments',
  'leaves',
  'arrears_loans',
  'fnf_settlements',
  'tax_declarations',
  'biometric_devices',
  'biometric_pending_devices',
  'biometric_imports',
  'biometric_live_punches',
  'policies'
];

function deepClone(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function slugId(prefix, seed) {
  const base = String(seed || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  const rand = crypto.randomBytes(3).toString('hex');
  return `${prefix}_${base || 'item'}_${rand}`;
}

function cleanStr(v, maxLen = 200) {
  return String(v == null ? '' : v).trim().slice(0, maxLen);
}

function validateLogoDataUrl(dataUrl) {
  if (dataUrl === undefined || dataUrl === null || dataUrl === '') return '';
  if (typeof dataUrl !== 'string') throw new Error('Logo must be a valid image Data URL');
  const trimmed = dataUrl.trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_LOGO_DATA_URL_LEN) {
    throw new Error('Company logo is too large (maximum 500 KB). Please choose a smaller PNG, JPG, WebP, or SVG image.');
  }
  const m = trimmed.match(/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) {
    throw new Error('Unsupported logo format. Please upload a PNG, JPG, WebP, or SVG image.');
  }
  if (m[1].toLowerCase() === 'svg+xml') {
    const decoded = Buffer.from(m[2].replace(/\s+/g, ''), 'base64').toString('utf8');
    if (/<script\b|javascript:|on\w+\s*=/i.test(decoded)) {
      throw new Error('SVG logo contains disallowed active script content.');
    }
  }
  return trimmed;
}

function normalizeBranch(raw, fallbackIdx = 0) {
  const name = cleanStr(raw?.name || raw?.id || `Branch ${fallbackIdx + 1}`, 80);
  if (!name) throw new Error('Branch name is required');
  const id = cleanStr(raw?.id || name, 80) || slugId('br', name);
  const code = cleanStr(raw?.code || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || `BR${fallbackIdx + 1}`, 16);
  const extraCap = Number(raw?.extra_work_cap);
  return {
    id,
    name,
    code,
    city: cleanStr(raw?.city || '', 80),
    state: cleanStr(raw?.state || 'West Bengal', 80),
    address: cleanStr(raw?.address || '', 240),
    phone: cleanStr(raw?.phone || '', 32),
    sales_time: cleanStr(raw?.sales_time || '09:45', 10) || '09:45',
    service_time: cleanStr(raw?.service_time || '10:00', 10) || '10:00',
    extra_work_cap: Number.isFinite(extraCap) && extraCap >= 0 ? extraCap : 2,
    cap_enabled: raw?.cap_enabled !== undefined ? Boolean(raw.cap_enabled) : true,
    is_hq: Boolean(raw?.is_hq),
    active: raw?.active !== undefined ? Boolean(raw.active) : true
  };
}

function normalizeDepartment(raw, fallbackIdx = 0) {
  const obj = typeof raw === 'string' ? { name: raw } : (raw || {});
  const name = cleanStr(obj.name || obj.id || `Department ${fallbackIdx + 1}`, 80);
  if (!name) throw new Error('Department name is required');
  const id = cleanStr(obj.id || name, 80) || slugId('dept', name);
  const code = cleanStr(obj.code || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase() || `DPT${fallbackIdx + 1}`, 16);
  return {
    id,
    name,
    code,
    head: cleanStr(obj.head || '', 80),
    description: cleanStr(obj.description || '', 200),
    active: obj.active !== undefined ? Boolean(obj.active) : true
  };
}

function ensureCompanyDepartments(company, employees = []) {
  if (!company) return [];
  if (Array.isArray(company.departments) && company.departments.length > 0) {
    company.departments = company.departments
      .filter((d) => cleanStr(typeof d === 'string' ? d : d?.name, 80))
      .map((d, i) => normalizeDepartment(d, i));
    if (company.departments.length > 0) return company.departments;
  }
  const seen = new Set();
  const seeded = [];
  const addName = (nm) => {
    const clean = cleanStr(nm, 80);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    seeded.push(normalizeDepartment({ id: clean, name: clean }, seeded.length));
  };
  CORE_DEFAULT_DEPARTMENTS.forEach(addName);
  (Array.isArray(employees) ? employees : []).forEach((e) => addName(e?.department));
  company.departments = seeded;
  return company.departments;
}

function buildActiveBranchesList(company) {
  const raw = Array.isArray(company?.branches) && company.branches.length > 0
    ? company.branches
    : [normalizeBranch({ id: 'HQ', name: 'Head Office', code: 'HQ', is_hq: true }, 0)];
  return raw.filter((b) => b.active !== false).map((b) => ({
    id: b.id,
    name: b.name,
    code: b.code,
    city: b.city || '',
    state: b.state || company?.state || 'West Bengal',
    address: b.address || '',
    phone: b.phone || '',
    sales_time: b.sales_time || '09:45',
    service_time: b.service_time || '10:00',
    extra_work_cap: Number(b.extra_work_cap ?? 2),
    cap_enabled: b.cap_enabled !== false,
    is_hq: Boolean(b.is_hq),
    active: b.active !== false
  }));
}

function buildActiveDepartmentsList(company) {
  const raw = Array.isArray(company?.departments) && company.departments.length > 0
    ? company.departments
    : CORE_DEFAULT_DEPARTMENTS.map((name, i) => normalizeDepartment({ id: name, name }, i));
  return raw.filter((d) => d.active !== false).map((d) => ({
    id: d.id,
    name: d.name,
    code: d.code,
    head: d.head || '',
    description: d.description || '',
    active: d.active !== false
  }));
}

function createEmptyWorkspace(company, templatePolicies = {}) {
  const basePol = templatePolicies && typeof templatePolicies === 'object'
    ? deepClone(templatePolicies)
    : { pf_basic_ratio: 0.5, shift_start: '10:00', grace_minutes: 15 };
  basePol.branches = buildActiveBranchesList(company);
  basePol.departments = buildActiveDepartmentsList(company);
  return {
    employees: [],
    payroll_months: {},
    increments: [],
    leaves: [],
    arrears_loans: [],
    fnf_settlements: [],
    tax_declarations: {},
    biometric_devices: [],
    biometric_pending_devices: [],
    biometric_imports: [],
    biometric_live_punches: [],
    policies: basePol
  };
}

function saveActiveWorkspace(store) {
  if (!store || typeof store !== 'object') return;
  const activeId = store.meta?.active_company_id;
  if (!activeId) return;
  if (!store.company_workspaces || typeof store.company_workspaces !== 'object') {
    store.company_workspaces = {};
  }
  const snap = {};
  for (const key of WORKSPACE_KEYS) {
    if (key === 'payroll_months' || key === 'tax_declarations' || key === 'policies') {
      snap[key] = deepClone(store[key] && typeof store[key] === 'object' ? store[key] : {});
    } else {
      snap[key] = deepClone(Array.isArray(store[key]) ? store[key] : []);
    }
  }
  store.company_workspaces[activeId] = snap;
}

function loadCompanyWorkspace(store, companyId) {
  if (!store || typeof store !== 'object') return;
  const cmp = (store.companies || []).find((c) => c.id === companyId);
  if (!cmp) return;
  if (!store.company_workspaces || typeof store.company_workspaces !== 'object') {
    store.company_workspaces = {};
  }
  if (!store.company_workspaces[companyId] || typeof store.company_workspaces[companyId] !== 'object') {
    store.company_workspaces[companyId] = createEmptyWorkspace(cmp, store.policies);
  }
  const ws = store.company_workspaces[companyId];
  for (const key of WORKSPACE_KEYS) {
    if (key === 'payroll_months' || key === 'tax_declarations' || key === 'policies') {
      store[key] = deepClone(ws[key] && typeof ws[key] === 'object' ? ws[key] : {});
    } else {
      store[key] = deepClone(Array.isArray(ws[key]) ? ws[key] : []);
    }
  }
  if (!store.policies || typeof store.policies !== 'object') store.policies = {};
  ensureCompanyDepartments(cmp, store.employees);
  store.policies.branches = buildActiveBranchesList(cmp);
  store.policies.departments = buildActiveDepartmentsList(cmp);
}

function getCompanyStats(store, companyId) {
  const cmp = (store?.companies || []).find((c) => c.id === companyId);
  if (!cmp) return { employees_count: 0, branches_count: 0, departments_count: 0, payroll_months_count: 0 };
  const isActive = store?.meta?.active_company_id === companyId;
  const src = isActive ? store : (store?.company_workspaces?.[companyId] || {});
  return {
    employees_count: Array.isArray(src.employees) ? src.employees.length : 0,
    branches_count: Array.isArray(cmp.branches) ? cmp.branches.filter((b) => b.active !== false).length : 0,
    departments_count: Array.isArray(cmp.departments) ? cmp.departments.filter((d) => d.active !== false).length : 0,
    payroll_months_count: src.payroll_months && typeof src.payroll_months === 'object' ? Object.keys(src.payroll_months).length : 0
  };
}

function getAllCompanyStats(store) {
  const out = {};
  for (const c of (store?.companies || [])) {
    out[c.id] = getCompanyStats(store, c.id);
  }
  return out;
}

function ensureCompaniesModel(store) {
  if (!store || typeof store !== 'object') return store;
  if (!store.meta || typeof store.meta !== 'object') store.meta = {};
  if (!store.policies || typeof store.policies !== 'object') store.policies = {};
  if (!Array.isArray(store.companies)) store.companies = [];
  if (!store.company_workspaces || typeof store.company_workspaces !== 'object') store.company_workspaces = {};

  const hasLegacyData =
    (Array.isArray(store.employees) && store.employees.length > 0) ||
    (Array.isArray(store.policies.branches) && store.policies.branches.length > 0);

  if (store.companies.length === 0) {
    if (hasLegacyData) {
      // Seamless non-destructive upgrade for existing databases with live employees/branches
      const legacyBranches = (store.policies.branches || []).length
        ? store.policies.branches.map((b, i) => normalizeBranch({ ...b, is_hq: i === 0 }, i))
        : [normalizeBranch({ id: 'HQ', name: 'Head Office', code: 'HQ', is_hq: true }, 0)];
      const legacyName = cleanStr(
        store.meta.company_name && store.meta.company_name !== 'HRMS & Payroll Enterprise'
          ? store.meta.company_name
          : 'My Company',
        120
      );
      const cmp = {
        id: 'cmp_primary',
        name: legacyName,
        legal_name: cleanStr(store.meta.company_legal_name || legacyName, 160),
        tagline: cleanStr(store.meta.company_tagline || '', 160),
        logo_data_url: cleanStr(store.meta.company_logo || '', MAX_LOGO_DATA_URL_LEN),
        address: cleanStr(store.meta.company_address || '', 260),
        city: cleanStr(store.meta.company_city || '', 80),
        state: cleanStr(store.meta.company_state || 'West Bengal', 80),
        pincode: cleanStr(store.meta.company_pincode || '', 16),
        phone: cleanStr(store.meta.company_phone || '', 32),
        email: cleanStr(store.meta.company_email || '', 120),
        website: cleanStr(store.meta.company_website || '', 160),
        gstin: cleanStr(store.meta.company_gstin || '', 24),
        pan: cleanStr(store.meta.company_pan || '', 16),
        tan: cleanStr(store.meta.company_tan || '', 16),
        pf_code: cleanStr(store.meta.company_pf_code || '', 40),
        esic_code: cleanStr(store.meta.company_esic_code || '', 40),
        pt_reg_no: cleanStr(store.meta.company_pt_reg_no || '', 40),
        currency: cleanStr(store.meta.currency || 'INR', 10) || 'INR',
        fy_start_month: Number(store.meta.fy_start_month || 4),
        branches: legacyBranches,
        departments: [],
        created_at: store.meta.created_at || store.meta.generated_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      ensureCompanyDepartments(cmp, store.employees);
      store.companies.push(cmp);
      store.meta.active_company_id = cmp.id;
      if (store.meta.setup_completed === undefined) store.meta.setup_completed = true;
    } else {
      // Brand-new fresh installation: require first-time company creation wizard
      store.meta.active_company_id = null;
      store.meta.setup_completed = false;
      if (!Array.isArray(store.policies.branches)) store.policies.branches = [];
      if (!Array.isArray(store.policies.departments)) store.policies.departments = [];
      return store;
    }
  }

  // Ensure every existing company has departments initialized
  for (const c of store.companies) {
    const isAct = c.id === store.meta.active_company_id;
    const empsForCmp = isAct ? store.employees : (store.company_workspaces?.[c.id]?.employees || []);
    ensureCompanyDepartments(c, empsForCmp);
  }

  // Ensure active_company_id points to a valid company
  let active = store.companies.find((c) => c.id === store.meta.active_company_id);
  if (!active) {
    active = store.companies[0];
    store.meta.active_company_id = active.id;
  }
  if (store.meta.setup_completed === undefined) store.meta.setup_completed = true;
  syncActiveCompanyToLegacy(store);
  if (!store.company_workspaces[active.id]) {
    saveActiveWorkspace(store);
  }
  return store;
}

function getActiveCompany(store) {
  ensureCompaniesModel(store);
  if (!store.companies.length) return null;
  return store.companies.find((c) => c.id === store.meta.active_company_id) || store.companies[0];
}

function syncActiveCompanyToLegacy(store) {
  const active = store.companies.find((c) => c.id === store.meta.active_company_id) || store.companies[0];
  if (!active) return;
  if (!Array.isArray(active.branches) || active.branches.length === 0) {
    active.branches = [normalizeBranch({ id: 'HQ', name: 'Head Office', code: 'HQ', is_hq: true }, 0)];
  }
  ensureCompanyDepartments(active, store.employees);
  store.meta.active_company_id = active.id;
  store.meta.company_name = active.name;
  store.meta.company_legal_name = active.legal_name || active.name;
  store.meta.company_tagline = active.tagline || '';
  store.meta.company_logo = active.logo_data_url || '';
  store.meta.company_address = active.address || '';
  store.meta.company_city = active.city || '';
  store.meta.company_state = active.state || 'West Bengal';
  store.meta.company_pincode = active.pincode || '';
  store.meta.company_phone = active.phone || '';
  store.meta.company_email = active.email || '';
  store.meta.company_website = active.website || '';
  store.meta.company_gstin = active.gstin || '';
  store.meta.company_pan = active.pan || '';
  store.meta.company_tan = active.tan || '';
  store.meta.company_pf_code = active.pf_code || '';
  store.meta.company_esic_code = active.esic_code || '';
  store.meta.company_pt_reg_no = active.pt_reg_no || '';
  store.meta.currency = active.currency || 'INR';
  if (!store.policies || typeof store.policies !== 'object') store.policies = {};
  store.policies.branches = buildActiveBranchesList(active);
  store.policies.departments = buildActiveDepartmentsList(active);
}

function createCompany(store, payload = {}) {
  ensureCompaniesModel(store);
  const name = cleanStr(payload.name, 120);
  if (!name) throw new Error('Company name is required');
  const logo = validateLogoDataUrl(payload.logo_data_url || '');

  // Preserve current active company's workspace before creating and switching to the new company
  if (store.meta.active_company_id && store.companies.length > 0) {
    saveActiveWorkspace(store);
  }

  let branches = [];
  if (Array.isArray(payload.branches) && payload.branches.length > 0) {
    branches = payload.branches
      .filter((b) => cleanStr(b?.name || b, 80))
      .map((b, i) => normalizeBranch(typeof b === 'string' ? { name: b, is_hq: i === 0 } : b, i));
  }
  if (branches.length === 0) {
    const firstBranchName = cleanStr(payload.primary_branch_name || 'Head Office', 80) || 'Head Office';
    branches = [
      normalizeBranch({
        id: firstBranchName,
        name: firstBranchName,
        code: cleanStr(payload.primary_branch_code || 'HQ', 16) || 'HQ',
        city: cleanStr(payload.city || '', 80),
        state: cleanStr(payload.state || 'West Bengal', 80),
        address: cleanStr(payload.address || '', 240),
        phone: cleanStr(payload.phone || '', 32),
        sales_time: cleanStr(payload.sales_time || '09:45', 10) || '09:45',
        service_time: cleanStr(payload.service_time || '10:00', 10) || '10:00',
        extra_work_cap: Number(payload.extra_work_cap ?? 2),
        cap_enabled: true,
        is_hq: true,
        active: true
      }, 0)
    ];
  } else if (!branches.some((b) => b.is_hq)) {
    branches[0].is_hq = true;
  }

  let departments = [];
  if (Array.isArray(payload.departments) && payload.departments.length > 0) {
    const seenDept = new Set();
    for (const rawD of payload.departments) {
      const nm = cleanStr(typeof rawD === 'string' ? rawD : rawD?.name, 80);
      if (!nm || seenDept.has(nm.toLowerCase())) continue;
      seenDept.add(nm.toLowerCase());
      departments.push(normalizeDepartment(typeof rawD === 'string' ? { id: nm, name: nm } : rawD, departments.length));
    }
  }
  if (departments.length === 0) {
    departments = CORE_DEFAULT_DEPARTMENTS.map((d, i) => normalizeDepartment({ id: d, name: d }, i));
  }

  const now = new Date().toISOString();
  const company = {
    id: slugId('cmp', name),
    name,
    legal_name: cleanStr(payload.legal_name || name, 160),
    tagline: cleanStr(payload.tagline || '', 160),
    logo_data_url: logo,
    address: cleanStr(payload.address || '', 260),
    city: cleanStr(payload.city || '', 80),
    state: cleanStr(payload.state || 'West Bengal', 80),
    pincode: cleanStr(payload.pincode || '', 16),
    phone: cleanStr(payload.phone || '', 32),
    email: cleanStr(payload.email || '', 120),
    website: cleanStr(payload.website || '', 160),
    gstin: cleanStr(payload.gstin || '', 24).toUpperCase(),
    pan: cleanStr(payload.pan || '', 16).toUpperCase(),
    tan: cleanStr(payload.tan || '', 16).toUpperCase(),
    pf_code: cleanStr(payload.pf_code || '', 40).toUpperCase(),
    esic_code: cleanStr(payload.esic_code || '', 40).toUpperCase(),
    pt_reg_no: cleanStr(payload.pt_reg_no || '', 40).toUpperCase(),
    currency: cleanStr(payload.currency || 'INR', 10) || 'INR',
    fy_start_month: Number(payload.fy_start_month || 4),
    branches,
    departments,
    created_at: now,
    updated_at: now
  };

  store.companies.push(company);
  store.company_workspaces[company.id] = createEmptyWorkspace(company, store.policies);
  store.meta.active_company_id = company.id;
  store.meta.setup_completed = true;
  loadCompanyWorkspace(store, company.id);
  syncActiveCompanyToLegacy(store);
  saveActiveWorkspace(store);
  return company;
}

function updateCompany(store, companyId, payload = {}) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');

  if (payload.name !== undefined) {
    const nm = cleanStr(payload.name, 120);
    if (!nm) throw new Error('Company name cannot be empty');
    cmp.name = nm;
  }
  if (payload.legal_name !== undefined) cmp.legal_name = cleanStr(payload.legal_name, 160) || cmp.name;
  if (payload.tagline !== undefined) cmp.tagline = cleanStr(payload.tagline, 160);
  if (payload.logo_data_url !== undefined) cmp.logo_data_url = validateLogoDataUrl(payload.logo_data_url);
  if (payload.address !== undefined) cmp.address = cleanStr(payload.address, 260);
  if (payload.city !== undefined) cmp.city = cleanStr(payload.city, 80);
  if (payload.state !== undefined) cmp.state = cleanStr(payload.state, 80);
  if (payload.pincode !== undefined) cmp.pincode = cleanStr(payload.pincode, 16);
  if (payload.phone !== undefined) cmp.phone = cleanStr(payload.phone, 32);
  if (payload.email !== undefined) cmp.email = cleanStr(payload.email, 120);
  if (payload.website !== undefined) cmp.website = cleanStr(payload.website, 160);
  if (payload.gstin !== undefined) cmp.gstin = cleanStr(payload.gstin, 24).toUpperCase();
  if (payload.pan !== undefined) cmp.pan = cleanStr(payload.pan, 16).toUpperCase();
  if (payload.tan !== undefined) cmp.tan = cleanStr(payload.tan, 16).toUpperCase();
  if (payload.pf_code !== undefined) cmp.pf_code = cleanStr(payload.pf_code, 40).toUpperCase();
  if (payload.esic_code !== undefined) cmp.esic_code = cleanStr(payload.esic_code, 40).toUpperCase();
  if (payload.pt_reg_no !== undefined) cmp.pt_reg_no = cleanStr(payload.pt_reg_no, 40).toUpperCase();
  if (payload.currency !== undefined) cmp.currency = cleanStr(payload.currency, 10) || 'INR';
  if (payload.fy_start_month !== undefined) {
    const m = Number(payload.fy_start_month);
    if (Number.isInteger(m) && m >= 1 && m <= 12) cmp.fy_start_month = m;
  }
  cmp.updated_at = new Date().toISOString();
  store.meta.setup_completed = true;
  if (store.meta.active_company_id === cmp.id) {
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  }
  return cmp;
}

function activateCompany(store, companyId) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');

  if (store.meta.active_company_id !== cmp.id) {
    // Save outgoing company's complete workspace, then hydrate incoming company's workspace
    saveActiveWorkspace(store);
    store.meta.active_company_id = cmp.id;
    loadCompanyWorkspace(store, cmp.id);
  }
  store.meta.setup_completed = true;
  syncActiveCompanyToLegacy(store);
  saveActiveWorkspace(store);
  return cmp;
}

function deleteCompany(store, companyId) {
  ensureCompaniesModel(store);
  if (store.companies.length <= 1) {
    throw new Error('Cannot delete the only company. Create another company first.');
  }
  const idx = store.companies.findIndex((c) => c.id === companyId);
  if (idx === -1) throw new Error('Company not found');
  const wasActive = store.meta.active_company_id === companyId;
  const [removed] = store.companies.splice(idx, 1);
  if (store.company_workspaces && store.company_workspaces[companyId]) {
    delete store.company_workspaces[companyId];
  }
  if (wasActive) {
    const nextId = store.companies[0].id;
    store.meta.active_company_id = nextId;
    loadCompanyWorkspace(store, nextId);
  }
  syncActiveCompanyToLegacy(store);
  saveActiveWorkspace(store);
  return removed;
}

function syncInactiveCompanyPolicies(store, cmp) {
  if (!store.company_workspaces || typeof store.company_workspaces !== 'object') {
    store.company_workspaces = {};
  }
  if (!store.company_workspaces[cmp.id]) {
    store.company_workspaces[cmp.id] = createEmptyWorkspace(cmp, store.policies);
  }
  const ws = store.company_workspaces[cmp.id];
  if (!ws.policies || typeof ws.policies !== 'object') ws.policies = {};
  ws.policies.branches = buildActiveBranchesList(cmp);
  ws.policies.departments = buildActiveDepartmentsList(cmp);
  return ws;
}

function cascadeBranchRename(targetWorkspace, oldName, newName) {
  if (!targetWorkspace || oldName === newName) return;
  if (Array.isArray(targetWorkspace.employees)) {
    targetWorkspace.employees.forEach((e) => { if (e.branch === oldName) e.branch = newName; });
  }
  if (Array.isArray(targetWorkspace.biometric_devices)) {
    targetWorkspace.biometric_devices.forEach((d) => { if (d.branch === oldName) d.branch = newName; });
  }
  if (Array.isArray(targetWorkspace.biometric_live_punches)) {
    targetWorkspace.biometric_live_punches.forEach((p) => { if (p.branch === oldName) p.branch = newName; });
  }
  if (targetWorkspace.payroll_months && typeof targetWorkspace.payroll_months === 'object') {
    for (const mobj of Object.values(targetWorkspace.payroll_months)) {
      if (Array.isArray(mobj?.records)) {
        mobj.records.forEach((r) => { if (r.branch === oldName) r.branch = newName; });
      }
    }
  }
}

function cascadeDepartmentRename(targetWorkspace, oldName, newName) {
  if (!targetWorkspace || oldName === newName) return;
  if (Array.isArray(targetWorkspace.employees)) {
    targetWorkspace.employees.forEach((e) => { if (e.department === oldName) e.department = newName; });
  }
  if (targetWorkspace.payroll_months && typeof targetWorkspace.payroll_months === 'object') {
    for (const mobj of Object.values(targetWorkspace.payroll_months)) {
      if (Array.isArray(mobj?.records)) {
        mobj.records.forEach((r) => { if (r.department === oldName) r.department = newName; });
      }
    }
  }
}

function addBranch(store, companyId, payload = {}) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  if (!Array.isArray(cmp.branches)) cmp.branches = [];

  const name = cleanStr(payload.name, 80);
  if (!name) throw new Error('Branch name is required');
  if (cmp.branches.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Branch "${name}" already exists in ${cmp.name}`);
  }

  const branch = normalizeBranch({
    ...payload,
    id: cleanStr(payload.id || name, 80),
    name,
    state: payload.state || cmp.state || 'West Bengal'
  }, cmp.branches.length);

  if (branch.is_hq) {
    cmp.branches.forEach((b) => { b.is_hq = false; });
  } else if (!cmp.branches.some((b) => b.is_hq)) {
    branch.is_hq = true;
  }

  cmp.branches.push(branch);
  cmp.updated_at = new Date().toISOString();
  if (store.meta.active_company_id === cmp.id) {
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    syncInactiveCompanyPolicies(store, cmp);
  }
  return branch;
}

function updateBranch(store, companyId, branchId, payload = {}) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  const idx = (cmp.branches || []).findIndex((b) => b.id === branchId || b.name === branchId);
  if (idx === -1) throw new Error('Branch not found');

  const existing = cmp.branches[idx];
  const oldName = existing.name;
  const newName = payload.name !== undefined ? cleanStr(payload.name, 80) : oldName;
  if (!newName) throw new Error('Branch name cannot be empty');
  if (
    newName.toLowerCase() !== oldName.toLowerCase() &&
    cmp.branches.some((b, i) => i !== idx && b.name.toLowerCase() === newName.toLowerCase())
  ) {
    throw new Error(`Another branch named "${newName}" already exists`);
  }

  const updated = normalizeBranch({
    ...existing,
    ...payload,
    id: existing.id,
    name: newName
  }, idx);

  if (updated.is_hq) {
    cmp.branches.forEach((b, i) => { if (i !== idx) b.is_hq = false; });
  }
  cmp.branches[idx] = updated;

  const isActive = store.meta.active_company_id === cmp.id;
  if (isActive) {
    cascadeBranchRename(store, oldName, newName);
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    const ws = syncInactiveCompanyPolicies(store, cmp);
    cascadeBranchRename(ws, oldName, newName);
  }

  cmp.updated_at = new Date().toISOString();
  return updated;
}

function deleteBranch(store, companyId, branchId) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  if ((cmp.branches || []).length <= 1) {
    throw new Error('Cannot delete the only branch. A company must have at least one branch.');
  }
  const idx = cmp.branches.findIndex((b) => b.id === branchId || b.name === branchId);
  if (idx === -1) throw new Error('Branch not found');

  const target = cmp.branches[idx];
  const isActive = store.meta.active_company_id === cmp.id;
  const targetEmps = isActive
    ? (store.employees || [])
    : (store.company_workspaces?.[cmp.id]?.employees || []);
  const empCount = targetEmps.filter((e) => e.branch === target.name).length;
  if (empCount > 0) {
    throw new Error(`Cannot delete "${target.name}" because ${empCount} employee(s) are assigned to it. Reassign them first.`);
  }

  cmp.branches.splice(idx, 1);
  if (target.is_hq && cmp.branches.length > 0) cmp.branches[0].is_hq = true;
  cmp.updated_at = new Date().toISOString();
  if (isActive) {
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    syncInactiveCompanyPolicies(store, cmp);
  }
  return target;
}

function addDepartment(store, companyId, payload = {}) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  ensureCompanyDepartments(cmp, store.meta.active_company_id === cmp.id ? store.employees : (store.company_workspaces?.[cmp.id]?.employees || []));

  const name = cleanStr(payload.name, 80);
  if (!name) throw new Error('Department name is required');
  if (cmp.departments.some((d) => d.name.toLowerCase() === name.toLowerCase())) {
    throw new Error(`Department "${name}" already exists in ${cmp.name}`);
  }

  const dept = normalizeDepartment({
    ...payload,
    id: cleanStr(payload.id || name, 80),
    name
  }, cmp.departments.length);

  cmp.departments.push(dept);
  cmp.updated_at = new Date().toISOString();
  if (store.meta.active_company_id === cmp.id) {
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    syncInactiveCompanyPolicies(store, cmp);
  }
  return dept;
}

function updateDepartment(store, companyId, deptId, payload = {}) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  ensureCompanyDepartments(cmp, store.meta.active_company_id === cmp.id ? store.employees : (store.company_workspaces?.[cmp.id]?.employees || []));

  const idx = (cmp.departments || []).findIndex((d) => d.id === deptId || d.name === deptId);
  if (idx === -1) throw new Error('Department not found');

  const existing = cmp.departments[idx];
  const oldName = existing.name;
  const newName = payload.name !== undefined ? cleanStr(payload.name, 80) : oldName;
  if (!newName) throw new Error('Department name cannot be empty');
  if (
    newName.toLowerCase() !== oldName.toLowerCase() &&
    cmp.departments.some((d, i) => i !== idx && d.name.toLowerCase() === newName.toLowerCase())
  ) {
    throw new Error(`Another department named "${newName}" already exists`);
  }

  const updated = normalizeDepartment({
    ...existing,
    ...payload,
    id: existing.id,
    name: newName
  }, idx);

  cmp.departments[idx] = updated;

  const isActive = store.meta.active_company_id === cmp.id;
  if (isActive) {
    cascadeDepartmentRename(store, oldName, newName);
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    const ws = syncInactiveCompanyPolicies(store, cmp);
    cascadeDepartmentRename(ws, oldName, newName);
  }

  cmp.updated_at = new Date().toISOString();
  return updated;
}

function deleteDepartment(store, companyId, deptId) {
  ensureCompaniesModel(store);
  const cmp = store.companies.find((c) => c.id === companyId);
  if (!cmp) throw new Error('Company not found');
  ensureCompanyDepartments(cmp, store.meta.active_company_id === cmp.id ? store.employees : (store.company_workspaces?.[cmp.id]?.employees || []));

  if ((cmp.departments || []).length <= 1) {
    throw new Error('Cannot delete the only department. A company must have at least one department.');
  }
  const idx = cmp.departments.findIndex((d) => d.id === deptId || d.name === deptId);
  if (idx === -1) throw new Error('Department not found');

  const target = cmp.departments[idx];
  const isActive = store.meta.active_company_id === cmp.id;
  const targetEmps = isActive
    ? (store.employees || [])
    : (store.company_workspaces?.[cmp.id]?.employees || []);
  const empCount = targetEmps.filter((e) => e.department === target.name).length;
  if (empCount > 0) {
    throw new Error(`Cannot delete "${target.name}" because ${empCount} employee(s) are assigned to it. Reassign them first.`);
  }

  cmp.departments.splice(idx, 1);
  cmp.updated_at = new Date().toISOString();
  if (isActive) {
    syncActiveCompanyToLegacy(store);
    saveActiveWorkspace(store);
  } else {
    syncInactiveCompanyPolicies(store, cmp);
  }
  return target;
}

module.exports = {
  DEFAULT_DEPARTMENTS,
  WORKSPACE_KEYS,
  ensureCompaniesModel,
  getActiveCompany,
  syncActiveCompanyToLegacy,
  saveActiveWorkspace,
  loadCompanyWorkspace,
  getCompanyStats,
  getAllCompanyStats,
  validateLogoDataUrl,
  createCompany,
  updateCompany,
  activateCompany,
  deleteCompany,
  addBranch,
  updateBranch,
  deleteBranch,
  addDepartment,
  updateDepartment,
  deleteDepartment
};
