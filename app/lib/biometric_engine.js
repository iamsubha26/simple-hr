'use strict';

// Secure On-Time Biometric Attendance System & Auto-Arranging Biometric Excel Engine
// - Device Registry with per-device secret token / HMAC-SHA256 verification (ZKTeco / eSSL / Realtime / Mantra)
// - Real-time secure punch ingestion (/api/biometric/push & /iclock/cdata) with On-Time / Grace / Late evaluation
// - Auto-Detect & Auto-Arrange Excel (.xlsx / .xls HTML / .csv / .tsv / .dat) importer:
//     1) Raw Punch Log (EmpCode/Name + Timestamp or Date+Time)
//     2) Daily In/Out Sheet (EmpCode/Name + Date + InTime + OutTime + Status)
//     3) Monthly Matrix / Muster Roll (EmpCode/Name + Day 1..31 columns with P/A/HD/CL/WO or In-Out times)
// - Native Sample Biometric Excel (.xlsx) generator

const crypto = require('node:crypto');
const { parseSpreadsheetBuffer, writeXlsxBuffer } = require('./xlsx_engine');
const { normalizeDate, normalizeTime } = require('./local_ai_fixer');

// ---------- Shift & On-Time Evaluation Helpers ----------
function timeToMinutes(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getEmployeeShiftRule(emp, policies = {}) {
  const branches = Array.isArray(policies.branches) ? policies.branches : [];
  const br = branches.find((b) => String(b.name || '').toLowerCase() === String(emp?.branch || '').toLowerCase()) || {
    sales_time: '09:40',
    service_time: '09:45'
  };
  const isService = String(emp?.department || '').toLowerCase().includes('serv');
  const shiftStart = isService ? (br.service_time || '09:45') : (br.sales_time || '09:40');
  const graceMinutes = Number(policies.grace_minutes ?? 10);
  const startMin = timeToMinutes(shiftStart) ?? (9 * 60 + 40);
  const graceEndMin = startMin + graceMinutes;
  const hh = String(Math.floor(graceEndMin / 60)).padStart(2, '0');
  const mm = String(graceEndMin % 60).padStart(2, '0');
  return {
    shift_start: shiftStart,
    grace_minutes: graceMinutes,
    grace_cutoff: `${hh}:${mm}`,
    start_min: startMin,
    grace_end_min: graceEndMin
  };
}

function classifyPunctuality(inTime, shiftRule) {
  const inMin = timeToMinutes(inTime);
  if (inMin === null) return { punctuality: 'unknown', late_minutes: 0 };
  if (inMin <= shiftRule.start_min) return { punctuality: 'on_time', late_minutes: 0 };
  if (inMin <= shiftRule.grace_end_min) return { punctuality: 'grace', late_minutes: inMin - shiftRule.start_min };
  return { punctuality: 'late', late_minutes: inMin - shiftRule.start_min };
}

// ---------- Employee Fuzzy Matcher (Code / Bio PIN / Name) ----------
function buildEmployeeMatcher(employees = []) {
  const byCode = new Map();
  const byBioPin = new Map();
  const byName = new Map();
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const normPin = (s) => {
    const k = norm(s);
    return /^\d+$/.test(k) ? String(Number(k)) : k;
  };

  for (const e of employees) {
    if (e.code) byCode.set(norm(e.code), e);
    if (e.biometric_pin) {
      byBioPin.set(norm(e.biometric_pin), e);
      byBioPin.set(normPin(e.biometric_pin), e);
    }
    if (e.id) byCode.set(norm(e.id), e);
    if (e.name) byName.set(norm(e.name), e);
  }

  return function matchEmployee(codeRaw, nameRaw) {
    const cKey = norm(codeRaw);
    const cPinKey = normPin(codeRaw);
    const nKey = norm(nameRaw);
    if (cKey && byBioPin.has(cKey)) return { emp: byBioPin.get(cKey), matched_by: 'biometric_pin' };
    if (cPinKey && byBioPin.has(cPinKey)) return { emp: byBioPin.get(cPinKey), matched_by: 'biometric_pin' };
    if (cKey && byCode.has(cKey)) return { emp: byCode.get(cKey), matched_by: 'code' };
    if (nKey && byName.has(nKey)) return { emp: byName.get(nKey), matched_by: 'exact_name' };
    if (nKey && nKey.length >= 4) {
      for (const e of employees) {
        const en = norm(e.name);
        if (en && (en.includes(nKey) || nKey.includes(en))) {
          return { emp: e, matched_by: 'fuzzy_name' };
        }
      }
    }
    // Only fall back to code_suffix when no employee name was provided (e.g. raw numeric device PIN without name)
    if (cKey && !nKey) {
      const digitsOnly = cKey.replace(/^0+/, '');
      for (const e of employees) {
        const ec = norm(e.code);
        if (digitsOnly && ec.endsWith(digitsOnly) && digitsOnly.length >= 2) {
          return { emp: e, matched_by: 'code_suffix' };
        }
      }
    }
    return { emp: null, matched_by: 'unmatched' };
  };
}

// ---------- Secure Device Registry & Token/HMAC Verification ----------
function createBiometricDevice({ name, branch = 'Tamluk', protocol = 'ebkn_fkweb', model = 'Secureye / EBKN M61', serial_number = '', ip = '', port = 8080, firmware = '', allow_door_unlock = false }) {
  const token = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const id = `BIO-${String(branch || 'HQ').slice(0, 3).toUpperCase()}-${String(Date.now()).slice(-4)}`;
  const cleanPort = Number(port) > 0 && Number(port) <= 65535 ? Number(port) : (protocol === 'ebkn_ws' ? 8089 : protocol === 'ebkn_logclient' ? 5005 : 8080);
  return {
    device: {
      id,
      name: String(name || `${branch} Main Biometric`).trim(),
      branch: String(branch || 'Tamluk').trim(),
      protocol: String(protocol || 'ebkn_fkweb').trim(),
      model: String(model || 'Secureye / EBKN M61').trim(),
      serial_number: String(serial_number || id).trim(),
      ip: String(ip || '').trim(),
      port: cleanPort,
      firmware: String(firmware || '').trim(),
      allow_door_unlock: Boolean(allow_door_unlock),
      token_hash: tokenHash,
      token_preview: `${token.slice(0, 6)}...${token.slice(-4)}`,
      active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_seen_at: null,
      last_ping_ok: null,
      last_ping_ms: null,
      total_punches: 0
    },
    plain_token: token // Shown ONCE upon creation
  };
}

function updateBiometricDevice(store, devId, patch = {}) {
  store.biometric_devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  const dev = store.biometric_devices.find((d) => d.id === devId || d.serial_number === devId);
  if (!dev) return { ok: false, error: 'Biometric device not found' };

  if (patch.name !== undefined && String(patch.name).trim()) dev.name = String(patch.name).trim();
  if (patch.branch !== undefined && String(patch.branch).trim()) dev.branch = String(patch.branch).trim();
  if (patch.protocol !== undefined && String(patch.protocol).trim()) dev.protocol = String(patch.protocol).trim();
  if (patch.model !== undefined && String(patch.model).trim()) dev.model = String(patch.model).trim();
  if (patch.serial_number !== undefined && String(patch.serial_number).trim()) {
    const nextSn = String(patch.serial_number).trim();
    const dup = store.biometric_devices.find((d) => d.id !== dev.id && String(d.serial_number || '').toUpperCase() === nextSn.toUpperCase());
    if (dup) return { ok: false, error: `Serial number ${nextSn} is already assigned to ${dup.name}` };
    dev.serial_number = nextSn;
  }
  if (patch.ip !== undefined) dev.ip = String(patch.ip || '').trim();
  if (patch.port !== undefined) {
    const p = Number(patch.port);
    if (Number.isFinite(p) && p > 0 && p <= 65535) dev.port = p;
  }
  if (patch.firmware !== undefined) dev.firmware = String(patch.firmware || '').trim();
  if (patch.active !== undefined) dev.active = Boolean(patch.active);
  if (patch.allow_door_unlock !== undefined) dev.allow_door_unlock = Boolean(patch.allow_door_unlock);
  dev.updated_at = new Date().toISOString();
  return { ok: true, device: dev };
}

function rotateDeviceToken(store, devId) {
  store.biometric_devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  const dev = store.biometric_devices.find((d) => d.id === devId || d.serial_number === devId);
  if (!dev) return { ok: false, error: 'Biometric device not found' };
  const token = crypto.randomBytes(24).toString('hex');
  dev.token_hash = crypto.createHash('sha256').update(token).digest('hex');
  dev.token_preview = `${token.slice(0, 6)}...${token.slice(-4)}`;
  dev.updated_at = new Date().toISOString();
  return { ok: true, device: dev, plain_token: token };
}

function updateEmployeePinMap(store, mappings = []) {
  const emps = Array.isArray(store.employees) ? store.employees : [];
  const byId = new Map(emps.map((e) => [e.id, e]));
  const proposed = new Map(emps.map((e) => [e.id, String(e.biometric_pin || '').trim()]));
  const invalid = [];

  for (const m of (Array.isArray(mappings) ? mappings : [])) {
    const emp = byId.get(m.employee_id || m.id);
    if (!emp) continue;
    const nextPin = String(m.biometric_pin ?? '').trim();
    if (nextPin && !/^[A-Za-z0-9_-]{1,24}$/.test(nextPin)) {
      invalid.push({
        employee_id: emp.id,
        code: emp.code,
        name: emp.name,
        pin: nextPin,
        reason: 'PIN must be 1–24 letters, digits, hyphens, or underscores (no spaces)'
      });
      continue;
    }
    proposed.set(emp.id, nextPin);
  }

  if (invalid.length > 0) {
    return {
      ok: false,
      code: 'INVALID_PIN_FORMAT',
      error: `Invalid biometric PIN format for ${invalid[0].code} (${invalid[0].name}): ${invalid[0].reason}`,
      invalid
    };
  }

  // Atomic duplicate guard scoped PER BRANCH (e.g. Tamluk PIN 15 & Contai PIN 15 are independent)
  const pinOwners = new Map();
  for (const emp of emps) {
    const p = proposed.get(emp.id) || '';
    if (!p) continue;
    const branchLabel = String(emp.branch || 'DEFAULT').trim() || 'DEFAULT';
    const key = `${branchLabel.toUpperCase()}|${p.toUpperCase()}`;
    if (!pinOwners.has(key)) pinOwners.set(key, []);
    pinOwners.get(key).push({ id: emp.id, code: emp.code, name: emp.name, branch: branchLabel, pin: p });
  }
  const conflicts = [];
  for (const [key, list] of pinOwners.entries()) {
    if (list.length > 1) {
      conflicts.push({ pin: list[0].pin || key, branch: list[0].branch, employees: list });
    }
  }
  if (conflicts.length > 0) {
    const c0 = conflicts[0];
    const who = c0.employees.map((e) => `${e.code} (${e.name})`).join(' & ');
    return {
      ok: false,
      code: 'DUPLICATE_PIN',
      error: `Duplicate biometric PIN "${c0.pin}" in ${c0.branch} branch assigned to ${who}. Each employee in the same branch must have a unique PIN.`,
      conflicts
    };
  }

  let updated = 0;
  let mappedTotal = 0;
  for (const emp of emps) {
    const nextPin = proposed.get(emp.id) || '';
    if (String(emp.biometric_pin || '') !== nextPin) {
      emp.biometric_pin = nextPin;
      updated += 1;
    }
    if (nextPin) mappedTotal += 1;
  }
  return {
    ok: true,
    updated,
    mapped_total: mappedTotal,
    unmapped_total: emps.length - mappedTotal
  };
}

function getUnmappedLivePins(store, limit = 20) {
  const punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const mappedBranchSet = new Set();
  const mappedAnySet = new Set();
  for (const e of (store.employees || [])) {
    const p = String(e.biometric_pin || '').trim().toUpperCase();
    if (!p) continue;
    const b = String(e.branch || '').trim().toUpperCase();
    if (b) mappedBranchSet.add(`${b}|${p}`);
    mappedAnySet.add(p);
  }
  const byPin = new Map();
  for (const p of punches) {
    if (p.employee_id) continue;
    const rawPin = String(p.pin || '').trim();
    if (!rawPin) continue;
    const pBranch = String(p.branch || '').trim();
    const bKey = pBranch.toUpperCase();
    const pKey = rawPin.toUpperCase();
    if (bKey ? mappedBranchSet.has(`${bKey}|${pKey}`) : mappedAnySet.has(pKey)) continue;
    const key = `${bKey || 'ALL'}|${pKey}`;
    const prev = byPin.get(key);
    if (!prev) {
      byPin.set(key, { pin: rawPin, branch: pBranch, count: 1, last_seen_at: p.ts, device_id: p.device_id || '' });
    } else {
      prev.count += 1;
      if (p.ts && (!prev.last_seen_at || p.ts > prev.last_seen_at)) prev.last_seen_at = p.ts;
    }
  }
  return [...byPin.values()]
    .sort((a, b) => String(b.last_seen_at || '').localeCompare(String(a.last_seen_at || '')))
    .slice(0, limit);
}

function verifyDeviceAuth(store, { deviceId, token, signature, timestamp, rawBody }) {
  const devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  const dev = devices.find((d) => d.id === deviceId || d.serial_number === deviceId);
  if (!dev || !dev.active) return { ok: false, error: 'Unknown or disabled biometric device' };

  // Mode A: Direct Bearer / X-Device-Token
  if (token) {
    const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const a = Buffer.from(hash);
    const b = Buffer.from(String(dev.token_hash || ''));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, device: dev, auth_mode: 'device_token' };
    }
    return { ok: false, error: 'Invalid device token' };
  }

  // Mode B: HMAC-SHA256 signature with 5-minute replay window
  if (signature && timestamp) {
    const tsMs = Number(timestamp);
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { ok: false, error: 'Timestamp outside 5-minute replay window' };
    }
    const expected = crypto.createHmac('sha256', dev.token_hash).update(`${timestamp}.${rawBody || ''}`).digest('hex');
    const a = Buffer.from(String(signature));
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, device: dev, auth_mode: 'hmac_sha256' };
    }
    return { ok: false, error: 'Invalid HMAC signature' };
  }

  return { ok: false, error: 'Missing X-Device-Token or X-Device-Signature' };
}

