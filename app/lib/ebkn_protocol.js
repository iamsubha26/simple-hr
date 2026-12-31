'use strict';

// Pure-Node.js EBKN / Realand BioFace M61 & ZKTeco/ADMS Protocol Adapter
// (Secureye S-FB3K / S-FB4K / S-B60 / M61BH / TerminalType=F500 / ZKTeco / eSSL)
// Supports all 4 wire protocols with zero external npm dependencies:
//   1. FkWeb HTTP POST JSON/XML/Text (/ebkn & LAN biometric port 8080)
//   2. WebSocket F500 (RFC 6455 + XML, default port 8089) with active socket registry
//   3. LogClient Raw TCP + XML / Realand / ZKTeco active pull (port 5005 / 4370)
//   4. ADMS / iClock HTTP handshake + plain-text ATTLOG push + getrequest command queue
// Includes Passive Auto-Detect Quarantine Queue for unregistered DeviceSN terminals.

const crypto = require('node:crypto');
const net = require('node:net');
const http = require('node:http');
const { ingestLivePunch } = require('./biometric_engine');

// ---------- Active Device Socket Registry, Command Queue & Traffic Ring Buffer ----------
// Maps uppercase DeviceSN -> { socket, remoteIp, connectedAt, lastMessageAt }
const activeWsSockets = new Map();
// Maps uppercase DeviceSN -> Array<{ id, type, cmd, createdAt }>
const pendingDeviceCommands = new Map();
// Ring buffer of the last 30 raw incoming biometric receiver packets for live diagnostics
const bioTrafficLog = [];

function recordBioTraffic(entry = {}) {
  const item = {
    time: new Date().toISOString(),
    ip: String(entry.ip || '').replace(/^::ffff:/, ''),
    port: Number(entry.port || 0),
    protocol: String(entry.protocol || 'http'),
    method: String(entry.method || 'POST'),
    path: String(entry.path || '/'),
    request_code: String(entry.request_code || ''),
    device_sn: String(entry.device_sn || ''),
    bytes: Number(entry.bytes || 0),
    punches: Number(entry.punches || 0),
    status: String(entry.status || 'ok'),
    preview: String(entry.preview || '').slice(0, 120)
  };
  bioTrafficLog.unshift(item);
  if (bioTrafficLog.length > 30) bioTrafficLog.length = 30;
  return item;
}

function getBioTrafficLog() {
  return bioTrafficLog.slice();
}

function registerWsDevice(deviceSn, socket, remoteIp = '') {
  const sn = String(deviceSn || '').trim().toUpperCase();
  if (!sn || !socket) return;
  activeWsSockets.set(sn, {
    socket,
    remoteIp,
    connectedAt: new Date().toISOString(),
    lastMessageAt: new Date().toISOString()
  });
}

function unregisterWsDevice(socket) {
  for (const [sn, entry] of activeWsSockets.entries()) {
    if (entry.socket === socket) activeWsSockets.delete(sn);
  }
}

function getConnectedWsSerials() {
  const out = [];
  for (const [sn, entry] of activeWsSockets.entries()) {
    if (entry.socket && !entry.socket.destroyed) out.push(sn);
    else activeWsSockets.delete(sn);
  }
  return out;
}

function queueDeviceCommand(deviceSn, cmdType = 'GetAllGLog', params = {}) {
  const sn = String(deviceSn || '').trim().toUpperCase();
  if (!sn) return null;
  const list = pendingDeviceCommands.get(sn) || [];
  const cleanParams = (params && typeof params === 'object') ? { ...params } : {};
  const item = {
    id: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
    type: cmdType,
    params: cleanParams,
    createdAt: new Date().toISOString()
  };
  list.push(item);
  if (list.length > 10) list.shift();
  pendingDeviceCommands.set(sn, list);
  return item;
}

function popDeviceCommand(deviceSn) {
  const sn = String(deviceSn || '').trim().toUpperCase();
  if (!sn) return null;
  const list = pendingDeviceCommands.get(sn);
  if (!list || list.length === 0) return null;
  const item = list.shift();
  if (list.length === 0) pendingDeviceCommands.delete(sn);
  return item;
}

// ---------- XML Tag Extractor (Safe, Zero-Dependency) ----------
function extractXmlTag(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = String(xml || '').match(re);
  return m ? m[1].trim() : '';
}

function extractXmlBlocks(xml, tag) {
  const re = new RegExp(`<${tag}[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
  return String(xml || '').match(re) || [];
}

function normalizeEbknTimestamp(raw) {
  const s = String(raw || '').trim();
  if (!s) return new Date().toISOString();
  // Format: YYYYMMDDHHmmss (common in FkWeb / EBKN)
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]} ${compact[4]}:${compact[5]}:${compact[6]}`;
  }
  // Format: YYYY/MM/DD HH:mm:ss
  const slash = s.match(/^(\d{4})\/(\d{2})\/(\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (slash) {
    return `${slash[1]}-${slash[2]}-${slash[3]} ${slash[4]}`;
  }
  return s;
}

// ---------- Biometric PIN & FkWeb Bitmask Helpers ----------
function normalizeBiometricPin(rawPin) {
  const s = String(rawPin ?? '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) {
    const stripped = s.replace(/^0+/, '');
    return stripped || '0';
  }
  return s;
}

// Secureye / EBKN FkWeb sends bitmask io_mode:
//   16777216 (1<<24) = Check-In (0), 33554432 (2<<24) = Check-Out (1),
//   50331648 (3<<24) = Break-In (2), 67108864 (4<<24) = Break-Out (3),
//   83886080 (5<<24) = OT-In (4), 100663296 (6<<24) = OT-Out (5)
function decodeFkIoMode(rawMode) {
  const n = Number(rawMode);
  if (!Number.isFinite(n)) return 0;
  if (n >= 16777216) {
    const decoded = Math.floor(n / 16777216) - 1;
    return decoded >= 0 ? decoded : 0;
  }
  return n >= 0 ? Math.floor(n) : 0;
}

// Extracts JSON + trailing BIN_1/BIN_2/... binary blocks from Secureye/EBKN FkWeb hybrid payloads:
//   [4-byte LE uint32 jsonLen][UTF-8 JSON]([4-byte LE uint32 binLen][binary block])*
function extractHybridJson(rawInput) {
  if (!rawInput) return null;
  if (Buffer.isBuffer(rawInput)) {
    if (rawInput.length >= 6) {
      const len = rawInput.readUInt32LE(0);
      if (len >= 2 && len <= rawInput.length - 4 && rawInput[4] === 0x7b) {
        const slice = rawInput.subarray(4, 4 + len).toString('utf8').replace(/\0+$/, '').trim();
        try {
          const parsed = JSON.parse(slice);
          const binaryBlocks = {};
          let cursor = 4 + len;
          let binIdx = 1;
          while (cursor + 4 <= rawInput.length) {
            const blkLen = rawInput.readUInt32LE(cursor);
            if (blkLen === 0 || cursor + 4 + blkLen > rawInput.length) break;
            binaryBlocks[`BIN_${binIdx}`] = rawInput.subarray(cursor + 4, cursor + 4 + blkLen);
            cursor += 4 + blkLen;
            binIdx += 1;
          }
          return { parsed, jsonText: slice, binaryBlocks };
        } catch (err) { console.warn('[EBKN] length-prefixed JSON fallback:', err.message); }
      }
    }
  }
  const text = Buffer.isBuffer(rawInput) ? rawInput.toString('utf8') : String(rawInput);
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        const candidate = text.slice(start, i + 1);
        try {
          return { parsed: JSON.parse(candidate), jsonText: candidate };
        } catch (err) {
          console.warn('[EBKN] brace-scan JSON parse failed:', err.message);
          return null;
        }
      }
    }
  }
  return null;
}

