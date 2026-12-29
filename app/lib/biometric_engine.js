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

  for (const e of employees) {
    if (e.code) byCode.set(norm(e.code), e);
    if (e.biometric_pin) byBioPin.set(norm(e.biometric_pin), e);
    if (e.id) byCode.set(norm(e.id), e);
    if (e.name) byName.set(norm(e.name), e);
  }

  return function matchEmployee(codeRaw, nameRaw) {
    const cKey = norm(codeRaw);
    const nKey = norm(nameRaw);
    if (cKey && byBioPin.has(cKey)) return { emp: byBioPin.get(cKey), matched_by: 'biometric_pin' };
    if (cKey && byCode.has(cKey)) return { emp: byCode.get(cKey), matched_by: 'code' };
    // Try stripping leading zeros or prefix (e.g. "001" -> "CNT-001" or "101")
    if (cKey) {
      const digitsOnly = cKey.replace(/^0+/, '');
      for (const e of employees) {
        const ec = norm(e.code);
        if (digitsOnly && ec.endsWith(digitsOnly) && digitsOnly.length >= 2) {
          return { emp: e, matched_by: 'code_suffix' };
        }
      }
    }
    if (nKey && byName.has(nKey)) return { emp: byName.get(nKey), matched_by: 'exact_name' };
    if (nKey && nKey.length >= 4) {
      for (const e of employees) {
        const en = norm(e.name);
        if (en.includes(nKey) || nKey.includes(en)) {
          return { emp: e, matched_by: 'fuzzy_name' };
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

  // Atomic duplicate guard across all employees
  const pinOwners = new Map();
  for (const emp of emps) {
    const p = proposed.get(emp.id) || '';
    if (!p) continue;
    const key = p.toUpperCase();
    if (!pinOwners.has(key)) pinOwners.set(key, []);
    pinOwners.get(key).push({ id: emp.id, code: emp.code, name: emp.name, pin: p });
  }
  const conflicts = [];
  for (const [key, list] of pinOwners.entries()) {
    if (list.length > 1) {
      conflicts.push({ pin: list[0].pin || key, employees: list });
    }
  }
  if (conflicts.length > 0) {
    const c0 = conflicts[0];
    const who = c0.employees.map((e) => `${e.code} (${e.name})`).join(' & ');
    return {
      ok: false,
      code: 'DUPLICATE_PIN',
      error: `Duplicate biometric PIN "${c0.pin}" assigned to ${who}. Each employee must have a unique PIN.`,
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
  const mappedSet = new Set(
    (store.employees || [])
      .map((e) => String(e.biometric_pin || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const byPin = new Map();
  for (const p of punches) {
    if (p.employee_id) continue;
    const rawPin = String(p.pin || '').trim();
    if (!rawPin || mappedSet.has(rawPin.toUpperCase())) continue;
    const key = rawPin.toUpperCase();
    const prev = byPin.get(key);
    if (!prev) {
      byPin.set(key, { pin: rawPin, count: 1, last_seen_at: p.ts, device_id: p.device_id || '' });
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

function ingestLivePunch(store, { device, pin, timestamp, verify_mode = 'fingerprint', in_out_mode = 0 }) {
  store.biometric_live_punches = Array.isArray(store.biometric_live_punches) ? store.biometric_live_punches : [];
  const match = buildEmployeeMatcher(store.employees || []);
  const { emp, matched_by } = match(pin, '');

  const dt = timestamp ? new Date(String(timestamp).replace(' ', 'T')) : new Date();
  const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
  const isoTs = validDt.toISOString();
  const dateStr = isoTs.slice(0, 10);
  const timeStr = `${String(validDt.getHours()).padStart(2, '0')}:${String(validDt.getMinutes()).padStart(2, '0')}`;

  // 3-minute double-tap debounce check
  const debounceMs = 3 * 60 * 1000;
  const dup = store.biometric_live_punches.find(
    (p) => p.pin === String(pin) && p.date === dateStr && Math.abs(new Date(p.ts).getTime() - validDt.getTime()) <= debounceMs
  );
  if (dup) {
    return { ok: true, debounced: true, punch: dup };
  }

  const shiftRule = getEmployeeShiftRule(emp, store.policies);
  const { punctuality, late_minutes } = classifyPunctuality(timeStr, shiftRule);

  const punch = {
    id: `pun-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    device_id: device?.id || 'MANUAL-SIM',
    branch: emp?.branch || device?.branch || 'Tamluk',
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
  if (store.biometric_live_punches.length > 5000) store.biometric_live_punches.length = 5000;
  if (device) {
    device.last_seen_at = isoTs;
    device.total_punches = Number(device.total_punches || 0) + 1;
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

function parseBiometricExcelAuto({ buffer, filename = 'biometric.xlsx', store, targetMonth = '', debounceMinutes = 3 }) {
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

  const matchEmployee = buildEmployeeMatcher(store?.employees || []);
  const policies = store?.policies || {};
  const latesPerHalfDay = Math.max(1, Number(policies.lates_per_half_day || 3));
  const ymFallback = targetMonth || new Date().toISOString().slice(0, 7);

  const arrangedDaily = [];
  const anomalies = [];
  const unmatchedKeys = new Set();
  let exactDupes = 0;
  let debouncedCount = 0;
  let rawPunchCount = 0;

  if (detectedLayout === 'monthly_matrix') {
    // Layout 3: Monthly Muster Roll Matrix (Employee x Day 1..31)
    for (const row of dataRows) {
      const codeRaw = colMap.code >= 0 ? row[colMap.code] : '';
      const nameRaw = colMap.name >= 0 ? row[colMap.name] : '';
      if (!codeRaw && !nameRaw) continue;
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

        // Check if cell contains times like "09:42 - 18:30" or "09:42/18:30"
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
        } else if (/^(WO|W\/O|OFF|H|HOL|PH|SUN)$/.test(upper)) {
          status = 'holiday_wo'; workedHours = 0;
        } else if (/^(P|PR|PRESENT|1|OD|WFO|WFH|CO)$/.test(upper)) {
          status = 'present'; workedHours = 8.5;
        } else {
          continue;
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
  generateSampleBiometricXlsx
};