function ingestLivePunch(store, { device, device_id, pin, name = '', timestamp, verify_mode = 'fingerprint', in_out_mode = 0 }) {
  store.biometric_live_punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const devObj = device || (device_id ? (store.biometric_devices || []).find((d) => d.id === device_id) : null);
  const allEmps = store.employees || [];
  const deviceBranch = String(devObj?.branch || '').trim();
  // Strict branch-scoped matching: a branch biometric device ONLY matches employees in that same branch
  const scopedEmps = deviceBranch
    ? allEmps.filter((e) => String(e.branch || '').trim().toLowerCase() === deviceBranch.toLowerCase())
    : allEmps;
  const match = buildEmployeeMatcher(scopedEmps);
  const { emp, matched_by } = match(pin, name);

  const dt = timestamp ? new Date(String(timestamp).replace(' ', 'T')) : new Date();
  const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const isoTs = validDt.toISOString();
  const dateStr = isoTs.slice(0, 10);
  const timeStr = `${String(validDt.getHours()).padStart(2, '0')}:${String(validDt.getMinutes()).padStart(2, '0')}`;
  const punchBranch = deviceBranch || emp?.branch || 'Tamluk';

  // 3-minute double-tap debounce check (scoped per branch so Tamluk PIN 15 & Contai PIN 15 never collide)
  const debounceMs = 3 * 60 * 1000;
  const dup = store.biometric_live_punches.find(
    (p) =>
      p.pin === String(pin) &&
      String(p.branch || '').trim().toLowerCase() === punchBranch.toLowerCase() &&
      p.date === dateStr &&
      Math.abs(new Date(p.ts).getTime() - validDt.getTime()) <= debounceMs
  );
  if (dup) {
    return { ok: true, debounced: true, punch: dup };
  }

  const shiftRule = getEmployeeShiftRule(emp, store.policies);
  const { punctuality, late_minutes } = classifyPunctuality(timeStr, shiftRule);

  const punch = {
    id: `pun-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    device_id: devObj?.id || device_id || 'MANUAL-SIM',
    branch: punchBranch,
    pin: String(pin),
    employee_id: emp?.id || null,
    employee_code: emp?.code || String(pin),
    employee_name: emp?.name || `Unmapped (${pin})`,
    matched_by,
    ts: isoTs,
    date: dateStr,
    time: timeStr,
    verify_mode,
    in_out_mode: Number(in_out_mode || 0),
    shift_start: shiftRule.shift_start,
    grace_cutoff: shiftRule.grace_cutoff,
    punctuality,
    late_minutes
  };

  store.biometric_live_punches.unshift(punch);
  if (store.biometric_live_punches.length > 50000) store.biometric_live_punches.length = 50000;
  if (devObj) {
    devObj.last_seen_at = isoTs;
    devObj.total_punches = Number(devObj.total_punches || 0) + 1;
  }
  return { ok: true, debounced: false, punch };
}

function getLiveAttendanceBoard(store, targetDate = new Date().toISOString().slice(0, 10)) {
  const punches = (store.biometric_live_punches || []).filter((p) => p.date === targetDate);
  const byEmp = new Map();
  for (const p of punches) {
    const k = p.employee_id || p.pin;
    if (!byEmp.has(k)) byEmp.set(k, []);
    byEmp.get(k).push(p);
  }

  const board = [];
  let onTime = 0, grace = 0, late = 0;
  for (const [, list] of byEmp.entries()) {
    list.sort((a, b) => a.ts.localeCompare(b.ts));
    const first = list[0];
    const last = list[list.length - 1];
    if (first.punctuality === 'on_time') onTime += 1;
    else if (first.punctuality === 'grace') grace += 1;
    else if (first.punctuality === 'late') late += 1;
    board.push({
      employee_id: first.employee_id,
      code: first.employee_code,
      name: first.employee_name,
      branch: first.branch,
      device_id: first.device_id,
      shift_start: first.shift_start,
      first_in: first.time,
      last_out: list.length > 1 ? last.time : '—',
      punch_count: list.length,
      punctuality: first.punctuality,
      late_minutes: first.late_minutes
    });
  }

  return {
    date: targetDate,
    total_punches_today: punches.length,
    staff_checked_in: board.length,
    on_time_count: onTime,
    grace_count: grace,
    late_count: late,
    board: board.sort((a, b) => a.first_in.localeCompare(b.first_in))
  };
}

// ---------- Auto-Detect & Auto-Arrange Biometric Excel / CSV / DAT Importer ----------
const HEADER_HINTS = {
  code: /^(emp.?code|employee.?code|emp.?id|enroll.?id|pin|badge|card.?no|user.?id|staff.?id|code|id)$/i,
  name: /^(emp.?name|employee.?name|full.?name|staff.?name|name)$/i,
  date: /^(att.?date|punch.?date|log.?date|work.?date|date)$/i,
  timestamp: /^(timestamp|date.?time|punch.?time|log.?time|check.?time|datetime|time.?stamp)$/i,
  in_time: /^(in.?time|first.?in|punch.?in|check.?in|in|clock.?in|start.?time)$/i,
  out_time: /^(out.?time|last.?out|punch.?out|check.?out|out|clock.?out|end.?time)$/i,
  time: /^(time|punch)$/i,
  status: /^(status|att.?status|remark|code|duty|presence)$/i,
  device: /^(device|device.?id|machine|terminal|location|branch)$/i
};

function detectHeaderRow(rows) {
  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(20, rows.length);

  for (let i = 0; i < maxScan; i++) {
    const row = rows[i] || [];
    let score = 0;
    let dayCols = 0;
    for (const cell of row) {
      const s = String(cell || '').trim();
      if (!s) continue;
      for (const re of Object.values(HEADER_HINTS)) {
        if (re.test(s)) score += 3;
      }
      if (/^(0?[1-9]|[12]\d|3[01])$/.test(s) || /^(0?[1-9]|[12]\d|3[01])[-\s][A-Za-z]{3}/i.test(s)) {
        dayCols += 1;
      }
    }
    if (dayCols >= 10) score += 20; // Monthly muster-roll matrix header!
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return { headerIndex: bestIdx, score: bestScore };
}

function mapColumns(headerRow) {
  const map = { code: -1, name: -1, date: -1, timestamp: -1, in_time: -1, out_time: -1, time: -1, status: -1, device: -1, dayCols: [] };
  for (let c = 0; c < headerRow.length; c++) {
    const s = String(headerRow[c] || '').trim();
    if (!s) continue;
    for (const [k, re] of Object.entries(HEADER_HINTS)) {
      if (map[k] === -1 && re.test(s)) map[k] = c;
    }
    const dayNumMatch = s.match(/^(0?[1-9]|[12]\d|3[01])(?:\b|[-\s][A-Za-z]{3})/);
    if (dayNumMatch) {
      map.dayCols.push({ col: c, day: Number(dayNumMatch[1]), label: s });
    }
  }
  // Fallback fuzzy match if exact regex missed
  for (let c = 0; c < headerRow.length; c++) {
    const s = String(headerRow[c] || '').toLowerCase();
    if (map.code === -1 && /(code|pin|enroll|emp.*id|badge)/.test(s)) map.code = c;
    else if (map.name === -1 && /name/.test(s)) map.name = c;
    else if (map.in_time === -1 && /\bin\b|check.?in|first.?in/.test(s)) map.in_time = c;
    else if (map.out_time === -1 && /\bout\b|check.?out|last.?out/.test(s)) map.out_time = c;
    else if (map.timestamp === -1 && /date.?time|timestamp/.test(s)) map.timestamp = c;
    else if (map.date === -1 && /date/.test(s)) map.date = c;
    else if (map.time === -1 && /time/.test(s)) map.time = c;
    else if (map.status === -1 && /status|att/.test(s)) map.status = c;
  }
  return map;
}

const MONTH_NAME_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

function detectMonthFromBannerOrFilename(rows = [], filename = '') {
  const candidates = [];
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const line = (rows[i] || []).map((c) => String(c || '').trim()).filter(Boolean).join(' ');
    if (line) candidates.push(line);
  }
  if (filename) candidates.push(String(filename));

  for (const text of candidates) {
    const iso = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
    if (iso) return `${iso[1]}-${String(Number(iso[2])).padStart(2, '0')}`;

    const named = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s\-_,/]+(20\d{2})\b/i);
    if (named) {
      const m = MONTH_NAME_MAP[named[1].toLowerCase()];
      if (m) return `${named[2]}-${String(m).padStart(2, '0')}`;
    }

    const revNamed = text.match(/\b(20\d{2})[\s\-_,/]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i);
    if (revNamed) {
      const m = MONTH_NAME_MAP[revNamed[2].toLowerCase()];
      if (m) return `${revNamed[1]}-${String(m).padStart(2, '0')}`;
    }

    const mmYyyy = text.match(/\b(0?[1-9]|1[0-2])[-/](20\d{2})\b/);
    if (mmYyyy) return `${mmYyyy[2]}-${String(Number(mmYyyy[1])).padStart(2, '0')}`;
  }
  return '';
}

function detectBranchFromBannerOrFilename(rows = [], filename = '', store = null) {
  const knownSet = new Set();
  for (const b of (store?.policies?.branches || [])) {
    const name = typeof b === 'string' ? b : (b?.name || b?.branch || '');
    if (String(name || '').trim()) knownSet.add(String(name).trim());
  }
  for (const e of (store?.employees || [])) {
    if (String(e?.branch || '').trim()) knownSet.add(String(e.branch).trim());
  }
  for (const d of (store?.biometric_devices || [])) {
    if (String(d?.branch || '').trim()) knownSet.add(String(d.branch).trim());
  }
  const known = [...knownSet].sort((a, b) => b.length - a.length);
  if (known.length === 0) return '';

  const candidates = [];
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const line = (rows[i] || []).map((c) => String(c || '').trim()).filter(Boolean).join(' ');
    if (line) candidates.push(line);
  }
  if (filename) candidates.push(String(filename));

  for (const text of candidates) {
    const lower = text.toLowerCase();
    for (const br of known) {
      if (lower.includes(br.toLowerCase())) return br;
    }
  }
  return '';
}

function parseBiometricExcelAuto({ buffer, filename = 'biometric.xlsx', store, targetMonth = '', targetBranch = '', debounceMinutes = 3 }) {
  const parsed = parseSpreadsheetBuffer(buffer, filename);
  if (!parsed.ok) return parsed;

  // Pick the sheet with the most rows
  const sheet = [...parsed.sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
  if (!sheet || sheet.rows.length === 0) {
    return { ok: false, error: 'Uploaded file contains no readable rows.' };
  }

  const rows = sheet.rows;
  const { headerIndex, score } = detectHeaderRow(rows);
  const hasHeader = score >= 3;
  const headerRow = hasHeader ? rows[headerIndex] : [];
  const dataRows = hasHeader ? rows.slice(headerIndex + 1) : rows;
  const colMap = hasHeader ? mapColumns(headerRow) : { code: 0, timestamp: 1, device: 2, dayCols: [] };

  // Detect layout type automatically
  let detectedLayout = 'punch_log';
  if (colMap.dayCols.length >= 10) {
    detectedLayout = 'monthly_matrix';
  } else if (colMap.in_time !== -1 && colMap.out_time !== -1) {
    detectedLayout = 'daily_in_out';
  }

  const detectedMonth = detectMonthFromBannerOrFilename(rows, filename);
  const detectedBranch = detectBranchFromBannerOrFilename(rows, filename, store);
  const effectiveBranch = (targetBranch && targetBranch !== 'AUTO' && targetBranch !== 'ALL') ? String(targetBranch).trim() : detectedBranch;

  const allEmps = store?.employees || [];
  const branchEmps = effectiveBranch
    ? allEmps.filter((e) => String(e.branch || '').trim().toLowerCase() === effectiveBranch.toLowerCase())
    : [];
  const branchMatcher = branchEmps.length > 0 ? buildEmployeeMatcher(branchEmps) : null;
  const allMatcher = buildEmployeeMatcher(allEmps);
  const matchEmployee = (codeRaw, nameRaw) => {
    if (branchMatcher) return branchMatcher(codeRaw, nameRaw);
    return allMatcher(codeRaw, nameRaw);
  };

  const policies = store?.policies || {};
  const latesPerHalfDay = Math.max(1, Number(policies.lates_per_half_day || 3));
  const ymFallback = targetMonth || detectedMonth || new Date().toISOString().slice(0, 7);

  const arrangedDaily = [];
  const anomalies = [];
  const unmatchedKeys = new Set();
  let exactDupes = 0;
  let debouncedCount = 0;
  let rawPunchCount = 0;

  if (detectedLayout === 'monthly_matrix') {
    // Layout 3: Monthly Muster Roll Matrix (Employee x Day 1..31)
    for (const row of dataRows) {
      const codeRaw = String(colMap.code >= 0 ? (row[colMap.code] ?? '') : '').trim();
      const nameRaw = String(colMap.name >= 0 ? (row[colMap.name] ?? '') : '').trim();
      if (!codeRaw && !nameRaw) continue;

      // Skip repeated section headers, department headers, company banners, and footers (e.g. ONtime multi-department exports)
      const joinedLine = row.map((c) => String(c || '').trim()).filter(Boolean).join(' ');
      if (/^(emp\.?\s*code|employee\s*code|s\.?\s*no|sl\.?\s*no|card\s*no|pin|id)$/i.test(codeRaw)) continue;
      if (/^(department|company\s*name|branch|generated\s*by|page\s+\d+|monthly\s+attendance|for\s+the\s+month|printed\s+on|report\s+date|total\b)/i.test(joinedLine)) continue;
      if (/^(department|company|generated|page\s+\d+)/i.test(codeRaw)) continue;

      const { emp, matched_by } = matchEmployee(codeRaw, nameRaw);
      if (!emp) unmatchedKeys.add(codeRaw || nameRaw);
      const shiftRule = getEmployeeShiftRule(emp, policies);

      for (const dc of colMap.dayCols) {
        const cell = String(row[dc.col] || '').trim();
        if (!cell) continue;
        rawPunchCount += 1;
        const dateStr = `${ymFallback}-${String(dc.day).padStart(2, '0')}`;
        const upper = cell.toUpperCase();

        let status = 'present';
        let inTime = '';
        let outTime = '';
        let workedHours = 8.5;
        let punctuality = 'on_time';
        let lateMinutes = 0;

        // Check if cell contains times like "09:42 - 18:30", "09:42\n18:30", or "09:42/18:30"
        const timeMatches = cell.match(/\d{1,2}:\d{2}(?:\s*[AP]M)?/gi);
        if (timeMatches && timeMatches.length >= 1) {
          inTime = normalizeTime(timeMatches[0]);
          outTime = timeMatches.length >= 2 ? normalizeTime(timeMatches[timeMatches.length - 1]) : '';
          const p = classifyPunctuality(inTime, shiftRule);
          punctuality = p.punctuality;
          lateMinutes = p.late_minutes;
          if (!outTime) {
            status = 'missed_punch';
            workedHours = 0;
            anomalies.push({ code: emp?.code || codeRaw, name: emp?.name || nameRaw, date: dateStr, issue: 'Single punch in matrix cell' });
          } else {
            const m1 = timeToMinutes(inTime);
            const m2 = timeToMinutes(outTime);
            workedHours = (m1 !== null && m2 !== null && m2 > m1) ? Math.round(((m2 - m1) / 60) * 100) / 100 : 8;
            status = workedHours < 4.5 ? 'half_day' : 'present';
          }
        } else if (/^(A|AB|ABS|ABSENT|LOP)$/.test(upper)) {
          status = 'absent'; workedHours = 0;
        } else if (/^(HD|HALF|0\.5|P\/2|HL)$/.test(upper)) {
          status = 'half_day'; workedHours = 4;
        } else if (/^(CL|SL|EL|L|LEAVE)$/.test(upper)) {
          status = 'cl'; workedHours = 0;
        } else if (/^(WO(?:-[A-Z0-9]+)?|W\/O|OFF|H|HOL|PH|SUN)$/.test(upper)) {
          status = 'holiday_wo'; workedHours = 0;
        } else if (/^(P|PR|PRESENT|1|OD|WFO|WFH|CO)$/.test(upper)) {
          status = 'present'; workedHours = 8.5;
        } else {
          continue;
        }

        arrangedDaily.push({
          employee_id: emp?.id || null,
          raw_pin: codeRaw,
          raw_name: nameRaw,
          code: emp?.code || codeRaw || nameRaw,
          name: emp?.name || nameRaw || codeRaw,
          branch: emp?.branch || effectiveBranch || 'Unassigned',
          department: emp?.department || '—',
          matched_by,
          date: dateStr,
          shift_start: shiftRule.shift_start,
          in_time: inTime || '—',
          out_time: outTime || '—',
          worked_hours: workedHours,
          punctuality,
          late_minutes: lateMinutes,
          status
        });
      }
    }
  } else if (detectedLayout === 'daily_in_out') {
    // Layout 2: Daily In/Out Sheet
    for (const row of dataRows) {
      const codeRaw = colMap.code >= 0 ? row[colMap.code] : '';
      const nameRaw = colMap.name >= 0 ? row[colMap.name] : '';
      if (!codeRaw && !nameRaw) continue;
      rawPunchCount += 1;

      const { emp, matched_by } = matchEmployee(codeRaw, nameRaw);
      if (!emp) unmatchedKeys.add(codeRaw || nameRaw);
      const shiftRule = getEmployeeShiftRule(emp, policies);

      const dateStr = normalizeDate(colMap.date >= 0 ? row[colMap.date] : '');
      const inTime = normalizeTime(colMap.in_time >= 0 ? row[colMap.in_time] : '');
      const outTime = normalizeTime(colMap.out_time >= 0 ? row[colMap.out_time] : '');
      const stRaw = String(colMap.status >= 0 ? row[colMap.status] : '').trim().toUpperCase();

      if (!dateStr) continue;
      let status = 'present';
      let workedHours = 0;
      let punctuality = 'unknown';
      let lateMinutes = 0;

      if (inTime) {
        const p = classifyPunctuality(inTime, shiftRule);
        punctuality = p.punctuality;
        lateMinutes = p.late_minutes;
      }
      if (/^(A|ABS|ABSENT)$/.test(stRaw) || (!inTime && !outTime && !/^(P|CL|WO|H)$/.test(stRaw))) {
        status = 'absent';
      } else if (/^(CL|SL|EL)$/.test(stRaw)) {
        status = 'cl';
      } else if (/^(WO|H|HOL)$/.test(stRaw)) {
        status = 'holiday_wo';
      } else if (inTime && !outTime) {
        status = 'missed_punch';
        anomalies.push({ code: emp?.code || codeRaw, name: emp?.name || nameRaw, date: dateStr, issue: `Missing Out punch (In: ${inTime})` });
      } else if (inTime && outTime) {
        const m1 = timeToMinutes(inTime);
        const m2 = timeToMinutes(outTime);
        workedHours = (m1 !== null && m2 !== null && m2 > m1) ? Math.round(((m2 - m1) / 60) * 100) / 100 : 0;
        status = workedHours > 0 && workedHours < 4.5 ? 'half_day' : 'present';
      }

      arrangedDaily.push({
        employee_id: emp?.id || null,
        code: emp?.code || codeRaw || nameRaw,
        name: emp?.name || nameRaw || codeRaw,
        branch: emp?.branch || 'Unassigned',
        department: emp?.department || '—',
        matched_by,
        date: dateStr,
        shift_start: shiftRule.shift_start,
        in_time: inTime || '—',
        out_time: outTime || '—',
        worked_hours: workedHours,
        punctuality,
        late_minutes: lateMinutes,
        status
      });
    }
  } else {
    // Layout 1: Raw Punch Log (ZKTeco attlog.dat / CSV / Excel punch dump)
    const rawPunches = [];
    for (const row of dataRows) {
      const codeRaw = colMap.code >= 0 ? row[colMap.code] : row[0];
      const nameRaw = colMap.name >= 0 ? row[colMap.name] : '';
      if (!codeRaw && !nameRaw) continue;

      let dateStr = '';
      let timeStr = '';
      if (colMap.timestamp >= 0 && row[colMap.timestamp]) {
        const rawTs = String(row[colMap.timestamp]).trim();
        const parts = rawTs.split(/[T\s]+/);
        dateStr = normalizeDate(parts[0]);
        timeStr = normalizeTime(parts.slice(1).join(' '));
      } else {
        dateStr = normalizeDate(colMap.date >= 0 ? row[colMap.date] : row[1]);
        timeStr = normalizeTime(colMap.time >= 0 ? row[colMap.time] : (colMap.in_time >= 0 ? row[colMap.in_time] : row[2]));
      }
      if (!dateStr || !timeStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !/^\d{2}:\d{2}$/.test(timeStr)) continue;

      rawPunchCount += 1;
      const epochMs = new Date(`${dateStr}T${timeStr}:00`).getTime();
      if (Number.isNaN(epochMs)) continue;
      rawPunches.push({
        key: String(codeRaw || nameRaw).trim(),
        codeRaw: String(codeRaw || '').trim(),
        nameRaw: String(nameRaw || '').trim(),
        date: dateStr,
        time: timeStr,
        epochMs,
        device: colMap.device >= 0 ? String(row[colMap.device] || 'ZK-01') : 'ZK-01'
      });
    }

    // Deduplicate exact punches
    const seen = new Set();
    const deduped = [];
    for (const p of rawPunches) {
      const dk = `${p.key}|${p.date}|${p.time}|${p.device}`;
      if (seen.has(dk)) { exactDupes += 1; continue; }
      seen.add(dk);
      deduped.push(p);
    }

    // Sort & 3-min double-tap debounce
    deduped.sort((a, b) => a.key.localeCompare(b.key) || a.epochMs - b.epochMs);
    const debounceMs = Math.max(1, Number(debounceMinutes) || 3) * 60 * 1000;
    const clean = [];
    for (const p of deduped) {
      const prev = clean[clean.length - 1];
      if (prev && prev.key === p.key && prev.date === p.date && (p.epochMs - prev.epochMs) <= debounceMs) {
        debouncedCount += 1;
        continue;
      }
      clean.push(p);
    }

    // Group First-In / Last-Out per employee per day
    const byEmpDay = new Map();
    for (const p of clean) {
      const k = `${p.key}|${p.date}`;
      if (!byEmpDay.has(k)) byEmpDay.set(k, []);
      byEmpDay.get(k).push(p);
    }

    for (const [, list] of byEmpDay.entries()) {
      const first = list[0];
      const last = list[list.length - 1];
      const { emp, matched_by } = matchEmployee(first.codeRaw, first.nameRaw);
      if (!emp) unmatchedKeys.add(first.codeRaw || first.nameRaw);
      const shiftRule = getEmployeeShiftRule(emp, policies);
      const single = list.length === 1;
      const workedHours = single ? 0 : Math.round(((last.epochMs - first.epochMs) / 3600000) * 100) / 100;
      const { punctuality, late_minutes } = classifyPunctuality(first.time, shiftRule);

      if (single) {
        anomalies.push({ code: emp?.code || first.codeRaw, name: emp?.name || first.nameRaw, date: first.date, issue: `Single punch at ${first.time}` });
      }

      arrangedDaily.push({
        employee_id: emp?.id || null,
        code: emp?.code || first.codeRaw || first.nameRaw,
        name: emp?.name || first.nameRaw || first.codeRaw,
        branch: emp?.branch || 'Unassigned',
        department: emp?.department || '—',
        matched_by,
        date: first.date,
        shift_start: shiftRule.shift_start,
        in_time: first.time,
        out_time: single ? '—' : last.time,
        worked_hours: workedHours,
        punctuality,
        late_minutes,
        status: single ? 'missed_punch' : (workedHours < 4.5 ? 'half_day' : 'present')
      });
    }
  }

  // Sort arranged daily rows cleanly by Branch -> Employee Name -> Date
  arrangedDaily.sort((a, b) => a.branch.localeCompare(b.branch) || a.name.localeCompare(b.name) || a.date.localeCompare(b.date));

  // Roll up monthly employee summary automatically
  const byEmpRollup = new Map();
  for (const d of arrangedDaily) {
    const k = d.employee_id || d.code;
    if (!byEmpRollup.has(k)) {
      byEmpRollup.set(k, {
        employee_id: d.employee_id,
        code: d.code,
        name: d.name,
        branch: d.branch,
        department: d.department,
        matched_by: d.matched_by,
        present_days: 0,
        half_days: 0,
        cl_days: 0,
        absent_days: 0,
        missed_punches: 0,
        on_time_days: 0,
        grace_days: 0,
        late_count: 0,
        late_deduction_days: 0
      });
    }
    const r = byEmpRollup.get(k);
    if (d.status === 'present') r.present_days += 1;
    else if (d.status === 'half_day') { r.half_days += 1; r.present_days += 0.5; }
    else if (d.status === 'missed_punch') { r.missed_punches += 1; r.present_days += 0.5; }
    else if (d.status === 'cl') r.cl_days += 1;
    else if (d.status === 'absent') r.absent_days += 1;

    if (d.punctuality === 'on_time') r.on_time_days += 1;
    else if (d.punctuality === 'grace') r.grace_days += 1;
    else if (d.punctuality === 'late') r.late_count += 1;
  }

  const employeeSummary = [...byEmpRollup.values()].map((r) => {
    r.late_deduction_days = Math.floor(r.late_count / latesPerHalfDay) * 0.5;
    return r;
  }).sort((a, b) => a.branch.localeCompare(b.branch) || a.name.localeCompare(b.name));

  return {
    ok: true,
    file_format: parsed.format,
    sheet_name: sheet.name,
    detected_layout: detectedLayout,
    detected_month: ymFallback,
    detected_branch: effectiveBranch || '',
    header_row_index: hasHeader ? headerIndex + 1 : 0,
    stats: {
      raw_records: rawPunchCount,
      exact_duplicates_removed: exactDupes,
      double_taps_debounced: debouncedCount,
      arranged_employee_days: arrangedDaily.length,
      matched_employees: employeeSummary.filter((e) => e.employee_id).length,
      unmatched_employees: unmatchedKeys.size,
      on_time_punches: arrangedDaily.filter((d) => d.punctuality === 'on_time').length,
      grace_punches: arrangedDaily.filter((d) => d.punctuality === 'grace').length,
      late_punches: arrangedDaily.filter((d) => d.punctuality === 'late').length,
      missed_punch_anomalies: anomalies.length
    },
    employee_summary: employeeSummary,
    daily_summary: arrangedDaily.slice(0, 300),
    all_daily_summary: arrangedDaily,
    anomalies: anomalies.slice(0, 100),
    unmatched_list: [...unmatchedKeys]
  };
}

// ---------- Generate Sample Biometric Excel (.xlsx) ----------
function generateSampleBiometricXlsx(store, ym = new Date().toISOString().slice(0, 7)) {
  const emps = (store?.employees || []).filter((e) => e.status === 'active').slice(0, 4);
  const sampleEmps = emps.length > 0 ? emps : [
    { code: 'CNT-001', name: 'Sample Staff 1', branch: 'Contai' },
    { code: 'TML-001', name: 'Sample Staff 2', branch: 'Tamluk' }
  ];

  // Sheet 1: Daily In/Out (with a realistic company banner on row 1 to demonstrate auto-detection!)
  const dailyRows = [
    ['Biometric Attendance Report — Auto-Detect Sample', `Month: ${ym}`, '', '', '', ''],
    ['Emp Code', 'Employee Name', 'Date', 'In Time', 'Out Time', 'Device ID'],
    [sampleEmps[0].code, sampleEmps[0].name, `${ym}-02`, '09:35', '18:35', 'ZK-MAIN-01'],
    [sampleEmps[0].code, sampleEmps[0].name, `${ym}-03`, '09:48', '18:40', 'ZK-MAIN-01'],
    [sampleEmps[0].code, sampleEmps[0].name, `${ym}-04`, '10:15', '18:30', 'ZK-MAIN-01']
  ];
  if (sampleEmps[1]) {
    dailyRows.push(
      [sampleEmps[1].code, sampleEmps[1].name, `${ym}-02`, '09:38', '18:45', 'ESSL-02'],
      [sampleEmps[1].code, sampleEmps[1].name, `${ym}-03`, '10:22', '', 'ESSL-02']
    );
  }

  // Sheet 2: Setup Guide
  const guideRows = [
    ['Supported Biometric Excel Layouts', 'How Auto-Arrange Works'],
    ['1. Daily In/Out Excel (.xlsx / .xls / .csv)', 'Needs Emp Code (or Name), Date, In Time, Out Time. Skips top title banners automatically.'],
    ['2. Raw Punch Log (ZKTeco attlog.dat / BioTime)', 'Needs Emp Code/PIN + Timestamp (or Date & Time). Auto-deduplicates & debounces 3-min double taps.'],
    ['3. Monthly Muster Roll Matrix (Day 1..31)', 'Needs Emp Code/Name + columns 1..31 with P, A, HD, CL, WO, or In/Out times.'],
    ['4. Real-Time Secure Biometric Push', 'Register a device in Biometric Setup tab and point ADMS/Webhook to POST /api/biometric/push with X-Device-Token.']
  ];

  return writeXlsxBuffer([
    { name: 'Biometric_Attendance', rows: dailyRows },
    { name: 'Setup_Guide', rows: guideRows }
  ]);
}


// ============================================================================
// Dedicated Biometric Hub — Punch CRUD, Daily Cell Remarks, AI Audit,
// Multi-Format Export (XLSX/CSV/JSON) & Attendance Management Module Sync
// ============================================================================

const { recalcRecord } = require('./payroll_math');

function safeCsvCell(val) {
  const s = String(val ?? '');
  const guarded = /^[=+\-@]/.test(s) ? "'" + s : s;
  return '"' + guarded.replace(/"/g, '""') + '"';
}

function getDaysInMonth(ym) {
  const m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return 31;
  return new Date(Number(m[1]), Number(m[2]), 0).getDate();
}

function ensureDailyRemarksStore(store, ym) {
  store.biometric_daily_remarks = (store.biometric_daily_remarks && typeof store.biometric_daily_remarks === 'object')
    ? store.biometric_daily_remarks
    : {};
  if (ym) {
    store.biometric_daily_remarks[ym] = (store.biometric_daily_remarks[ym] && typeof store.biometric_daily_remarks[ym] === 'object')
      ? store.biometric_daily_remarks[ym]
      : {};
  }
  return store.biometric_daily_remarks;
}

function listManagedPunches(store, { month = '', date = '', employeeId = '', deviceId = '', search = '', limit = 500 } = {}) {
  const punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const devMap = new Map((store.biometric_devices || []).map((d) => [d.id, d.name]));
  const empMap = new Map((store.employees || []).map((e) => [e.id, e]));
  const remarksRoot = store.biometric_daily_remarks || {};
  const q = String(search || '').trim().toLowerCase();

  const out = [];
  for (const p of punches) {
    const pDate = String(p.date || (p.ts || '').slice(0, 10));
    if (month && !pDate.startsWith(month)) continue;
    if (date && pDate !== date) continue;
    if (employeeId && p.employee_id !== employeeId) continue;
    if (deviceId && p.device_id !== deviceId) continue;

    const emp = p.employee_id ? empMap.get(p.employee_id) : null;
    const empName = emp ? emp.name : (p.employee_name || `Unmapped (${p.pin})`);
    const empCode = emp ? emp.code : (p.employee_code || p.pin);
    const devName = devMap.get(p.device_id) || (p.device_id === 'MANUAL-ENTRY' ? 'Manual Entry' : p.device_id || 'Device');
    const ym = pDate.slice(0, 7);
    const cellRemark = (p.employee_id && remarksRoot[ym]?.[p.employee_id]?.[pDate]?.remark) || '';

    if (q) {
      const hay = `${empName} ${empCode} ${p.pin} ${devName} ${p.remark || ''} ${cellRemark} ${pDate}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    out.push({
      ...p,
      date: pDate,
      employee_name: empName,
      employee_code: empCode,
      mapped: Boolean(emp || p.employee_id),
      device_name: devName,
      source: p.source || (p.device_id === 'MANUAL-ENTRY' ? 'manual' : 'device'),
      remark: p.remark || '',
      daily_remark: cellRemark
    });
    if (out.length >= limit) break;
  }
  return out;
}