// ---------- ADMS / Tab-Separated Plain-Text ATTLOG Parser ----------
// Standard ZKTeco / eSSL / Secureye ADMS format:
//   PIN\tYYYY-MM-DD HH:MM:SS\tStatus\tVerify\tWorkCode\tReserved
function parseAdmsAttlogText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const punches = [];
  for (const line of lines) {
    // Skip header/control lines like "OPLOG ..." or "USER ..."
    if (/^(OPLOG|USER|FP|FACE|BIODATA|ATTLOG)\b/i.test(line)) continue;
    const cols = line.includes('\t') ? line.split('\t') : line.split(/,\s*/);
    if (cols.length >= 2) {
      const pin = normalizeBiometricPin(cols[0]);
      const tsRaw = String(cols[1] || '').trim();
      if (pin && /\d{4}[-/]\d{2}[-/]\d{2}/.test(tsRaw)) {
        punches.push({
          pin,
          timestamp: normalizeEbknTimestamp(tsRaw),
          in_out_mode: decodeFkIoMode(cols[2] || 0),
          verify_mode: String(cols[3] || 'biometric').trim()
        });
      }
    }
  }
  return punches;
}

// Decodes FkWeb GET_LOG_DATA binary log arrays (BIN_1) returned via send_cmd_result.
// Supports 12-byte bitpacked records (M50/M60/M61/S-FB4K), 16-byte extended records, 40-byte ZK records, and text/JSON fallback.
function decodeFkBinGLogArray(binBuf, { logCount = 0, oneLogSize = 0 } = {}) {
  if (!Buffer.isBuffer(binBuf) || binBuf.length < 8) return [];

  // 1. Check if BIN_1 is UTF-8 JSON or plain-text ATTLOG
  const firstByte = binBuf[0];
  if (firstByte === 0x5b || firstByte === 0x7b) {
    try {
      const parsed = JSON.parse(binBuf.toString('utf8').replace(/\0+$/, '').trim());
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.log_array) ? parsed.log_array : []);
      if (arr.length > 0) {
        return arr.map((r) => ({
          pin: normalizeBiometricPin(r.user_id || r.UserID || r.enroll_id || r.pin || ''),
          timestamp: normalizeEbknTimestamp(r.io_time || r.DateTime || r.time || r.timestamp),
          verify_mode: String(r.verify_mode || r.VerifyMode || 'face_or_finger').trim(),
          in_out_mode: decodeFkIoMode(r.io_mode ?? r.InOut ?? r.in_out_mode ?? 0)
        })).filter((p) => p.pin);
      }
    } catch (err) { console.warn('[EBKN] BIN_1 JSON probe skipped:', err.message); }
  }

  const declaredSize = Number(oneLogSize || 0);
  const declaredCount = Number(logCount || 0);
  const stride = (declaredSize >= 8 && declaredSize <= 128)
    ? declaredSize
    : (declaredCount > 0 && binBuf.length >= declaredCount * 8 ? Math.floor(binBuf.length / declaredCount) : 12);

  if (stride === 40) {
    const zkPunches = parseZkAttlogBuffer(binBuf);
    if (zkPunches.length > 0) return zkPunches;
  }

  const count = declaredCount > 0
    ? Math.min(declaredCount, Math.floor(binBuf.length / stride))
    : Math.floor(binBuf.length / stride);

  const punches = [];
  const pad = (n) => String(n).padStart(2, '0');

  for (let i = 0; i < count; i += 1) {
    const off = i * stride;
    if (stride === 12) {
      const rec = decodeFkAttendRecord12(binBuf, off);
      if (rec) punches.push(rec);
      continue;
    }
    const recAt0 = decodeFkAttendRecord12(binBuf, off);
    if (recAt0) {
      punches.push(recAt0);
      continue;
    }
    if (stride >= 16) {
      const recAt4 = decodeFkAttendRecord12(binBuf, off + 4);
      if (recAt4) {
        punches.push(recAt4);
        continue;
      }
      // EBKN M61BH 16-byte struct variant: [empId u32 LE][io u8][verify u8][pad 2B][year u16 LE][mo][day][hr][min][sec][pad]
      const empId = binBuf.readUInt32LE(off);
      const yr = binBuf.readUInt16LE(off + 8);
      const mo = binBuf[off + 10];
      const dy = binBuf[off + 11];
      const hr = binBuf[off + 12];
      const mi = binBuf[off + 13];
      const sc = binBuf[off + 14];
      if (empId > 0 && empId !== 0xffffffff && yr >= 2000 && yr <= 2099 && mo >= 1 && mo <= 12 && dy >= 1 && dy <= 31 && hr <= 23 && mi <= 59 && sc <= 59) {
        const ioLow = binBuf[off + 4] & 0x0f;
        punches.push({
          pin: String(empId),
          timestamp: `${yr}-${pad(mo)}-${pad(dy)} ${pad(hr)}:${pad(mi)}:${pad(sc)}`,
          in_out_mode: ioLow <= 5 ? ioLow : 0,
          verify_mode: 'face_or_finger'
        });
        continue;
      }
    }
    if (stride >= 20) {
      const chunkText = binBuf.subarray(off, off + stride).toString('ascii').replace(/\0+/g, ' ').trim();
      const tsMatch = chunkText.match(/(\d{4}[-/]?\d{2}[-/]?\d{2}[ T]?\d{2}:?\d{2}:?\d{2})/);
      const pinMatch = chunkText.match(/^([A-Za-z0-9_-]{1,16})/);
      if (tsMatch && pinMatch) {
        punches.push({
          pin: normalizeBiometricPin(pinMatch[1]),
          timestamp: normalizeEbknTimestamp(tsMatch[1]),
          in_out_mode: 0,
          verify_mode: 'face_or_finger'
        });
      }
    }
  }

  if (punches.length > 0) return punches;
  return parseAdmsAttlogText(binBuf.toString('utf8'));
}

