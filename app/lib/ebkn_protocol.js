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

function queueDeviceCommand(deviceSn, cmdType = 'GetAllGLog') {
  const sn = String(deviceSn || '').trim().toUpperCase();
  if (!sn) return null;
  const list = pendingDeviceCommands.get(sn) || [];
  const item = {
    id: `${Date.now()}${Math.floor(Math.random() * 1000)}`,
    type: cmdType,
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

// Extracts JSON from Secureye/EBKN FkWeb hybrid binary payloads:
//   [4-byte LE uint32 length][UTF-8 JSON][optional binary face photo / log tail]
function extractHybridJson(rawInput) {
  if (!rawInput) return null;
  if (Buffer.isBuffer(rawInput)) {
    if (rawInput.length >= 6) {
      const len = rawInput.readUInt32LE(0);
      if (len >= 2 && len <= rawInput.length - 4 && rawInput[4] === 0x7b) {
        const slice = rawInput.subarray(4, 4 + len).toString('utf8').replace(/\0+$/, '').trim();
        try {
          return { parsed: JSON.parse(slice), jsonText: slice };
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
  if (Buffer.isBuffer(body) || typeof body === 'string') {
    const hybrid = extractHybridJson(body);
    if (hybrid && hybrid.parsed && typeof hybrid.parsed === 'object') {
      obj = hybrid.parsed;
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

  const punches = rawLogs.map((r) => ({
    pin: normalizeBiometricPin(r.user_id || r.UserID || r.enroll_id || r.pin || r.EmpCode || ''),
    timestamp: normalizeEbknTimestamp(r.io_time || r.DateTime || r.time || r.timestamp || r.verify_time),
    verify_mode: String(r.verify_mode || r.VerifyMode || 'face_or_finger').trim(),
    in_out_mode: decodeFkIoMode(r.io_mode ?? r.InOut ?? r.in_out_mode ?? 0)
  })).filter((p) => p.pin);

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
    base.cmd_param = { begin_time: '', end_time: '' };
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
    const paramBuf = Buffer.from(JSON.stringify({ begin_time: '', end_time: '' }), 'utf8');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(paramBuf.length, 0);
    body = Buffer.concat([lenBuf, paramBuf]);
  }

  return { headers, body };
}

// ---------- 2. WebSocket F500 & 3. LogClient XML Parser ----------
function parseEbknXmlMessage(xml) {
  const text = String(xml || '').trim();
  if (!text) return null;

  const cmd = extractXmlTag(text, 'Request') || extractXmlTag(text, 'Response') || extractXmlTag(text, 'Cmd') || extractXmlTag(text, 'Event') || 'TimeLog';
  const deviceSn = extractXmlTag(text, 'DeviceSN') || extractXmlTag(text, 'TerminalID') || extractXmlTag(text, 'SN');
  const firmware = extractXmlTag(text, 'Firmware') || extractXmlTag(text, 'TerminalType') || 'M61BH';

  const punches = [];
  const logBlocks = [
    ...extractXmlBlocks(text, 'Log'),
    ...extractXmlBlocks(text, 'AttLog'),
    ...extractXmlBlocks(text, 'TimeLog'),
    ...extractXmlBlocks(text, 'GLog')
  ];
  const targets = logBlocks.length > 0 ? logBlocks : [text];

  for (const blk of targets) {
    const pin = normalizeBiometricPin(extractXmlTag(blk, 'UserID') || extractXmlTag(blk, 'PIN') || extractXmlTag(blk, 'EnrollID') || extractXmlTag(blk, 'ID'));
    const dt = extractXmlTag(blk, 'DateTime') || extractXmlTag(blk, 'Time') || extractXmlTag(blk, 'LogTime') || extractXmlTag(blk, 'VerifyTime');
    if (pin && dt) {
      punches.push({
        pin,
        timestamp: normalizeEbknTimestamp(dt),
        verify_mode: extractXmlTag(blk, 'Action') || extractXmlTag(blk, 'VerifyMode') || 'face',
        in_out_mode: decodeFkIoMode(extractXmlTag(blk, 'InOut') || extractXmlTag(blk, 'AttendStat') || 0)
      });
    }
  }

  return {
    protocol: 'ebkn_ws',
    device_sn: deviceSn,
    cmd,
    firmware,
    punches
  };
}

function buildEbknXmlAck(cmd = 'TimeLog', deviceSn = '', ok = true) {
  return `<Message><Response>${cmd}</Response><DeviceSN>${deviceSn}</DeviceSN><Result>${ok ? 'OK' : 'Fail'}</Result><ServerTime>${new Date().toISOString().slice(0, 19).replace('T', ' ')}</ServerTime></Message>`;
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

// ---------- Unified Multi-Protocol Pull Orchestrator ----------
async function pullPunchesFromDevice(device, { timeoutMs = 4500 } = {}) {
  const sn = String(device?.serial_number || device?.id || '').trim();
  const ip = String(device?.ip || '').trim();
  const port = Number(device?.port || 5005);
  const proto = String(device?.protocol || 'ebkn_fkweb');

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
          punches: directAttempt.punches,
          message: `Downloaded ${directAttempt.punches.length} punch(es) directly from ${device.name} (${ip}:${port}).`
        };
      }
    }

    const ebknAttempt = await pullViaEbknTcp(ip, port, sn, timeoutMs);
    if (ebknAttempt.ok && ebknAttempt.punches.length > 0) {
      return {
        ok: true,
        method: ebknAttempt.method,
        queued: false,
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
          punches: httpAttempt.punches,
          message: `Downloaded ${httpAttempt.punches.length} punch(es) via HTTP from ${device.name}.`
        };
      }
    }
  }

  // 3. Queue FkWeb / ADMS pull command for the device's next automatic heartbeat
  if (sn) {
    queueDeviceCommand(sn, 'GetAllGLog');
  }

  return {
    ok: true,
    method: 'push_command_queued',
    queued: true,
    punches: [],
    direct_tcp_connected: Boolean(directAttempt?.connected),
    diagnostic: directAttempt?.note || directAttempt?.error || '',
    message: directAttempt?.connected
      ? `Connected to ${ip}:${port} and queued GetAllGLog download command for ${sn}. Make sure on your Secureye device (Menu -> Comm -> Cloud Server Setting) Server IP points to this PC's LAN IP on port 8080 (FkWeb), 8089 (WebSocket), or 5005 (LogClient TCP) so the device pushes all logs immediately.`
      : `Queued GetAllGLog download command for ${sn}. It will download automatically on the device's next check-in.`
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

  // Match registered device by serial_number or id (case-insensitive)
  const dev = store.biometric_devices.find(
    (d) => String(d.serial_number || '').toUpperCase() === sn.toUpperCase() ||
           String(d.id || '').toUpperCase() === sn.toUpperCase()
  );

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
  extractHybridJson,
  recordBioTraffic,
  getBioTrafficLog,
  parseAdmsAttlogText,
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
  pullPunchesFromDevice,
  handleEbknEvent
};