function addManualPunch(store, { employee_id = '', pin = '', device_id = 'MANUAL-ENTRY', timestamp = '', in_out_mode = 0, verify_mode = 'manual_hr', remark = '', actor = 'admin' } = {}) {
  store.biometric_live_punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const emps = store.employees || [];
  let emp = employee_id ? emps.find((e) => e.id === employee_id) : null;
  let resolvedPin = String(pin || '').trim();
  if (!emp && resolvedPin) {
    const match = buildEmployeeMatcher(emps);
    emp = match(resolvedPin, '').emp;
  }
  if (emp && !resolvedPin) {
    resolvedPin = String(emp.biometric_pin || emp.code || emp.id);
  }
  if (!resolvedPin) {
    throw new Error('Employee or Biometric PIN is required to add a manual punch.');
  }

  const dt = timestamp ? new Date(String(timestamp).replace(' ', 'T')) : new Date();
  if (Number.isNaN(dt.getTime())) {
    throw new Error('Invalid punch timestamp. Use YYYY-MM-DD HH:MM or ISO date format.');
  }
  const isoTs = dt.toISOString();
  const dateStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

  const shiftRule = getEmployeeShiftRule(emp, store.policies);
  const { punctuality, late_minutes } = classifyPunctuality(timeStr, shiftRule);
  const dev = (store.biometric_devices || []).find((d) => d.id === device_id) || null;
  const cleanRemark = String(remark || '').trim().slice(0, 240);

  const punch = {
    id: `pun-man-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    device_id: dev ? dev.id : 'MANUAL-ENTRY',
    branch: emp?.branch || dev?.branch || 'Tamluk',
    pin: resolvedPin,
    employee_id: emp?.id || null,
    employee_code: emp?.code || resolvedPin,
    employee_name: emp?.name || `Unmapped (${resolvedPin})`,
    matched_by: emp ? 'manual_select' : 'unmapped',
    ts: isoTs,
    date: dateStr,
    time: timeStr,
    verify_mode: verify_mode || 'manual_hr',
    in_out_mode: Number(in_out_mode || 0),
    shift_start: shiftRule.shift_start,
    grace_cutoff: shiftRule.grace_cutoff,
    punctuality,
    late_minutes,
    source: 'manual',
    remark: cleanRemark,
    created_by: actor,
    updated_at: new Date().toISOString()
  };

  store.biometric_live_punches.unshift(punch);
  if (store.biometric_live_punches.length > 5000) store.biometric_live_punches.length = 5000;

  // If a remark was supplied and employee is mapped, also save to daily cell remarks if cell has no remark yet
  if (cleanRemark && emp?.id) {
    const ym = dateStr.slice(0, 7);
    const remarksRoot = ensureDailyRemarksStore(store, ym);
    remarksRoot[ym][emp.id] = remarksRoot[ym][emp.id] || {};
    if (!remarksRoot[ym][emp.id][dateStr]?.remark) {
      remarksRoot[ym][emp.id][dateStr] = {
        remark: cleanRemark,
        status_override: remarksRoot[ym][emp.id][dateStr]?.status_override || '',
        updated_at: new Date().toISOString(),
        updated_by: actor
      };
    }
  }

  return { ok: true, punch };
}

function editManagedPunch(store, punchId, patch = {}, actor = 'admin') {
  const list = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const p = list.find((item) => item.id === punchId);
  if (!p) return { ok: false, error: 'Punch record not found' };

  if (patch.employee_id !== undefined) {
    const emp = (store.employees || []).find((e) => e.id === patch.employee_id) || null;
    if (emp) {
      p.employee_id = emp.id;
      p.employee_code = emp.code;
      p.employee_name = emp.name;
      p.branch = emp.branch || p.branch;
      if (!patch.pin) p.pin = String(emp.biometric_pin || emp.code || p.pin);
      p.matched_by = 'manual_edit';
    }
  }
  if (patch.pin !== undefined && String(patch.pin).trim()) {
    p.pin = String(patch.pin).trim();
  }
  if (patch.timestamp !== undefined && String(patch.timestamp).trim()) {
    const dt = new Date(String(patch.timestamp).replace(' ', 'T'));
    if (Number.isNaN(dt.getTime())) return { ok: false, error: 'Invalid timestamp format' };
    p.ts = dt.toISOString();
    p.date = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    p.time = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  }
  if (patch.in_out_mode !== undefined) {
    p.in_out_mode = Number(patch.in_out_mode || 0);
  }
  if (patch.remark !== undefined) {
    p.remark = String(patch.remark || '').trim().slice(0, 240);
  }

  const emp = p.employee_id ? (store.employees || []).find((e) => e.id === p.employee_id) : null;
  const shiftRule = getEmployeeShiftRule(emp, store.policies);
  const { punctuality, late_minutes } = classifyPunctuality(p.time, shiftRule);
  p.shift_start = shiftRule.shift_start;
  p.grace_cutoff = shiftRule.grace_cutoff;
  p.punctuality = punctuality;
  p.late_minutes = late_minutes;
  p.edited = true;
  p.source = p.source === 'manual' ? 'manual' : 'edited';
  p.updated_at = new Date().toISOString();
  p.updated_by = actor;

  return { ok: true, punch: p };
}

function deleteManagedPunch(store, punchId) {
  const list = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const before = list.length;
  store.biometric_live_punches = list.filter((item) => item.id !== punchId);
  if (store.biometric_live_punches.length === before) {
    return { ok: false, error: 'Punch record not found' };
  }
  return { ok: true, deleted_id: punchId };
}

function saveDailyCellRemark(store, { month = '', employee_id = '', date = '', remark = '', status_override = '', actor = 'admin' } = {}) {
  const cleanDate = String(date || '').trim();
  const ym = String(month || cleanDate.slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(ym) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Valid month (YYYY-MM) and date (YYYY-MM-DD) are required.');
  }
  if (!employee_id) {
    throw new Error('employee_id is required to save a daily remark.');
  }
  const allowedStatus = new Set(['', 'P', 'HD', 'A', 'L', 'WO', 'H']);
  const st = String(status_override || '').trim().toUpperCase();
  if (!allowedStatus.has(st)) {
    throw new Error('Invalid status_override. Allowed: Auto (blank), P, HD, A, L, WO, H.');
  }

  const remarksRoot = ensureDailyRemarksStore(store, ym);
  remarksRoot[ym][employee_id] = remarksRoot[ym][employee_id] || {};
  const cleanRemark = String(remark || '').trim().slice(0, 300);

  if (!cleanRemark && !st) {
    delete remarksRoot[ym][employee_id][cleanDate];
  } else {
    remarksRoot[ym][employee_id][cleanDate] = {
      remark: cleanRemark,
      status_override: st,
      updated_at: new Date().toISOString(),
      updated_by: actor
    };
  }

  return {
    ok: true,
    month: ym,
    employee_id,
    date: cleanDate,
    entry: remarksRoot[ym][employee_id][cleanDate] || null
  };
}

function getDailyRemarksGrid(store, month) {
  const ym = String(month || new Date().toISOString().slice(0, 7));
  const totalDays = getDaysInMonth(ym);
  const emps = (store.employees || []).filter((e) => !e.inactive && e.status !== 'exited');
  const punches = (store.biometric_live_punches || []).filter((p) => String(p.date || '').startsWith(ym));
  const remarksForMonth = (store.biometric_daily_remarks && store.biometric_daily_remarks[ym]) || {};

  // Group punches by employee_id -> date
  const punchIndex = new Map();
  for (const p of punches) {
    if (!p.employee_id) continue;
    const key = `${p.employee_id}|${p.date}`;
    if (!punchIndex.has(key)) punchIndex.set(key, []);
    punchIndex.get(key).push(p);
  }

  let totalRemarks = 0;
  let totalSinglePunchDays = 0;

  const rows = emps.map((emp) => {
    const empRemarks = remarksForMonth[emp.id] || {};
    const shiftRule = getEmployeeShiftRule(emp, store.policies);
    const cells = {};
    let presentDays = 0;
    let lateCount = 0;
    let remarkCount = 0;
    let singlePunchDays = 0;

    for (let d = 1; d <= totalDays; d += 1) {
      const dateStr = `${ym}-${String(d).padStart(2, '0')}`;
      const dayPunches = (punchIndex.get(`${emp.id}|${dateStr}`) || []).slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
      const cellMeta = empRemarks[dateStr] || null;
      const remark = cellMeta?.remark || '';
      const statusOverride = cellMeta?.status_override || '';
      if (remark) {
        remarkCount += 1;
        totalRemarks += 1;
      }

      const firstIn = dayPunches[0]?.time || '';
      const lastOut = dayPunches.length > 1 ? dayPunches[dayPunches.length - 1].time : '';
      const hasManual = dayPunches.some((p) => p.source === 'manual' || p.edited);
      const isLate = firstIn ? classifyPunctuality(firstIn, shiftRule).punctuality === 'late' : false;

      let code = '';
      if (statusOverride) {
        code = statusOverride;
      } else if (dayPunches.length > 0) {
        code = isLate ? 'L' : 'P';
      }

      if (dayPunches.length === 1 && !statusOverride) {
        singlePunchDays += 1;
        totalSinglePunchDays += 1;
      }

      if (code === 'P' || code === 'L') presentDays += 1;
      else if (code === 'HD') presentDays += 0.5;
      if (isLate && code !== 'A' && code !== 'L' ? false : isLate && code !== 'A') {
        if (dayPunches.length > 0 && isLate) lateCount += 1;
      }

      cells[d] = {
        day: d,
        date: dateStr,
        code,
        status_override: statusOverride,
        first_in: firstIn,
        last_out: lastOut,
        punch_count: dayPunches.length,
        has_manual: hasManual,
        is_late: isLate,
        remark
      };
    }

    return {
      employee_id: emp.id,
      code: emp.code,
      name: emp.name,
      branch: emp.branch || 'Tamluk',
      biometric_pin: emp.biometric_pin || emp.code,
      present_days: presentDays,
      late_count: lateCount,
      remark_count: remarkCount,
      single_punch_days: singlePunchDays,
      cells
    };
  });

  return {
    month: ym,
    total_days: totalDays,
    employees_count: rows.length,
    total_remarks: totalRemarks,
    total_single_punch_days: totalSinglePunchDays,
    rows
  };
}

function buildAttendanceSyncPreview(store, month) {
  const ym = String(month || new Date().toISOString().slice(0, 7));
  const grid = getDailyRemarksGrid(store, ym);
  const mobj = store.payroll_months?.[ym] || null;
  const locked = Boolean(mobj && (mobj.status === 'locked' || mobj.status === 'paid'));
  const recMap = new Map((mobj?.records || []).map((r) => [r.employee_id, r]));

  const items = grid.rows.map((row) => {
    const rec = recMap.get(row.employee_id) || null;
    const currentPresent = rec ? Number(rec.present_from_system || 0) : null;
    const currentLate = rec ? Number(rec.late_count || 0) : null;
    const hasBioData = row.present_days > 0 || row.remark_count > 0;
    const deltaPresent = (rec && hasBioData) ? Math.round((row.present_days - currentPresent) * 100) / 100 : 0;
    const deltaLate = (rec && hasBioData) ? (row.late_count - currentLate) : 0;
    return {
      employee_id: row.employee_id,
      code: row.code,
      name: row.name,
      branch: row.branch,
      in_payroll_month: Boolean(rec),
      has_bio_data: hasBioData,
      current_present: currentPresent,
      bio_present: row.present_days,
      delta_present: deltaPresent,
      current_late: currentLate,
      bio_late: row.late_count,
      delta_late: deltaLate,
      remark_count: row.remark_count,
      single_punch_days: row.single_punch_days,
      needs_sync: Boolean(rec && hasBioData && (deltaPresent !== 0 || deltaLate !== 0 || row.remark_count > 0))
    };
  });

  return {
    month: ym,
    month_exists: Boolean(mobj),
    month_status: mobj?.status || 'missing',
    locked,
    total_employees: items.length,
    employees_with_bio_data: items.filter((i) => i.has_bio_data).length,
    employees_needing_sync: items.filter((i) => i.needs_sync).length,
    items
  };
}

function syncBiometricToAttendance(store, { month = '', employee_ids = null, only_with_bio_data = true, actor = 'admin' } = {}) {
  const ym = String(month || new Date().toISOString().slice(0, 7));
  const mobj = store.payroll_months?.[ym];
  if (!mobj) {
    return { ok: false, status: 404, error: `Payroll & Attendance month ${ym} does not exist yet. Open Attendance & Leaves for ${ym} first.` };
  }
  if (mobj.status === 'locked' || mobj.status === 'paid') {
    return { ok: false, status: 409, error: `Cannot sync biometric data to ${mobj.status.toUpperCase()} month ${ym}.` };
  }

  const grid = getDailyRemarksGrid(store, ym);
  const empFilter = Array.isArray(employee_ids) && employee_ids.length > 0 ? new Set(employee_ids) : null;
  const empById = new Map((store.employees || []).map((e) => [e.id, e]));
  const recById = new Map((mobj.records || []).map((r) => [r.employee_id, r]));
  const syncedAt = new Date().toISOString();

  let syncedCount = 0;
  let remarksSynced = 0;

  for (const row of grid.rows) {
    if (empFilter && !empFilter.has(row.employee_id)) continue;
    if (only_with_bio_data && row.present_days === 0 && row.remark_count === 0) continue;
    const rec = recById.get(row.employee_id);
    const emp = empById.get(row.employee_id);
    if (!rec) continue;

    if (row.present_days > 0) {
      rec.present_from_system = row.present_days;
      rec.late_count = row.late_count;
    }

    // Carry over daily cell remarks onto the Attendance record
    const dailyRemarksObj = {};
    for (const cell of Object.values(row.cells)) {
      if (cell.remark || cell.status_override) {
        dailyRemarksObj[cell.date] = {
          remark: cell.remark,
          status_override: cell.status_override,
          code: cell.code
        };
        remarksSynced += 1;
      }
    }
    rec.biometric_daily_remarks = dailyRemarksObj;
    rec.biometric_synced_at = syncedAt;
    rec.biometric_synced_by = actor;

    if (emp) {
      recalcRecord(rec, mobj, emp, store.policies, true);
    }
    syncedCount += 1;
  }

  mobj.last_biometric_sync_at = syncedAt;
  mobj.last_biometric_sync_by = actor;

  return {
    ok: true,
    month: ym,
    synced_employees: syncedCount,
    remarks_synced: remarksSynced,
    synced_at: syncedAt
  };
}

function runBiometricAiAudit(store, { month = '' } = {}) {
  const ym = String(month || new Date().toISOString().slice(0, 7));
  const devices = store.biometric_devices || [];
  const unmapped = getUnmappedLivePins(store, 50);
  const grid = getDailyRemarksGrid(store, ym);
  const syncPreview = buildAttendanceSyncPreview(store, ym);
  const punchesInMonth = (store.biometric_live_punches || []).filter((p) => String(p.date || '').startsWith(ym));

  const issues = [];
  let penalty = 0;

  // 1. Offline / unreachable devices
  const offlineDevs = devices.filter((d) => d.active && d.last_ping_ok === false);
  if (offlineDevs.length > 0) {
    penalty += Math.min(20, offlineDevs.length * 10);
    issues.push({
      id: 'bio-offline-devices',
      severity: 'error',
      category: 'Hardware',
      title: `${offlineDevs.length} active biometric terminal(s) offline`,
      detail: offlineDevs.map((d) => `${d.name} (${d.ip || d.serial_number})`).join(', '),
      recommendation: 'Check Wi-Fi/LAN cable on the terminal and click Ping or Download Punches.'
    });
  }

  // 2. Unmapped machine PINs
  if (unmapped.length > 0) {
    penalty += Math.min(25, unmapped.length * 8);
    issues.push({
      id: 'bio-unmapped-pins',
      severity: 'warning',
      category: 'PIN Mapping',
      title: `${unmapped.length} machine PIN(s) not mapped to any employee`,
      detail: `Unmapped PINs: ${unmapped.slice(0, 8).map((u) => u.pin).join(', ')}`,
      recommendation: 'Open Employee PIN Mapper to link these machine PINs so punches sync to Attendance & Payroll.'
    });
  }

  // 3. Single-punch / missing check-out days
  if (grid.total_single_punch_days > 0) {
    penalty += Math.min(18, grid.total_single_punch_days * 3);
    const affected = grid.rows.filter((r) => r.single_punch_days > 0).slice(0, 5);
    issues.push({
      id: 'bio-single-punch-days',
      severity: 'warning',
      category: 'Missed Punch',
      title: `${grid.total_single_punch_days} single-punch day(s) missing Check-Out in ${ym}`,
      detail: affected.map((r) => `${r.name} (${r.single_punch_days}d)`).join(', '),
      recommendation: 'Open Daily Matrix & Cell Remarks to add a manual Check-Out punch or daily remark.'
    });
  }

  // 4. Attendance-vs-Biometric drift
  if (syncPreview.employees_needing_sync > 0) {
    penalty += Math.min(20, syncPreview.employees_needing_sync * 4);
    issues.push({
      id: 'bio-attendance-drift',
      severity: 'warning',
      category: 'Attendance Sync',
      title: `${syncPreview.employees_needing_sync} employee(s) have unsynced biometric attendance in ${ym}`,
      detail: `Biometric punches or daily remarks differ from Attendance Management records for ${ym}.`,
      recommendation: 'Click "Sync to Attendance Management" below to update Present Days, Lates & Daily Remarks.'
    });
  }

  // 5. Chronic late arrivals
  const lateThreshold = Number(store.policies?.lates_per_half_day || 3);
  const chronicLates = grid.rows.filter((r) => r.late_count >= lateThreshold);
  if (chronicLates.length > 0) {
    penalty += Math.min(12, chronicLates.length * 3);
    issues.push({
      id: 'bio-chronic-lates',
      severity: 'info',
      category: 'Punctuality',
      title: `${chronicLates.length} employee(s) reached ${lateThreshold}+ late arrivals in ${ym}`,
      detail: chronicLates.slice(0, 5).map((r) => `${r.name} (${r.late_count} lates)`).join(', '),
      recommendation: 'Review Daily Remarks or apply late deduction rules during Attendance Sync.'
    });
  }

  const score = Math.max(0, 100 - penalty);
  const status = score >= 90 ? 'HEALTHY' : score >= 70 ? 'ATTENTION' : 'ACTION_REQUIRED';

  return {
    ok: true,
    month: ym,
    checked_at: new Date().toISOString(),
    score,
    status,
    metrics: {
      devices_total: devices.length,
      devices_online: devices.filter((d) => d.last_ping_ok === true).length,
      punches_in_month: punchesInMonth.length,
      unmapped_pins: unmapped.length,
      single_punch_days: grid.total_single_punch_days,
      daily_remarks: grid.total_remarks,
      employees_needing_sync: syncPreview.employees_needing_sync
    },
    issues
  };
}

function exportBiometricPunches(store, { month = '', format = 'xlsx' } = {}) {
  const ym = String(month || new Date().toISOString().slice(0, 7));
  const punches = listManagedPunches(store, { month: ym, limit: 5000 });
  const grid = getDailyRemarksGrid(store, ym);
  const fmt = String(format || 'xlsx').toLowerCase();

  if (fmt === 'json') {
    const payload = JSON.stringify({
      software: 'Simple HR v3.7 Final Build',
      month: ym,
      exported_at: new Date().toISOString(),
      punches_count: punches.length,
      punches,
      daily_summary: grid.rows.map((r) => ({
        employee_code: r.code,
        employee_name: r.name,
        branch: r.branch,
        present_days: r.present_days,
        late_count: r.late_count,
        remark_count: r.remark_count,
        single_punch_days: r.single_punch_days
      }))
    }, null, 2);
    return {
      filename: `Biometric_Punches_${ym}.json`,
      contentType: 'application/json; charset=utf-8',
      buffer: Buffer.from(payload, 'utf8')
    };
  }

  if (fmt === 'csv') {
    const header = ['Date', 'Time', 'Emp Code', 'Employee Name', 'Machine PIN', 'Branch', 'Device', 'Mode', 'Source', 'Punctuality', 'Late (Min)', 'Punch Remark', 'Daily Cell Remark'];
    const lines = [header.map(safeCsvCell).join(',')];
    for (const p of punches) {
      lines.push([
        p.date,
        p.time,
        p.employee_code,
        p.employee_name,
        p.pin,
        p.branch,
        p.device_name,
        Number(p.in_out_mode) === 1 ? 'Check-Out' : 'Check-In',
        p.source,
        p.punctuality,
        p.late_minutes || 0,
        p.remark || '',
        p.daily_remark || ''
      ].map(safeCsvCell).join(','));
    }
    return {
      filename: `Biometric_Punches_${ym}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from('\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8')
    };
  }

  // Default: Excel (.xlsx) with 2 clean sheets
  const punchRows = [
    ['Date', 'Time', 'Emp Code', 'Employee Name', 'Machine PIN', 'Branch', 'Device', 'Mode', 'Source', 'Punctuality', 'Late (Min)', 'Punch Remark', 'Daily Cell Remark']
  ];
  for (const p of punches) {
    punchRows.push([
      p.date,
      p.time,
      p.employee_code,
      p.employee_name,
      p.pin,
      p.branch,
      p.device_name,
      Number(p.in_out_mode) === 1 ? 'Check-Out' : 'Check-In',
      p.source,
      p.punctuality,
      Number(p.late_minutes || 0),
      p.remark || '',
      p.daily_remark || ''
    ]);
  }

  const summaryRows = [
    ['Emp Code', 'Employee Name', 'Branch', 'Biometric PIN', 'Present Days', 'Late Count', 'Single-Punch Days', 'Daily Remarks Count']
  ];
  for (const r of grid.rows) {
    summaryRows.push([
      r.code,
      r.name,
      r.branch,
      r.biometric_pin,
      r.present_days,
      r.late_count,
      r.single_punch_days,
      r.remark_count
    ]);
  }

  return {
    filename: `Biometric_Punches_${ym}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: writeXlsxBuffer([
      { name: 'Punch_Logs', rows: punchRows },
      { name: 'Monthly_Summary', rows: summaryRows }
    ])
  };
}

function formatMinutesHHMM(totalMins) {
  const m = Math.max(0, Math.round(Number(totalMins) || 0));
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function getWeekdayShort(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
}

function buildFirstInLastOutSummary(
  store,
  { mode = 'monthwise', month = '', date = '', fromDate = '', toDate = '', branch = '', employeeId = '', pin = '', deviceId = '', search = '' } = {}
) {
  const punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const devMap = new Map((store.biometric_devices || []).map((d) => [d.id, d.name]));
  const empMap = new Map((store.employees || []).map((e) => [e.id, e]));
  const remarksRoot = store.biometric_daily_remarks || {};

  const normMode = ['daywise', 'datewise', 'monthwise', 'all'].includes(String(mode || '').toLowerCase())
    ? String(mode).toLowerCase()
    : 'monthwise';
  const todayStr = new Date().toISOString().slice(0, 10);
  const activeMonth = month || todayStr.slice(0, 7);
  const targetDate = date || todayStr;
  const startDate = fromDate || `${activeMonth}-01`;
  const endDate = toDate || todayStr;
  const normBranch = String(branch || '').trim().toLowerCase();
  const normPin = String(pin || '').trim().toUpperCase();
  const q = String(search || '').trim().toLowerCase();

  const groups = new Map();
  const availableMonths = new Set();

  for (const p of punches) {
    const pDate = String(p.date || (p.ts || '').slice(0, 10));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pDate)) continue;
    availableMonths.add(pDate.slice(0, 7));

    if (normMode === 'daywise' && pDate !== targetDate) continue;
    if (normMode === 'monthwise' && !pDate.startsWith(activeMonth)) continue;
    if (normMode === 'datewise') {
      if (startDate && pDate < startDate) continue;
      if (endDate && pDate > endDate) continue;
    }

    const emp = p.employee_id ? empMap.get(p.employee_id) : null;
    const pBranch = String(emp?.branch || p.branch || '').trim();
    if (normBranch && normBranch !== 'all' && pBranch.toLowerCase() !== normBranch) continue;
    if (employeeId && p.employee_id !== employeeId) continue;
    if (normPin && String(p.pin || '').trim().toUpperCase() !== normPin) continue;
    if (deviceId && p.device_id !== deviceId) continue;

    const empName = emp ? emp.name : (p.employee_name || `Unmapped (${p.pin})`);
    const empCode = emp ? emp.code : (p.employee_code || p.pin);
    const dept = emp ? (emp.department || '') : '';
    const devName = devMap.get(p.device_id) || (p.device_id === 'MANUAL-ENTRY' ? 'Manual Entry' : p.device_id || 'Device');
    const ym = pDate.slice(0, 7);
    const cellRemark = (p.employee_id && remarksRoot[ym]?.[p.employee_id]?.[pDate]?.remark) || '';

    if (q) {
      const hay = `${empName} ${empCode} ${p.pin} ${pBranch} ${dept} ${devName} ${pDate} ${p.remark || ''} ${cellRemark}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const entityKey = p.employee_id ? `emp:${p.employee_id}` : `pin:${pBranch.toLowerCase()}|${String(p.pin || '').toUpperCase()}`;
    const groupKey = `${entityKey}::${pDate}`;

    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        date: pDate,
        day_name: getWeekdayShort(pDate),
        month: ym,
        employee_id: emp ? emp.id : (p.employee_id || null),
        employee_code: empCode,
        employee_name: empName,
        branch: pBranch || '—',
        department: dept || '—',
        pin: String(p.pin || ''),
        mapped: Boolean(emp || p.employee_id),
        empObj: emp,
        daily_remark: cellRemark,
        punches: []
      });
    }
    const g = groups.get(groupKey);
    const timeStr = String(p.time || (p.ts ? String(p.ts).slice(11, 16) : '') || '00:00').slice(0, 5);
    g.punches.push({
      id: p.id,
      time: timeStr,
      ts: p.ts || `${pDate}T${timeStr}:00`,
      in_out_mode: Number(p.in_out_mode || 0),
      verify_mode: p.verify_mode || 'biometric',
      device_id: p.device_id || '',
      device_name: devName,
      remark: p.remark || '',
      manual: Boolean(p.manual || p.device_id === 'MANUAL-ENTRY')
    });
  }

  const rows = [];
  const monthRollupMap = new Map();
  const uniqueEmpKeys = new Set();
  const uniqueDates = new Set();
  let totalPunches = 0;
  let onTimeCount = 0;
  let lateCount = 0;
  let singlePunchCount = 0;
  let totalWorkMinutes = 0;
  let workDaysWithOut = 0;

  for (const g of groups.values()) {
    g.punches.sort((a, b) => String(a.time).localeCompare(String(b.time)) || String(a.ts).localeCompare(String(b.ts)));
    const firstPunch = g.punches[0];
    const lastPunch = g.punches.length > 1 ? g.punches[g.punches.length - 1] : null;
    const firstIn = firstPunch ? firstPunch.time : '';
    const lastOut = lastPunch ? lastPunch.time : '';
    const singlePunch = g.punches.length === 1;

    const inMin = timeToMinutes(firstIn);
    const outMin = lastOut ? timeToMinutes(lastOut) : null;
    const durationMins = (inMin != null && outMin != null && outMin >= inMin) ? (outMin - inMin) : 0;

    const shiftRule = getEmployeeShiftRule(g.empObj, store.policies);
    const { punctuality, late_minutes } = classifyPunctuality(firstIn, shiftRule);
    const devNames = [...new Set(g.punches.map((x) => x.device_name).filter(Boolean))];
    const punchRemarks = [...new Set(g.punches.map((x) => x.remark).filter(Boolean))];
    const combinedRemark = g.daily_remark || punchRemarks.join('; ');

    totalPunches += g.punches.length;
    uniqueDates.add(g.date);
    uniqueEmpKeys.add(g.employee_id || `${g.branch}|${g.pin}`);
    if (punctuality === 'late') lateCount += 1;
    else onTimeCount += 1;
    if (singlePunch) singlePunchCount += 1;
    if (!singlePunch && durationMins > 0) {
      totalWorkMinutes += durationMins;
      workDaysWithOut += 1;
    }

    if (!monthRollupMap.has(g.month)) {
      monthRollupMap.set(g.month, {
        month: g.month,
        days_count: 0,
        employees_set: new Set(),
        total_punches: 0,
        late_count: 0,
        single_punch_count: 0,
        total_work_minutes: 0
      });
    }
    const mr = monthRollupMap.get(g.month);
    mr.days_count += 1;
    mr.employees_set.add(g.employee_id || `${g.branch}|${g.pin}`);
    mr.total_punches += g.punches.length;
    if (punctuality === 'late') mr.late_count += 1;
    if (singlePunch) mr.single_punch_count += 1;
    mr.total_work_minutes += durationMins;

    rows.push({
      date: g.date,
      day_name: g.day_name,
      month: g.month,
      employee_id: g.employee_id,
      employee_code: g.employee_code,
      employee_name: g.employee_name,
      branch: g.branch,
      department: g.department,
      pin: g.pin,
      mapped: g.mapped,
      first_in: firstIn,
      last_out: lastOut,
      single_punch: singlePunch,
      punch_count: g.punches.length,
      duration_minutes: durationMins,
      duration_hhmm: singlePunch ? '—' : formatMinutesHHMM(durationMins),
      shift_start: shiftRule.shift_start,
      grace_cutoff: shiftRule.grace_cutoff,
      punctuality,
      late_minutes,
      device_names: devNames,
      remark: combinedRemark,
      all_punches: g.punches
    });
  }

  rows.sort((a, b) => b.date.localeCompare(a.date) || String(a.employee_name).localeCompare(String(b.employee_name)));

  const monthlyRollup = Array.from(monthRollupMap.values())
    .map((m) => ({
      month: m.month,
      records_count: m.days_count,
      unique_employees: m.employees_set.size,
      total_punches: m.total_punches,
      late_count: m.late_count,
      single_punch_count: m.single_punch_count,
      total_work_hhmm: formatMinutesHHMM(m.total_work_minutes)
    }))
    .sort((a, b) => b.month.localeCompare(a.month));

  const sortedDates = Array.from(uniqueDates).sort();
  return {
    ok: true,
    mode: normMode,
    filters: { month: activeMonth, date: targetDate, from_date: startDate, to_date: endDate, branch: branch || 'ALL', employee_id: employeeId || '', pin: pin || '', device_id: deviceId || '' },
    summary: {
      total_records: rows.length,
      total_days: uniqueDates.size,
      total_punches: totalPunches,
      unique_employees: uniqueEmpKeys.size,
      on_time_count: onTimeCount,
      late_count: lateCount,
      single_punch_count: singlePunchCount,
      total_work_minutes: totalWorkMinutes,
      total_work_hhmm: formatMinutesHHMM(totalWorkMinutes),
      avg_work_hhmm: workDaysWithOut > 0 ? formatMinutesHHMM(totalWorkMinutes / workDaysWithOut) : '00:00',
      date_min: sortedDates[0] || '',
      date_max: sortedDates[sortedDates.length - 1] || ''
    },
    available_months: Array.from(availableMonths).sort().reverse(),
    monthly_rollup: monthlyRollup,
    rows
  };
}