// ---------- 1. FkWeb / FKDataHS102 HTTP POST Binary/JSON/XML/Text Parser ----------
function parseFkWebPayload(body, headers = {}) {
  const hdrs = {};
  for (const [k, v] of Object.entries(headers || {})) {
    hdrs[String(k).toLowerCase()] = Array.isArray(v) ? v[0] : v;
  }
  const isHs102 = Boolean(hdrs['cmd_id']);
  const hdrSn = String(hdrs['dev_id'] || hdrs['x-device-sn'] || hdrs['x-device-id'] || '').trim();
  const hdrCmd = String(hdrs['request_code'] || hdrs['cmd_id'] || '').trim();
  const hdrTrans = String(hdrs['trans_id'] || '').trim();

  let obj = null;
  let binaryBlocks = {};
  if (Buffer.isBuffer(body) || typeof body === 'string') {
    const hybrid = extractHybridJson(body);
    if (hybrid && hybrid.parsed && typeof hybrid.parsed === 'object') {
      obj = hybrid.parsed;
      binaryBlocks = hybrid.binaryBlocks || {};
    } else {
      const text = Buffer.isBuffer(body) ? body.toString('utf8') : body;
      const trimmed = text.trim();
      if (trimmed.startsWith('<')) {
        const xmlParsed = parseEbknXmlMessage(trimmed);
        return {
          protocol: isHs102 ? 'fkdata_hs102' : 'ebkn_fkweb',
          is_hs102: isHs102,
          device_sn: xmlParsed?.device_sn || hdrSn,
          cmd: xmlParsed?.cmd || hdrCmd || 'realtime_glog',
          trans_id: hdrTrans || String(Date.now()),
          firmware: xmlParsed?.firmware || 'M61BH',
          punches: xmlParsed?.punches || []
        };
      }
      const textPunches = parseAdmsAttlogText(trimmed);
      return {
        protocol: isHs102 ? 'fkdata_hs102' : 'ebkn_fkweb',
        is_hs102: isHs102,
        device_sn: hdrSn,
        cmd: hdrCmd || 'realtime_glog',
        trans_id: hdrTrans || String(Date.now()),
        firmware: 'M61BH',
        punches: textPunches
      };
    }
  } else if (body && typeof body === 'object') {
    obj = body;
  } else {
    obj = {};
  }

  const deviceSn = String(
    obj.DeviceSN || obj.device_sn || obj.dev_id || obj.fk_device_id || obj.sn || obj.SN || hdrSn || ''
  ).trim();

  const cmd = String(obj.cmd || obj.Cmd || obj.trans_cmd || hdrCmd || 'realtime_glog').trim();
  const transId = String(obj.trans_id || hdrTrans || Date.now()).trim();
  const firmware = String(obj.fk_bin_data_lib || obj.firmware || obj.Firmware || 'M61BH').trim();

  const rawLogs = Array.isArray(obj.logs)
    ? obj.logs
    : Array.isArray(obj.log_array)
      ? obj.log_array
      : Array.isArray(obj.records)
        ? obj.records
        : Array.isArray(obj.punches)
          ? obj.punches
          : Array.isArray(obj.glog_list)
            ? obj.glog_list
            : Array.isArray(obj.data)
              ? obj.data
              : (obj.user_id || obj.UserID || obj.pin || obj.enroll_id)
                ? [obj]
                : [];

  let punches = rawLogs.map((r) => ({
    pin: normalizeBiometricPin(r.user_id || r.UserID || r.enroll_id || r.pin || r.EmpCode || ''),
    timestamp: normalizeEbknTimestamp(r.io_time || r.DateTime || r.time || r.timestamp || r.verify_time),
    verify_mode: String(r.verify_mode || r.VerifyMode || 'face_or_finger').trim(),
    in_out_mode: decodeFkIoMode(r.io_mode ?? r.InOut ?? r.in_out_mode ?? 0)
  })).filter((p) => p.pin);

  // Decode FkWeb send_cmd_result BIN_1 binary log_array payloads (GET_LOG_DATA)
  if (punches.length === 0 && Object.keys(binaryBlocks).length > 0) {
    const binRef = [obj.log_array, obj.glog_array, obj.log_data, obj.glog_data]
      .find((v) => typeof v === 'string' && /^BIN_\d+$/i.test(v.trim()));
    const refKey = binRef ? binRef.trim().toUpperCase() : (Number(obj.log_count || 0) > 0 ? 'BIN_1' : '');
    if (refKey && Buffer.isBuffer(binaryBlocks[refKey])) {
      punches = decodeFkBinGLogArray(binaryBlocks[refKey], {
        logCount: Number(obj.log_count || 0),
        oneLogSize: Number(obj.one_log_size || 0)
      });
    }
  }

  return {
    protocol: isHs102 ? 'fkdata_hs102' : 'ebkn_fkweb',
    is_hs102: isHs102,
    device_sn: deviceSn,
    cmd,
    trans_id: transId,
    firmware,
    punches
  };
}

function buildFkWebCmdParams(pendingCmd) {
  const p = (pendingCmd && pendingCmd.params && typeof pendingCmd.params === 'object') ? pendingCmd.params : {};
  return {
    begin_time: String(p.begin_time || ''),
    end_time: String(p.end_time || '')
  };
}

function buildFkWebAck({ ok = true, transId = '', responseCode = 'OK', message = '', pendingCmd = null } = {}) {
  const base = {
    response_code: ok ? responseCode : 'ERROR',
    trans_id: String(transId || Date.now()),
    cmd_return_code: ok ? 'OK' : 'FAIL',
    message
  };
  if (pendingCmd) {
    base.cmd = pendingCmd.type === 'GetAllGLog' ? 'GET_LOG_DATA' : pendingCmd.type;
    base.trans_id = String(pendingCmd.id || base.trans_id);
    base.cmd_param = buildFkWebCmdParams(pendingCmd);
  }
  return base;
}

// Wire-exact Secureye/EBKN FkWeb & FKDataHS102 HTTP response builder
function buildFkWebHttpResponse({ ok = true, transId = '', responseCode = 'OK', pendingCmd = null, isHs102 = false, requestCode = '' } = {}) {
  if (isHs102) {
    const text = (String(requestCode || '').toLowerCase() === 'realtime_glog' || !requestCode)
      ? (ok ? 'result=OK' : 'result=ERROR')
      : (ok ? 'OK' : 'ERROR');
    return {
      headers: {
        'Content-Type': 'text/plain',
        Connection: 'close'
      },
      body: Buffer.from(text, 'utf8')
    };
  }

  const headers = {
    'Content-Type': 'application/octet-stream',
    Connection: 'close',
    response_code: ok ? responseCode : 'ERROR',
    trans_id: String(transId || Date.now())
  };
  let body = Buffer.alloc(0);

  if (pendingCmd) {
    headers.cmd_code = pendingCmd.type === 'GetAllGLog' ? 'GET_LOG_DATA' : String(pendingCmd.type);
    headers.trans_id = String(pendingCmd.id || headers.trans_id);
    const paramBuf = Buffer.from(JSON.stringify(buildFkWebCmdParams(pendingCmd)), 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(paramBuf.length, 0);
    body = Buffer.concat([lenBuf, paramBuf]);
  }

  return { headers, body };
}

// ---------- 2. WebSocket F500 & 3. LogClient XML Parser ----------
function decodeAttendStat(rawStat) {
  const s = String(rawStat ?? '').trim();
  if (!s) return 0;
  const low = s.toLowerCase();
  if (low.includes('duty off') || low.includes('check-out') || low.includes('checkout') || low === 'out') return 1;
  if (low.includes('duty on') || low.includes('check-in') || low.includes('checkin') || low === 'in') return 0;
  if (low.includes('break in') || low.includes('break-in')) return 2;
  if (low.includes('break out') || low.includes('break-out')) return 3;
  if (low.includes('overtime on') || low.includes('ot on') || low.includes('ot-in')) return 4;
  if (low.includes('overtime off') || low.includes('ot off') || low.includes('ot-out')) return 5;
  return decodeFkIoMode(s);
}

function parseEbknXmlMessage(xml) {
  const text = String(xml || '').trim();
  if (!text) return null;

  const cmd = extractXmlTag(text, 'Event') || extractXmlTag(text, 'Request') || extractXmlTag(text, 'Response') || extractXmlTag(text, 'Cmd') || 'TimeLog';
  const deviceSn = extractXmlTag(text, 'DeviceSerialNo') || extractXmlTag(text, 'DeviceSN') || extractXmlTag(text, 'SN') || extractXmlTag(text, 'TerminalID');
  const transId = extractXmlTag(text, 'TransID') || extractXmlTag(text, 'TransId') || '';
  const firmware = extractXmlTag(text, 'Firmware') || extractXmlTag(text, 'TerminalType') || 'M61BH';

  const punches = [];
  const isNonPunchEvent = /^(AdminLog|KeepAlive|Heartbeat|Login|Register|Ping)$/i.test(cmd);
  if (!isNonPunchEvent) {
    const logBlocks = [
      ...extractXmlBlocks(text, 'Log'),
      ...extractXmlBlocks(text, 'AttLog'),
      ...extractXmlBlocks(text, 'TimeLog'),
      ...extractXmlBlocks(text, 'GLog')
    ];
    const targets = logBlocks.length > 0 ? logBlocks : [text];

    for (const blk of targets) {
      const pin = normalizeBiometricPin(extractXmlTag(blk, 'UserID') || extractXmlTag(blk, 'PIN') || extractXmlTag(blk, 'EnrollID') || extractXmlTag(blk, 'ID'));
      let dt = extractXmlTag(blk, 'DateTime') || extractXmlTag(blk, 'Time') || extractXmlTag(blk, 'LogTime') || extractXmlTag(blk, 'VerifyTime');
      if (!dt) {
        const yr = extractXmlTag(blk, 'Year');
        const mo = extractXmlTag(blk, 'Month');
        const dy = extractXmlTag(blk, 'Day');
        if (yr && mo && dy) {
          const pad2 = (v) => String(v || '0').padStart(2, '0');
          const hr = extractXmlTag(blk, 'Hour') || '00';
          const mi = extractXmlTag(blk, 'Minute') || '00';
          const sc = extractXmlTag(blk, 'Second') || '00';
          dt = `${yr}-${pad2(mo)}-${pad2(dy)} ${pad2(hr)}:${pad2(mi)}:${pad2(sc)}`;
        }
      }
      if (pin && dt) {
        punches.push({
          pin,
          timestamp: normalizeEbknTimestamp(dt),
          verify_mode: extractXmlTag(blk, 'VerifMode') || extractXmlTag(blk, 'Action') || extractXmlTag(blk, 'VerifyMode') || 'face',
          in_out_mode: decodeAttendStat(extractXmlTag(blk, 'AttendStat') || extractXmlTag(blk, 'InOut') || 0)
        });
      }
    }
  }

  return {
    protocol: 'ebkn_ws',
    device_sn: deviceSn,
    cmd,
    trans_id: transId,
    firmware,
    punches
  };
}

function buildEbknXmlAck(cmd = 'TimeLog', deviceSn = '', ok = true, transId = '') {
  const tid = String(transId || '').trim();
  const respTag = String(cmd || 'TimeLog').trim() || 'TimeLog';
  const sn = String(deviceSn || '').trim();
  if (tid) {
    // BioFace M61 / Secureye S-FB4K LogClient protocol requires <Request>UploadedLog</Request>
    // (not <Response>) with matching <TransID> and a trailing NUL terminator (\x00).
    return `<?xml version="1.0"?><Message><Request>UploadedLog</Request><TransID>${tid}</TransID></Message>\0`;
  }
  return `<Message><Response>${respTag}</Response><DeviceSN>${sn}</DeviceSN><Result>${ok ? 'OK' : 'Fail'}</Result><ServerTime>${new Date().toISOString().slice(0, 19).replace('T', ' ')}</ServerTime></Message>`;
}

function buildGetAllGLogXml(deviceSn = '') {
  return `<Message><Request>GetAllGLog</Request><DeviceSN>${String(deviceSn || '').trim()}</DeviceSN></Message>`;
}

function buildLockControlXml(deviceSn, doorNum = 1, openTimeSec = 5) {
  const sec = Math.max(1, Math.min(30, Number(openTimeSec) || 5));
  const door = Math.max(1, Math.min(4, Number(doorNum) || 1));
  return `<Request><Cmd>LockControl</Cmd><DeviceSN>${String(deviceSn || '').trim()}</DeviceSN><DoorNum>${door}</DoorNum><OpenTime>${sec}</OpenTime></Request>`;
}

// ---------- Pure-Node RFC 6455 WebSocket Framing Helpers ----------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function computeWsAcceptKey(secWebSocketKey) {
  return crypto.createHash('sha1').update(`${String(secWebSocketKey || '').trim()}${WS_GUID}`).digest('base64');
}

function encodeWsTextFrame(text) {
  const payload = Buffer.from(String(text || ''), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrame(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let payloadLen = buf[1] & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buf.length < 4) return null;
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return null;
    payloadLen = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }

  let maskKey = null;
  if (masked) {
    if (buf.length < offset + 4) return null;
    maskKey = buf.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buf.length < offset + payloadLen) return null;

  const payload = Buffer.alloc(payloadLen);
  for (let i = 0; i < payloadLen; i += 1) {
    payload[i] = masked ? (buf[offset + i] ^ maskKey[i % 4]) : buf[offset + i];
  }
  return { opcode, payload, text: payload.toString('utf8'), bytesConsumed: offset + payloadLen };
}

// ---------- ZKTeco TCP Binary Framing Helper (Port 4370) ----------
function zkChecksum(buf) {
  let chksum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const val = i + 1 < buf.length ? buf.readUInt16LE(i) : buf[i];
    chksum += val;
    if (chksum > 0xffff) chksum = (chksum & 0xffff) + 1;
  }
  return (~chksum) & 0xffff;
}

function buildZkTcpPacket(command, sessionId = 0, replyId = 0, data = Buffer.alloc(0)) {
  const payload = Buffer.alloc(8 + data.length);
  payload.writeUInt16LE(command, 0);
  payload.writeUInt16LE(0, 2);
  payload.writeUInt16LE(sessionId, 4);
  payload.writeUInt16LE(replyId, 6);
  if (data.length) data.copy(payload, 8);
  payload.writeUInt16LE(zkChecksum(payload), 2);

  const tcpHeader = Buffer.alloc(8);
  tcpHeader.writeUInt16LE(0x5050, 0);
  tcpHeader.writeUInt16LE(0x7d82, 2);
  tcpHeader.writeUInt32LE(payload.length, 4);
  return Buffer.concat([tcpHeader, payload]);
}