function getIndividualPunchDetails(
  store,
  { employeeId = '', pin = '', mode = 'monthwise', month = '', date = '', fromDate = '', toDate = '' } = {}
) {
  const emps = store.employees || [];
  let emp = null;
  if (employeeId) emp = emps.find((e) => e.id === employeeId) || null;
  if (!emp && pin) {
    const pNorm = String(pin).trim().toUpperCase();
    emp = emps.find((e) => String(e.biometric_pin || '').trim().toUpperCase() === pNorm || String(e.code || '').trim().toUpperCase() === pNorm) || null;
  }

  const res = buildFirstInLastOutSummary(store, {
    mode,
    month,
    date,
    fromDate,
    toDate,
    employeeId: emp ? emp.id : employeeId,
    pin: emp ? '' : pin
  });

  const shiftRule = getEmployeeShiftRule(emp, store.policies);
  const ins = res.rows.map((r) => r.first_in).filter(Boolean).sort();
  const outs = res.rows.map((r) => r.last_out).filter(Boolean).sort();

  return {
    ok: true,
    employee: emp ? {
      id: emp.id,
      code: emp.code,
      name: emp.name,
      branch: emp.branch || '—',
      department: emp.department || '—',
      biometric_pin: emp.biometric_pin || '',
      status: emp.status || 'active',
      shift_start: shiftRule.shift_start,
      grace_cutoff: shiftRule.grace_cutoff
    } : null,
    mode: res.mode,
    filters: res.filters,
    kpis: {
      days_present: res.rows.length,
      total_punches: res.summary.total_punches,
      on_time_days: res.summary.on_time_count,
      late_days: res.summary.late_count,
      single_punch_days: res.summary.single_punch_count,
      total_work_hhmm: res.summary.total_work_hhmm,
      avg_work_hhmm: res.summary.avg_work_hhmm,
      earliest_in: ins[0] || '—',
      latest_out: outs[outs.length - 1] || '—'
    },
    available_months: res.available_months,
    monthly_rollup: res.monthly_rollup,
    days: res.rows
  };
}