function decodeZkTime(t) {
  const second = t % 60;
  let r = Math.floor(t / 60);
  const minute = r % 60;
  r = Math.floor(r / 60);
  const hour = r % 24;
  r = Math.floor(r / 24);
  const day = (r % 31) + 1;
  r = Math.floor(r / 31);
  const month = (r % 12) + 1;
  r = Math.floor(r / 12);
  const year = r + 2000;
  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`;
}

function parseZkAttlogBuffer(buf) {
  const punches = [];
  if (!Buffer.isBuffer(buf) || buf.length < 40) return punches;
  // Standard 40-byte ZKTeco attendance record format
  let offset = 0;
  // Some firmwares prefix 4-byte total size
  if (buf.length % 40 === 4) offset = 4;
  for (; offset + 40 <= buf.length; offset += 40) {
    const pinRaw = buf.subarray(offset + 2, offset + 11).toString('ascii').replace(/\0.*$/, '').trim();
    const verify = buf[offset + 26];
    const tsInt = buf.readUInt32LE(offset + 27);
    const status = buf[offset + 31];
    if (pinRaw && tsInt > 0) {
      const ts = decodeZkTime(tsInt);
      if (/^20\d{2}-/.test(ts)) {
        punches.push({
          pin: pinRaw,
          timestamp: ts,
          in_out_mode: status || 0,
          verify_mode: String(verify || 'fingerprint')
        });
      }
    }
  }
  return punches;
}

function pullViaZkTcp(ip, port = 4370, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let stage = 'connect';
    let sessionId = 0;
    let replyId = 0;
    let rawAttData = Buffer.alloc(0);
    let settled = false;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch (err) { console.warn('[EBKN] socket close:', err.message); }
      resolve(res);
    };

    const timer = setTimeout(() => {
      const punches = parseZkAttlogBuffer(rawAttData);
      finish({ ok: punches.length > 0, method: 'zk_tcp', punches, note: punches.length ? 'Downloaded via ZKTeco TCP' : 'ZKTeco TCP timed out waiting for log stream' });
    }, timeoutMs);

    socket.connect(port, ip, () => {
      socket.write(buildZkTcpPacket(1000, 0, 0)); // CMD_CONNECT
    });

    socket.on('data', (chunk) => {
      if (chunk.length >= 16 && chunk.readUInt16LE(0) === 0x5050 && chunk.readUInt16LE(2) === 0x7d82) {
        const cmd = chunk.readUInt16LE(8);
        sessionId = chunk.readUInt16LE(12);
        replyId = chunk.readUInt16LE(14);
        const body = chunk.subarray(16);

        if (stage === 'connect' && (cmd === 2000 || cmd === 2005)) {
          stage = 'attlog';
          socket.write(buildZkTcpPacket(13, sessionId, replyId + 1)); // CMD_ATTLOG_RRQ
          return;
        }
        if (stage === 'attlog') {
          if (cmd === 1501 || cmd === 1500) {
            rawAttData = Buffer.concat([rawAttData, body]);
            if (cmd === 1501) {
              clearTimeout(timer);
              const punches = parseZkAttlogBuffer(rawAttData);
              finish({ ok: true, method: 'zk_tcp', punches, note: `Downloaded ${punches.length} punch(es) via ZKTeco TCP` });
            }
            return;
          }
          if (cmd === 2000 && rawAttData.length > 0) {
            clearTimeout(timer);
            const punches = parseZkAttlogBuffer(rawAttData);
            finish({ ok: true, method: 'zk_tcp', punches, note: `Downloaded ${punches.length} punch(es) via ZKTeco TCP` });
            return;
          }
        }
      } else if (stage === 'attlog') {
        rawAttData = Buffer.concat([rawAttData, chunk]);
      }
    });

    socket.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, method: 'zk_tcp', punches: [], error: err.message });
    });

    socket.on('close', () => {
      clearTimeout(timer);
      const punches = parseZkAttlogBuffer(rawAttData);
      finish({ ok: punches.length > 0, method: 'zk_tcp', punches, note: punches.length ? `Downloaded ${punches.length} punch(es)` : 'Connection closed without log data' });
    });
  });
}

// ---------- Active TCP Pull for EBKN / Secureye / Realand (Port 5005 / Custom) ----------
function pullViaEbknTcp(ip, port = 5005, deviceSn = '', timeoutMs = 4000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let rawBuf = Buffer.alloc(0);
    let settled = false;

    const extractFromResponse = (buf) => {
      const text = buf.toString('utf8');
      // 1. Try XML <Log>/<AttLog>/<TimeLog>/<GLog>
      if (text.includes('<')) {
        const parsedXml = parseEbknXmlMessage(text);
        if (parsedXml && parsedXml.punches.length > 0) {
          return { ok: true, method: 'ebkn_tcp_xml', punches: parsedXml.punches };
        }
      }
      // 2. Try JSON response
      const jsonStart = text.indexOf('{');
      if (jsonStart >= 0) {
        try {
          const parsedJson = parseFkWebPayload(JSON.parse(text.slice(jsonStart)));
          if (parsedJson.punches.length > 0) {
            return { ok: true, method: 'ebkn_tcp_json', punches: parsedJson.punches };
          }
        } catch (err) { console.warn('[EBKN] non-JSON TCP chunk:', err.message); }
      }
      // 3. Try tab/comma-separated plain text ATTLOG lines
      const textPunches = parseAdmsAttlogText(text);
      if (textPunches.length > 0) {
        return { ok: true, method: 'ebkn_tcp_text', punches: textPunches };
      }
      return null;
    };

    const finish = (res) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch (err) { console.warn('[EBKN] socket close:', err.message); }
      resolve(res);
    };

    const timer = setTimeout(() => {
      const extracted = extractFromResponse(rawBuf);
      if (extracted) return finish(extracted);
      finish({
        ok: false,
        method: 'ebkn_tcp',
        punches: [],
        bytes_received: rawBuf.length,
        connected: true,
        note: rawBuf.length > 0
          ? `Device answered with ${rawBuf.length} bytes of proprietary binary firmware data on TCP ${port}.`
          : `TCP port ${port} connected, but the device did not send logs on outbound XML pull (most Secureye/EBKN terminals push punches to Simple HR via Cloud Server Setting).`
      });
    }, timeoutMs);

    socket.connect(port, ip, () => {
      // Send EBKN XML GetAllGLog request
      socket.write(buildGetAllGLogXml(deviceSn));
    });

    socket.on('data', (chunk) => {
      rawBuf = Buffer.concat([rawBuf, chunk]);
      const extracted = extractFromResponse(rawBuf);
      if (extracted) {
        clearTimeout(timer);
        finish(extracted);
      }
    });

    socket.on('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, method: 'ebkn_tcp', punches: [], connected: false, error: err.message });
    });

    socket.on('close', () => {
      clearTimeout(timer);
      const extracted = extractFromResponse(rawBuf);
      if (extracted) return finish(extracted);
      finish({
        ok: false,
        method: 'ebkn_tcp',
        punches: [],
        bytes_received: rawBuf.length,
        connected: true,
        note: 'Device closed TCP connection after handshake without returning logs.'
      });
    });
  });
}

// ---------- Active HTTP Pull Probe (Port 80 / 8080 Device Web Endpoints) ----------
function pullViaDeviceHttp(ip, port = 80, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: ip, port, path: '/form/Download?uid=1', timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const punches = parseAdmsAttlogText(text);
        resolve({ ok: punches.length > 0, method: 'device_http', punches });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, method: 'device_http', punches: [] }); });
    req.on('error', () => resolve({ ok: false, method: 'device_http', punches: [] }));
  });
}

// ---------- Active FKAttend / LFW / Secureye S-FB4K Binary TCP Pull (Port 5005) ----------
// Matches the wire protocol used by ONtime / Secureye Device Master (FKViaDev & LFWViaDev) on port 5005:
//   FKViaDev (16 bytes): [0x55, 0xaa] + [12-byte payload] + [2-byte LE byte-sum checksum of bytes 0..13]
//   LFWViaDev(20 bytes): [0x55, 0xaa] + [14-byte payload] + [2-byte LE byte-sum checksum] + [2-byte LE seqNum]
//   Ping     (0x80)    : [machineNo, 0x80, 0..0] -> [0xaa, 0x55, machineNo, 0x01, 0..0] (10 bytes, or 6B 0x5a 0xa5 ACK)
//   Count    (0xb4)    : [machineNo, 0xb4, 0x08, 0..0, 0xff, 0xff, 0, 0] -> count u16 LE at [4..6]
//   Block    (0xa4)    : [machineNo, 0xa4, ..., totalOr0 (6..8), seqOr0 (8..10), 0, 0x04]
//                        -> [aa 55 mchn .. .. .. .. .. .. .. 55 aa] + [up to 1024-byte data] + [2B checksum]
//   Record   (12 bytes): [io/flags, verify, b2, b3, empId(u32 LE), packedDateTime(u32 LE)]
function fkByteSum16(buf, endIdx = buf.length) {
  let sum = 0;
  const limit = Math.min(buf.length, endIdx);
  for (let i = 0; i < limit; i += 1) {
    sum = (sum + buf[i]) & 0xffff;
  }
  return sum;
}

function buildFkAttendPacket(payload12) {
  const buf = Buffer.alloc(16, 0);
  buf[0] = 0x55;
  buf[1] = 0xaa;
  for (let i = 0; i < 12 && i < payload12.length; i += 1) {
    buf[2 + i] = payload12[i] & 0xff;
  }
  const checksum = fkByteSum16(buf, 14);
  buf.writeUInt16LE(checksum, 14);
  return buf;
}

function buildLfwAttendPacket(payload14, seqNum = 1) {
  const buf = Buffer.alloc(20, 0);
  buf[0] = 0x55;
  buf[1] = 0xaa;
  for (let i = 0; i < 14 && i < payload14.length; i += 1) {
    buf[2 + i] = payload14[i] & 0xff;
  }
  const seq = ((Number(seqNum) || 1) & 0xffff) || 1;
  buf.writeUInt16LE(0, 16);
  buf.writeUInt16LE(seq, 18);
  const checksum = fkByteSum16(buf, 20);
  buf.writeUInt16LE(checksum, 16);
  return buf;
}

function decodeFkAttendRecord12(buf, offset = 0) {
  if (!Buffer.isBuffer(buf) || offset + 12 > buf.length) return null;
  if (buf[offset] === 0xff && buf[offset + 1] === 0xff && buf[offset + 4] === 0xff && buf[offset + 8] === 0xff) {
    return null;
  }
  const empId = buf.readUInt32LE(offset + 4);
  if (!empId || empId === 0xffffffff) return null;
  const packed = buf.readUInt32LE(offset + 8);
  const year = packed & 0x0fff;
  const month = (packed >>> 12) & 0x0f;
  const day = (packed >>> 16) & 0x1f;
  const hour = (packed >>> 21) & 0x1f;
  const minute = (packed >>> 26) & 0x3f;
  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }
  const pad = (n) => String(n).padStart(2, '0');
  const ioLow = buf[offset] & 0x0f;
  const verifyByte = buf[offset + 1];
  const verifyMode = verifyByte === 33 ? 'fingerprint' : verifyByte === 34 ? 'pin' : verifyByte === 35 ? 'card' : 'face_or_finger';
  return {
    pin: String(empId),
    timestamp: `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:00`,
    in_out_mode: ioLow <= 5 ? ioLow : 0,
    verify_mode: verifyMode
  };
}

function parseFkAttendRecordsBuffer(buf, totalRecords = 0) {
  const punches = [];
  if (!Buffer.isBuffer(buf) || buf.length < 12) return punches;
  const maxRecs = totalRecords > 0 ? Math.min(totalRecords, Math.floor(buf.length / 12)) : Math.floor(buf.length / 12);
  for (let i = 0; i < maxRecs; i += 1) {
    const rec = decodeFkAttendRecord12(buf, i * 12);
    if (rec) punches.push(rec);
  }
  return punches;
}

function stripLeadingAck5aA5(buf) {
  if (!Buffer.isBuffer(buf)) return Buffer.alloc(0);
  if (buf.length >= 10 && buf[0] === 0x5a && buf[1] === 0xa5 && buf[6] === 0xaa && buf[7] === 0x55) {
    return buf.subarray(6);
  }
  return buf;
}

function isFkResponseHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  return (buf[0] === 0xaa && buf[1] === 0x55) || (buf[0] === 0x5a && buf[1] === 0xa5);
}

function extractFkBlockPayload(blockResp) {
  const clean = stripLeadingAck5aA5(blockResp);
  if (clean.length < 14 || clean[0] !== 0xaa || clean[1] !== 0x55) return null;
  // Standard layout: [10B aa 55 header][2B 55 aa data marker][payload][2B trailing checksum]
  if (clean[10] === 0x55 && clean[11] === 0xaa) {
    const dataEnd = clean.length >= 1038 ? 1036 : Math.max(12, clean.length - 2);
    return clean.subarray(12, dataEnd);
  }
  // Fallback: locate 55 aa marker within first 24 bytes
  for (let i = 8; i < Math.min(24, clean.length - 4); i += 1) {
    if (clean[i] === 0x55 && clean[i + 1] === 0xaa) {
      return clean.subarray(i + 2, Math.max(i + 2, clean.length - 2));
    }
  }
  return clean.subarray(12);
}

function runFkAttendSession(ip, port, { machineNo = 1, deviceSn = '', timeoutMs = 25000, framing = 'fk16' } = {}) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const mchn = Math.max(1, Math.min(255, Number(machineNo) || 1));
    let seqNum = 1;
    let settled = false;
    let connected = false;
    let recvBuf = Buffer.alloc(0);
    let pendingWaiter = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(globalTimer);
      if (pendingWaiter) {
        clearTimeout(pendingWaiter.timer);
        if (pendingWaiter.idleTimer) clearTimeout(pendingWaiter.idleTimer);
        pendingWaiter = null;
      }
      try { socket.destroy(); } catch (err) { console.warn('[FKAttend] socket close:', err.message); }
      resolve(res);
    };

    let globalTimer = setTimeout(() => {
      finish({ ok: false, method: `fkattend_tcp_${framing}`, connected, punches: [], note: `FKAttend (${framing}) TCP ${ip}:${port} timed out.` });
    }, Math.max(6000, timeoutMs));

    const extendGlobalTimer = (extraMs) => {
      if (settled) return;
      clearTimeout(globalTimer);
      globalTimer = setTimeout(() => {
        finish({ ok: false, method: `fkattend_tcp_${framing}`, connected, punches: [], note: `FKAttend (${framing}) TCP ${ip}:${port} timed out during block download.` });
      }, Math.min(90000, Math.max(10000, extraMs)));
    };

    const resolveWaiterWith = (w, sliceLen) => {
      pendingWaiter = null;
      clearTimeout(w.timer);
      if (w.idleTimer) clearTimeout(w.idleTimer);
      const out = recvBuf.subarray(0, sliceLen);
      recvBuf = recvBuf.subarray(sliceLen);
      w.resolve(out);
    };

    const flushWaiter = () => {
      if (!pendingWaiter) return;
      const w = pendingWaiter;
      if (recvBuf.length >= w.expected) {
        return resolveWaiterWith(w, w.expected);
      }
      if (w.minExpected > 0 && recvBuf.length >= w.minExpected) {
        if (w.idleTimer) clearTimeout(w.idleTimer);
        w.idleTimer = setTimeout(() => {
          if (pendingWaiter === w && recvBuf.length >= w.minExpected) {
            resolveWaiterWith(w, recvBuf.length);
          }
        }, w.idleMs || 350);
      }
    };

    const sendRequest = (payload, expectedBytes, stepTimeoutMs = 3500, { minExpected = 0, idleMs = 350 } = {}) => new Promise((resStep, rejStep) => {
      if (settled || socket.destroyed) return rejStep(new Error('Socket closed'));
      const pkt = framing === 'lfw20'
        ? buildLfwAttendPacket(payload, seqNum)
        : buildFkAttendPacket(payload);
      seqNum = ((seqNum + 1) & 0xffff) || 1;
      const timer = setTimeout(() => {
        if (pendingWaiter && pendingWaiter.resolve === resStep) {
          const partial = recvBuf;
          recvBuf = Buffer.alloc(0);
          if (pendingWaiter.idleTimer) clearTimeout(pendingWaiter.idleTimer);
          pendingWaiter = null;
          if (partial.length > 0) resStep(partial);
          else rejStep(new Error(`Timed out waiting for ${expectedBytes} bytes from ${ip}:${port}`));
        }
      }, stepTimeoutMs);
      pendingWaiter = { expected: expectedBytes, minExpected, idleMs, resolve: resStep, reject: rejStep, timer, idleTimer: null };
      socket.write(pkt);
      flushWaiter();
    });

    socket.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      flushWaiter();
    });

    socket.on('error', (err) => {
      finish({ ok: false, method: `fkattend_tcp_${framing}`, connected, punches: [], error: err.message, note: `FKAttend (${framing}) socket error: ${err.message}` });
    });

    socket.on('close', () => {
      if (!settled) {
        finish({ ok: false, method: `fkattend_tcp_${framing}`, connected, punches: [], note: `Connection closed by device during FKAttend (${framing}) TCP pull.` });
      }
    });

    socket.connect(port, ip, async () => {
      connected = true;
      try {
        const pingRaw = await sendRequest([mchn, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 10, 2800, { minExpected: 6, idleMs: 250 });
        const pingResp = stripLeadingAck5aA5(pingRaw);
        if (!isFkResponseHeader(pingResp)) {
          const hexPreview = pingRaw.subarray(0, 16).toString('hex') || 'empty';
          recordBioTraffic({
            ip, port, protocol: `fkattend_${framing}`, method: 'PULL', path: `TCP:${port}`,
            request_code: 'FK_PING', device_sn: deviceSn, bytes: pingRaw.length, punches: 0, status: 'handshake_mismatch',
            preview: `Unexpected ping reply (${pingRaw.length}B): ${hexPreview}`
          });
          return finish({
            ok: false,
            method: `fkattend_tcp_${framing}`,
            connected: true,
            punches: [],
            note: `Device on ${ip}:${port} (${framing}) did not return FKAttend header (got ${hexPreview}).`
          });
        }

        const countRaw = await sendRequest([mchn, 0xb4, 0x08, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0], 10, 3500, { minExpected: 6, idleMs: 250 });
        const countResp = stripLeadingAck5aA5(countRaw);
        if (countResp.length < 6 || !isFkResponseHeader(countResp)) {
          const hexPreview = countRaw.subarray(0, 16).toString('hex') || 'empty';
          recordBioTraffic({
            ip, port, protocol: `fkattend_${framing}`, method: 'PULL', path: `TCP:${port}`,
            request_code: 'FK_COUNT', device_sn: deviceSn, bytes: countRaw.length, punches: 0, status: 'count_error',
            preview: `Unexpected count reply (${countRaw.length}B): ${hexPreview}`
          });
          return finish({
            ok: false,
            method: `fkattend_tcp_${framing}`,
            connected: true,
            punches: [],
            note: `FKAttend (${framing}) record count query returned unexpected frame (${hexPreview}).`
          });
        }

        const totalRecords = countResp.readUInt16LE(4);
        if (totalRecords === 0) {
          recordBioTraffic({
            ip, port, protocol: `fkattend_${framing}`, method: 'PULL', path: `TCP:${port}`,
            request_code: 'FK_LOAD_GLOG', device_sn: deviceSn, bytes: 0, punches: 0, status: 'ok',
            preview: `FKAttend (${framing}) connected — 0 records stored on device`
          });
          return finish({
            ok: true,
            method: 'fkattend_tcp',
            connected: true,
            total_records: 0,
            punches: [],
            note: `Connected to ${ip}:${port} via FKAttend TCP (${framing}) — device currently has 0 attendance logs.`
          });
        }

        const totalBytesNeeded = totalRecords * 12;
        const numBlocks = Math.min(1024, Math.ceil(totalBytesNeeded / 1024));
        extendGlobalTimer(10000 + numBlocks * 450);

        const blocks = [];
        for (let blockSeq = 0; blockSeq < numBlocks; blockSeq += 1) {
          const req12 = [mchn, 0xa4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x04];
          if (blockSeq === 0) {
            req12[6] = totalRecords & 0xff;
            req12[7] = (totalRecords >>> 8) & 0xff;
          } else {
            req12[8] = blockSeq & 0xff;
            req12[9] = (blockSeq >>> 8) & 0xff;
          }
          const remainingData = Math.min(1024, totalBytesNeeded - blockSeq * 1024);
          const minBlockBytes = Math.min(1038, 12 + remainingData + 2);
          const blockResp = await sendRequest(req12, 1038, 4000, { minExpected: minBlockBytes, idleMs: 300 });
          const payload = extractFkBlockPayload(blockResp);
          if (payload && payload.length > 0) {
            blocks.push(payload);
            if (payload.length < 1024) break;
          } else {
            break;
          }
        }

        const rawStream = Buffer.concat(blocks);
        const punches = parseFkAttendRecordsBuffer(rawStream, totalRecords);
        recordBioTraffic({
          ip, port, protocol: `fkattend_${framing}`, method: 'PULL', path: `TCP:${port}`,
          request_code: 'FK_LOAD_GLOG', device_sn: deviceSn, bytes: rawStream.length,
          punches: punches.length, status: 'ok',
          preview: `Downloaded ${punches.length}/${totalRecords} records in ${blocks.length} block(s) [${framing}]`
        });
        return finish({
          ok: true,
          method: 'fkattend_tcp',
          connected: true,
          total_records: totalRecords,
          punches,
          note: `Downloaded ${punches.length} punch(es) directly via FKAttend TCP (${framing}) from ${ip}:${port}.`
        });
      } catch (err) {
        recordBioTraffic({
          ip, port, protocol: `fkattend_${framing}`, method: 'PULL', path: `TCP:${port}`,
          request_code: 'FK_ERROR', device_sn: deviceSn, bytes: 0, punches: 0, status: 'error',
          preview: String(err.message || err).slice(0, 110)
        });
        return finish({
          ok: false,
          method: `fkattend_tcp_${framing}`,
          connected,
          punches: [],
          error: err.message,
          note: `FKAttend (${framing}) TCP pull error: ${err.message}`
        });
      }
    });
  });
}

async function pullViaFkAttendTcp(ip, port = 5005, { machineNo = 1, deviceSn = '', timeoutMs = 25000 } = {}) {
  const fk16 = await runFkAttendSession(ip, port, { machineNo, deviceSn, timeoutMs, framing: 'fk16' });
  if (fk16.ok) return fk16;
  // If TCP connected on port 5005 but 16-byte FKViaDev frame did not match, auto-try 20-byte LFWViaDev framing
  if (fk16.connected) {
    const lfw20 = await runFkAttendSession(ip, port, { machineNo, deviceSn, timeoutMs: Math.min(timeoutMs, 15000), framing: 'lfw20' });
    if (lfw20.ok) return lfw20;
    return {
      ...fk16,
      note: `${fk16.note} | LFW fallback: ${lfw20.note || lfw20.error || 'failed'}`
    };
  }
  return fk16;
}

// ---------- Unified Multi-Protocol Pull Orchestrator ----------
async function pullPunchesFromDevice(device, { timeoutMs = 10000, beginTime = '', endTime = '' } = {}) {
  const sn = String(device?.serial_number || device?.id || '').trim();
  const ip = String(device?.ip || '').trim();
  const port = Number(device?.port || 5005);
  const proto = String(device?.protocol || 'ebkn_fkweb').toLowerCase();
  const modelUpper = `${device?.model || ''} ${device?.firmware || ''}`.toUpperCase();
  const isSbxpcFamily = proto === 'sbxpc_sfb4k' || (proto !== 'fk_tcp_pull' && port === 5005 && /(S-?FB[34]K|S-?B7C|S-?B10C|M61|BIOFACE|SBXPC)/.test(modelUpper));
  const cmdParams = {
    begin_time: String(beginTime || '').trim(),
    end_time: String(endTime || '').trim()
  };

  // 1. If device has an active live WebSocket F500 connection, trigger GetAllGLog immediately!
  const wsEntry = sn ? activeWsSockets.get(sn.toUpperCase()) : null;
  if (wsEntry && wsEntry.socket && !wsEntry.socket.destroyed) {
    try {
      wsEntry.socket.write(encodeWsTextFrame(buildGetAllGLogXml(sn)));
      return {
        ok: true,
        method: 'ebkn_ws_live',
        queued: true,
        punches: [],
        message: `Sent live GetAllGLog download command over active WebSocket to ${device.name} (${sn}). Punches will appear in the Live Feed within seconds.`
      };
    } catch (_err) {
      unregisterWsDevice(wsEntry.socket);
    }
  }

  // 1b. Fast-path for Secureye S-FB4K / M61 (SBXPC family) on TCP 5005:
  //     Do NOT waste 25s sending incompatible FKAttend (0x55 0xaa) packets.
  //     Verify TCP 5005 reachability quickly, queue FkWeb GET_LOG_DATA in case Cloud Server is later enabled,
  //     and return clear actionable guidance (USB/ONtime Import or Windows SBXPCDLL LAN Bridge).
  if (isSbxpcFamily && ip && port === 5005) {
    const reachable = await new Promise((resolve) => {
      const sock = new net.Socket();
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        try { sock.destroy(); } catch (err) { console.warn('[SBXPC] probe close:', err.message); }
        resolve(ok);
      };
      sock.setTimeout(1500);
      sock.once('connect', () => finish(true));
      sock.once('timeout', () => finish(false));
      sock.once('error', () => finish(false));
      sock.connect(port, ip);
    });
    if (sn) queueDeviceCommand(sn, 'GetAllGLog', cmdParams);
    return {
      ok: true,
      method: 'sbxpc_bridge_or_usb_required',
      queued: true,
      punches: [],
      direct_tcp_connected: reachable,
      diagnostic: reachable
        ? `Online at ${ip}:5005 (SBXPC / LogClient family). Live punches auto-sync automatically; historical LAN pull on S-FB4K uses Windows SBXPCDLL.dll or USB U-Disk.`
        : `Device ${ip}:5005 did not respond to TCP ping.`,
      message: reachable
        ? `${device.name} (${ip}:5005) is ONLINE (SBXPC / LogClient Push mode — live punches auto-sync). To import past history, click "Import USB / ONtime File" (Mac/Win/Linux) or run the 1-Click Windows SBXPC LAN Bridge.`
        : `${device.name} (${ip}:5005) is currently unreachable on LAN. Check network cable/Wi-Fi, or import past logs using "Import USB / ONtime File".`
    };
  }

  // 2. Try Direct TCP Pull if IP is configured
  let directAttempt = null;
  if (ip) {
    if (port === 4370 || proto === 'zkteco_adms' || proto === 'essl_adms') {
      directAttempt = await pullViaZkTcp(ip, port === 8080 ? 4370 : port, timeoutMs);
      if (directAttempt.ok && directAttempt.punches.length > 0) {
        return {
          ok: true,
          method: directAttempt.method,
          queued: false,
          direct_tcp_connected: true,
          punches: directAttempt.punches,
          message: `Downloaded ${directAttempt.punches.length} punch(es) directly from ${device.name} (${ip}:${port}).`
        };
      }
    }

    // 2b. Try FKAttend Binary TCP Pull (FKAttend / Witeasy devices on port 5005)
    if (proto === 'fk_tcp_pull' || (port === 5005 && !isSbxpcFamily)) {
      const fkAttempt = await pullViaFkAttendTcp(ip, port, {
        machineNo: Number(device.machine_no || 1),
        deviceSn: sn,
        timeoutMs: Math.max(timeoutMs, 10000)
      });
      if (fkAttempt.ok) {
        return {
          ok: true,
          method: fkAttempt.method,
          queued: false,
          direct_tcp_connected: true,
          punches: fkAttempt.punches,
          diagnostic: fkAttempt.note || '',
          message: fkAttempt.punches.length > 0
            ? `Downloaded ${fkAttempt.punches.length} punch(es) directly from ${device.name} (${ip}:${port}) via FKAttend TCP.`
            : (fkAttempt.note || `Connected to ${device.name} (${ip}:${port}) — 0 punches stored on device.`)
        };
      }
      directAttempt = directAttempt || fkAttempt;
    }

    const ebknAttempt = await pullViaEbknTcp(ip, port, sn, Math.min(timeoutMs, 4000));
    if (ebknAttempt.ok && ebknAttempt.punches.length > 0) {
      return {
        ok: true,
        method: ebknAttempt.method,
        queued: false,
        direct_tcp_connected: true,
        punches: ebknAttempt.punches,
        message: `Downloaded ${ebknAttempt.punches.length} punch(es) directly from ${device.name} (${ip}:${port}).`
      };
    }
    directAttempt = directAttempt || ebknAttempt;

    if (port === 80 || port === 8080) {
      const httpAttempt = await pullViaDeviceHttp(ip, port, 2500);
      if (httpAttempt.ok && httpAttempt.punches.length > 0) {
        return {
          ok: true,
          method: httpAttempt.method,
          queued: false,
          direct_tcp_connected: true,
          punches: httpAttempt.punches,
          message: `Downloaded ${httpAttempt.punches.length} punch(es) via HTTP from ${device.name}.`
        };
      }
    }
  }

  // 3. Queue FkWeb / ADMS GET_LOG_DATA pull command for the device's next automatic check-in
  if (sn) {
    queueDeviceCommand(sn, 'GetAllGLog', cmdParams);
  }

  return {
    ok: true,
    method: 'push_command_queued',
    queued: true,
    punches: [],
    direct_tcp_connected: Boolean(directAttempt?.connected),
    diagnostic: directAttempt?.note || directAttempt?.error || '',
    message: directAttempt?.connected && port === 5005
      ? `TCP 5005 connected in push-only LogClient mode. Use "Import USB / ONtime File" or the Windows SBXPC LAN Bridge to pull past history, or enable FkWeb (port 8080) if supported by device firmware.`
      : `Queued GET_LOG_DATA download command for ${sn}. All saved history will download automatically on the device's next FkWeb/ADMS check-in (port 8080).`
  };
}