function exportFirstInLastOutReport(store, opts = {}) {
  const format = String(opts.format || 'xlsx').toLowerCase();
  const data = opts.employeeId || opts.pin
    ? getIndividualPunchDetails(store, opts)
    : buildFirstInLastOutSummary(store, opts);
  const rowsList = data.days || data.rows || [];
  const label = data.employee
    ? `${String(data.employee.code || data.employee.name).replace(/[^A-Za-z0-9_-]/g, '_')}_${data.mode}`
    : `${data.mode}_${data.filters.month || data.filters.date || 'all'}`;

  const headers = [
    'Date', 'Day', 'Emp Code', 'Employee Name', 'Branch', 'Department', 'Biometric PIN',
    '1st Punch (Check-In)', 'Last Punch (Check-Out)', 'Work Hours', 'Total Punches',
    'All Punches (Chronological)', 'Punctuality', 'Late Mins', 'Device(s)', 'Remark'
  ];

  const dataRows = rowsList.map((r) => [
    r.date,
    r.day_name,
    r.employee_code,
    r.employee_name,
    r.branch,
    r.department,
    r.pin,
    r.first_in || '',
    r.last_out || (r.single_punch ? 'MISSING OUT' : ''),
    r.duration_hhmm,
    r.punch_count,
    (r.all_punches || []).map((p) => p.time).join(', '),
    r.single_punch ? 'SINGLE_PUNCH' : String(r.punctuality || 'on_time').toUpperCase(),
    r.late_minutes || 0,
    (r.device_names || []).join(', '),
    r.remark || ''
  ]);

  if (format === 'csv') {
    const csvLines = [headers.map(safeCsvCell).join(',')];
    for (const row of dataRows) csvLines.push(row.map(safeCsvCell).join(','));
    return {
      filename: `Biometric_InOut_${label}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(csvLines.join('\r\n'), 'utf8')
    };
  }

  const rollupRows = [
    ['Month', 'Attendance Days', 'Unique Employees', 'Total Punches', 'Late Days', 'Single-Punch Days', 'Total Work Hours'],
    ...(data.monthly_rollup || []).map((m) => [
      m.month, m.records_count, m.unique_employees, m.total_punches, m.late_count, m.single_punch_count, m.total_work_hhmm
    ])
  ];

  return {
    filename: `Biometric_InOut_${label}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: writeXlsxBuffer([
      { name: 'CheckIn_CheckOut', rows: [headers, ...dataRows] },
      { name: 'Monthly_Rollup', rows: rollupRows }
    ])
  };
}

function normalizeImportedPin(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) {
    const stripped = s.replace(/^0+/, '');
    return stripped || '0';
  }
  return s;
}

function normalizeImportedDateTime(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const ymd = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?/i);
  if (ymd) {
    const yr = ymd[1];
    const mo = String(ymd[2]).padStart(2, '0');
    const dy = String(ymd[3]).padStart(2, '0');
    let hr = Number(ymd[4]);
    const mi = String(ymd[5]).padStart(2, '0');
    const sc = String(ymd[6] || '00').padStart(2, '0');
    const ap = (ymd[7] || '').toUpperCase();
    if (ap === 'PM' && hr < 12) hr += 12;
    if (ap === 'AM' && hr === 12) hr = 0;
    return `${yr}-${mo}-${dy} ${String(hr).padStart(2, '0')}:${mi}:${sc}`;
  }
  const dmy = s.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?/i);
  if (dmy) {
    const dy = String(dmy[1]).padStart(2, '0');
    const mo = String(dmy[2]).padStart(2, '0');
    const yr = dmy[3];
    let hr = Number(dmy[4]);
    const mi = String(dmy[5]).padStart(2, '0');
    const sc = String(dmy[6] || '00').padStart(2, '0');
    const ap = (dmy[7] || '').toUpperCase();
    if (ap === 'PM' && hr < 12) hr += 12;
    if (ap === 'AM' && hr === 12) hr = 0;
    return `${yr}-${mo}-${dy} ${String(hr).padStart(2, '0')}:${mi}:${sc}`;
  }
  return '';
}