// ---------- Unified Event Handler with Passive Auto-Detect Quarantine ----------
function handleEbknEvent(store, parsed, { remoteIp = '', protocolOverride = '' } = {}) {
  store.biometric_devices = Array.isArray(store.biometric_devices) ? store.biometric_devices : [];
  store.biometric_pending_devices = Array.isArray(store.biometric_pending_devices) ? store.biometric_pending_devices : [];

  const sn = String(parsed?.device_sn || '').trim();
  const proto = protocolOverride || parsed?.protocol || 'ebkn_fkweb';
  const nowIso = new Date().toISOString();

  if (!sn) {
    return { ok: false, error: 'Missing DeviceSN in EBKN / Secureye payload' };
  }

  // Match registered device by serial_number or id (case-insensitive), with LAN IP fallback
  const cleanIp = String(remoteIp || '').replace(/^::ffff:/, '').trim();
  const dev = store.biometric_devices.find(
    (d) => String(d.serial_number || '').toUpperCase() === sn.toUpperCase() ||
           String(d.id || '').toUpperCase() === sn.toUpperCase()
  ) || (cleanIp ? store.biometric_devices.find((d) => String(d.ip || '').trim() === cleanIp) : null);

  // Passive Auto-Detect: quarantine unknown DeviceSN until admin approves it!
  if (!dev) {
    let pending = store.biometric_pending_devices.find((p) => String(p.serial_number || '').toUpperCase() === sn.toUpperCase());
    if (!pending) {
      pending = {
        serial_number: sn,
        protocol: proto,
        firmware: parsed?.firmware || 'M61BH',
        ip: remoteIp || '',
        first_seen_at: nowIso,
        last_seen_at: nowIso,
        seen_count: 1,
        sample_punches_blocked: (parsed?.punches || []).length
      };
      store.biometric_pending_devices.unshift(pending);
      if (store.biometric_pending_devices.length > 50) store.biometric_pending_devices.length = 50;
    } else {
      pending.last_seen_at = nowIso;
      pending.seen_count = Number(pending.seen_count || 0) + 1;
      if (remoteIp) pending.ip = remoteIp;
      if (parsed?.firmware) pending.firmware = parsed.firmware;
      pending.sample_punches_blocked = Number(pending.sample_punches_blocked || 0) + (parsed?.punches || []).length;
    }
    return { ok: true, quarantined: true, device_sn: sn, pending };
  }

  // Auto-clear stale pending quarantine entries matching this registered device or LAN IP
  if (store.biometric_pending_devices.length > 0) {
    const devSnUpper = String(dev.serial_number || '').toUpperCase();
    const snUpper = sn.toUpperCase();
    store.biometric_pending_devices = store.biometric_pending_devices.filter((p) => {
      const pSn = String(p.serial_number || '').toUpperCase();
      const pIp = String(p.ip || '').replace(/^::ffff:/, '').trim();
      if (pSn === snUpper || (devSnUpper && pSn === devSnUpper)) return false;
      if (cleanIp && pIp && pIp === cleanIp) return false;
      return true;
    });
  }

  // Update live metadata on registered device
  dev.last_seen_at = nowIso;
  if (remoteIp) dev.ip = remoteIp;
  if (parsed?.firmware && !dev.firmware) dev.firmware = parsed.firmware;

  if (!dev.active) {
    return { ok: true, paused: true, device_id: dev.id, device_sn: sn, processed: 0, results: [] };
  }

  const results = [];
  for (const p of (parsed?.punches || [])) {
    results.push(ingestLivePunch(store, {
      device: dev,
      pin: p.pin,
      timestamp: p.timestamp,
      verify_mode: p.verify_mode || 'face',
      in_out_mode: p.in_out_mode || 0
    }));
  }

  return {
    ok: true,
    quarantined: false,
    paused: false,
    device_id: dev.id,
    device_sn: sn,
    protocol: proto,
    processed: results.length,
    results
  };
}

module.exports = {
  extractXmlTag,
  normalizeEbknTimestamp,
  normalizeBiometricPin,
  decodeFkIoMode,
  decodeAttendStat,
  extractHybridJson,
  recordBioTraffic,
  getBioTrafficLog,
  parseAdmsAttlogText,
  decodeFkBinGLogArray,
  parseFkWebPayload,
  buildFkWebAck,
  buildFkWebHttpResponse,
  parseEbknXmlMessage,
  buildEbknXmlAck,
  buildGetAllGLogXml,
  buildLockControlXml,
  computeWsAcceptKey,
  encodeWsTextFrame,
  decodeWsFrame,
  registerWsDevice,
  unregisterWsDevice,
  getConnectedWsSerials,
  queueDeviceCommand,
  popDeviceCommand,
  fkByteSum16,
  buildFkAttendPacket,
  buildLfwAttendPacket,
  decodeFkAttendRecord12,
  parseFkAttendRecordsBuffer,
  pullViaFkAttendTcp,
  pullPunchesFromDevice,
  handleEbknEvent
};