// Parses Secureye S-FB4K / Realand / SmackBio USB U-Disk GLOG_*.txt / AGL_*.txt and ZKTeco attlog.dat
function parseSfb4kUsbGlogText(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  if (!text.trim()) return { format: 'usb_glog', punches: [] };
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { format: 'usb_glog', punches: [] };

  let enNoCol = -1;
  let ioCol = -1;
  let modeCol = -1;
  let dtCol = -1;
  let startIdx = 0;
  let detectedFormat = 'usb_glog';

  for (let i = 0; i < Math.min(5, lines.length); i += 1) {
    const cols = lines[i].split(/\t+|\s{2,}/).map((c) => c.trim().toLowerCase());
    const idxEn = cols.findIndex((c) => /^(enno|enroll.?no|enroll.?id|user.?id|pin|emp.?code|card.?no|id)$/.test(c));
    const idxDt = cols.findIndex((c) => /^(datetime|date.?time|time|log.?time|punch.?time)$/.test(c));
    if (idxEn >= 0 && idxDt >= 0) {
      enNoCol = idxEn;
      dtCol = idxDt;
      ioCol = cols.findIndex((c) => /^(in\/out|in.?out|status|state)$/.test(c));
      modeCol = cols.findIndex((c) => /^(mode|verify.?mode|verif)$/.test(c));
      startIdx = i + 1;
      detectedFormat = 'sfb4k_usb_glog';
      break;
    }
  }

  const punches = [];
  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^(no|tmno|enno|enroll|user|emp|pin|---)/i.test(line)) continue;
    const cols = line.includes('\t') ? line.split('\t').map((c) => c.trim()) : line.split(/\s+/);

    if (enNoCol >= 0 && dtCol >= 0 && cols.length > Math.max(enNoCol, dtCol)) {
      const pin = normalizeImportedPin(cols[enNoCol]);
      const dtRaw = cols.slice(dtCol).join(' ');
      const ts = normalizeImportedDateTime(dtRaw);
      if (pin && ts) {
        const ioRaw = ioCol >= 0 ? String(cols[ioCol] || '').toLowerCase() : '';
        const ioMode = /out|off|1/.test(ioRaw) ? 1 : 0;
        const vMode = modeCol >= 0 ? String(cols[modeCol] || 'usb_glog').trim() : 'usb_glog';
        punches.push({ pin, timestamp: ts, in_out_mode: ioMode, verify_mode: vMode || 'usb_glog' });
      }
      continue;
    }

    const tsMatch = line.match(/(\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]+\d{1,2}:\d{2}(?::\d{2})?|\d{1,2}[-/]\d{1,2}[-/]\d{4}[ T]+\d{1,2}:\d{2}(?::\d{2})?)/);
    if (!tsMatch) continue;
    const ts = normalizeImportedDateTime(tsMatch[1]);
    if (!ts) continue;

    const prefix = line.slice(0, tsMatch.index).trim();
    const pCols = prefix ? prefix.split(/[\t,]+|\s+/).filter(Boolean) : [];
    let pinRaw = '';
    if (pCols.length >= 3 && /^\d+$/.test(pCols[0]) && /^\d+$/.test(pCols[1])) {
      pinRaw = pCols[2];
      detectedFormat = 'sfb4k_usb_glog';
    } else if (pCols.length >= 1) {
      pinRaw = pCols[0];
      detectedFormat = 'attlog_dat';
    }
    const pin = normalizeImportedPin(pinRaw);
    if (pin) {
      punches.push({ pin, timestamp: ts, in_out_mode: 0, verify_mode: detectedFormat });
    }
  }

  return { format: detectedFormat, punches };
}

// Unified 1-Click Historical Importer for S-FB4K USB U-Disk (GLOG_*.txt / .dat) & ONtime Excel/CSV Exports
function parseAndIngestBiometricHistoryFile(
  store,
  { buffer, filename = 'GLOG_001.txt', device_id = '', branch = '', mode = 'all', date = '', month = '', from_date = '', to_date = '', employee_id = '', pin = '' } = {}
) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, error: 'Uploaded biometric file is empty.' };
  }
  const devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  const explicitBranch = (branch && branch !== 'AUTO' && branch !== 'ALL') ? String(branch).trim() : '';
  const explicitDev = (device_id && device_id !== 'ALL')
    ? (devices.find((d) => d.id === device_id || d.serial_number === device_id) || null)
    : null;

  const ext = String(filename || '').toLowerCase().split('.').pop();
  let extracted = [];
  let detectedFormat = 'unknown';
  let detectedMonth = '';
  let detectedBranch = '';
  let parseError = '';

  if (['txt', 'dat', 'log'].includes(ext)) {
    const usbRes = parseSfb4kUsbGlogText(buffer.toString('utf8'));
    if (usbRes.punches.length > 0) {
      extracted = usbRes.punches;
      detectedFormat = usbRes.format;
    }
  }

  if (extracted.length === 0) {
    const autoRes = parseBiometricExcelAuto({
      buffer,
      filename,
      store,
      targetMonth: month || '',
      targetBranch: explicitBranch || explicitDev?.branch || ''
    });
    const fullDaily = Array.isArray(autoRes?.all_daily_summary) ? autoRes.all_daily_summary : (Array.isArray(autoRes?.daily_summary) ? autoRes.daily_summary : []);
    if (autoRes.ok && fullDaily.length > 0) {
      detectedFormat = `excel_${autoRes.detected_layout || 'auto'}`;
      detectedMonth = autoRes.detected_month || '';
      detectedBranch = autoRes.detected_branch || '';
      for (const d of fullDaily) {
        const pPin = normalizeImportedPin(d.raw_pin || d.code || '');
        const pName = String(d.raw_name || d.name || '').trim();
        if (!pPin || !d.date) continue;
        if (d.in_time && d.in_time !== '—') {
          extracted.push({ pin: pPin, name: pName, timestamp: `${d.date} ${d.in_time}:00`, in_out_mode: 0, verify_mode: 'ontime_import' });
        }
        if (d.out_time && d.out_time !== '—' && d.out_time !== d.in_time) {
          extracted.push({ pin: pPin, name: pName, timestamp: `${d.date} ${d.out_time}:00`, in_out_mode: 1, verify_mode: 'ontime_import' });
        }
      }
    } else {
      if (!autoRes.ok && autoRes.error) parseError = autoRes.error;
      if (!['xlsx', 'xls'].includes(ext)) {
        const usbFallback = parseSfb4kUsbGlogText(buffer.toString('utf8'));
        if (usbFallback.punches.length > 0) {
          extracted = usbFallback.punches;
          detectedFormat = usbFallback.format;
        }
      }
    }
  }

  if (extracted.length === 0) {
    return {
      ok: false,
      error: parseError || `No readable biometric punches found in "${filename}". Supported formats: ONtime Excel (.xls, .xlsx, .csv) and Secureye USB U-Disk (GLOG_*.txt / AGL_*.txt / attlog.dat).`
    };
  }

  // Resolve branch in strict priority: explicit branch > explicit device > auto-detected from file > active device fallback
  const fallbackDev = devices.find((d) => d.active !== false) || devices[0] || null;
  const resolvedBranch = explicitBranch || explicitDev?.branch || detectedBranch || fallbackDev?.branch || '';
  const matchedBranchDev = !explicitDev && resolvedBranch
    ? devices.find((d) => String(d.branch || '').trim().toLowerCase() === resolvedBranch.toLowerCase())
    : null;
  const effectiveDev = explicitDev || matchedBranchDev || {
    id: 'FILE-IMPORT',
    name: resolvedBranch ? `${resolvedBranch} File Import` : 'USB / ONtime Import',
    branch: resolvedBranch
  };

  // Infer dominant month from extracted punches if not already detected
  if (!detectedMonth) {
    const ymCounts = new Map();
    for (const p of extracted) {
      const ym = String(p.timestamp || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) ymCounts.set(ym, (ymCounts.get(ym) || 0) + 1);
    }
    let bestYm = '';
    let bestCount = 0;
    for (const [ym, cnt] of ymCounts.entries()) {
      if (cnt > bestCount) { bestYm = ym; bestCount = cnt; }
    }
    detectedMonth = bestYm;
  }

  const pullMode = String(mode || 'all').toLowerCase();
  const targetEmp = employee_id ? (store.employees || []).find((e) => e.id === employee_id) : null;
  const targetPin = targetEmp
    ? normalizeImportedPin(targetEmp.biometric_pin || targetEmp.code || '').toUpperCase()
    : normalizeImportedPin(pin || '').toUpperCase();

  const existingKeys = new Set(
    (store.biometric_live_punches || []).map((p) => `${String(p.branch || '').toLowerCase()}|${normalizeImportedPin(p.pin)}|${p.date}|${String(p.time || '').slice(0, 5)}`)
  );

  let imported = 0;
  let duplicatesSkipped = 0;
  let filteredOut = 0;
  let matchedCount = 0;
  let unmappedCount = 0;
  const uniquePins = new Set();

  for (const p of extracted) {
    const cleanPin = normalizeImportedPin(p.pin);
    if (!cleanPin || !p.timestamp) continue;
    const pDate = String(p.timestamp).slice(0, 10);
    const pTime = String(p.timestamp).slice(11, 16);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(pDate)) continue;

    if (pullMode === 'daywise' && date && pDate !== date) { filteredOut += 1; continue; }
    if (pullMode === 'monthwise' && month && !pDate.startsWith(month)) { filteredOut += 1; continue; }
    if (pullMode === 'datewise') {
      if (from_date && pDate < from_date) { filteredOut += 1; continue; }
      if (to_date && pDate > to_date) { filteredOut += 1; continue; }
    }
    if ((pullMode === 'individual' || targetPin) && targetPin) {
      if (cleanPin.toUpperCase() !== targetPin) { filteredOut += 1; continue; }
      if (from_date && pDate < from_date) { filteredOut += 1; continue; }
      if (to_date && pDate > to_date) { filteredOut += 1; continue; }
    }

    uniquePins.add(cleanPin);
    const dk = `${String(effectiveDev.branch || '').toLowerCase()}|${cleanPin}|${pDate}|${pTime}`;
    if (existingKeys.has(dk)) {
      duplicatesSkipped += 1;
      continue;
    }
    existingKeys.add(dk);

    const ing = ingestLivePunch(store, {
      device: effectiveDev,
      pin: cleanPin,
      name: p.name || '',
      timestamp: p.timestamp,
      verify_mode: p.verify_mode || detectedFormat,
      in_out_mode: p.in_out_mode || 0
    });
    if (ing.debounced) {
      duplicatesSkipped += 1;
    } else {
      imported += 1;
      if (ing.punch?.employee_id) matchedCount += 1;
      else unmappedCount += 1;
    }
  }

  return {
    ok: true,
    filename,
    detected_format: detectedFormat,
    detected_month: detectedMonth,
    detected_branch: effectiveDev.branch || 'ALL',
    device_id: effectiveDev.id,
    branch: effectiveDev.branch || 'ALL',
    employees_count: uniquePins.size,
    total_parsed: extracted.length,
    imported,
    matched_punches: matchedCount,
    unmapped_punches: unmappedCount,
    duplicates_skipped: duplicatesSkipped,
    filtered_out: filteredOut,
    message: imported > 0
      ? `Imported ${imported} punch(es) across ${uniquePins.size} staff from ${filename}${effectiveDev.branch ? ` (${effectiveDev.branch}${detectedMonth ? ` · ${detectedMonth}` : ''})` : ''}${duplicatesSkipped ? `, ${duplicatesSkipped} duplicate(s) skipped` : ''}${unmappedCount ? `, ${unmappedCount} unmapped PIN(s)` : ''}.`
      : `Parsed ${extracted.length} punch(es) across ${uniquePins.size} staff from ${filename}: 0 new punches (${duplicatesSkipped} already synced${filteredOut ? `, ${filteredOut} outside active filter` : ''}).`
  };
}

module.exports = {
  getEmployeeShiftRule,
  classifyPunctuality,
  buildEmployeeMatcher,
  createBiometricDevice,
  updateBiometricDevice,
  rotateDeviceToken,
  updateEmployeePinMap,
  getUnmappedLivePins,
  verifyDeviceAuth,
  ingestLivePunch,
  getLiveAttendanceBoard,
  parseBiometricExcelAuto,
  parseSfb4kUsbGlogText,
  parseAndIngestBiometricHistoryFile,
  generateSampleBiometricXlsx,
  listManagedPunches,
  addManualPunch,
  editManagedPunch,
  deleteManagedPunch,
  saveDailyCellRemark,
  getDailyRemarksGrid,
  buildAttendanceSyncPreview,
  syncBiometricToAttendance,
  runBiometricAiAudit,
  exportBiometricPunches,
  buildFirstInLastOutSummary,
  getIndividualPunchDetails,
  exportFirstInLastOutReport
};
