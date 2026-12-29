'use strict';

// Pure-Node.js EBKN / Realand BioFace M61 Protocol Adapter (Secureye S-FB3K / S-FB4K / M61BH / TerminalType=F500)
// Supports all 3 wire protocols from ebkn-m61-protocol with zero external npm dependencies:
//   1. FkWeb HTTP POST JSON (/ebkn)
//   2. WebSocket F500 (RFC 6455 + XML, default port 8089)
//   3. LogClient Raw TCP + XML stream (default port 5005)
// Includes Passive Auto-Detect Quarantine Queue for unregistered DeviceSN terminals.

const crypto = require('node:crypto');
const { ingestLivePunch } = require('./biometric_engine');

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
  return s;
}

// ---------- 1. FkWeb HTTP POST JSON (/ebkn) Parser ----------
function parseFkWebPayload(body, headers = {}) {
  const obj = (body && typeof body === 'object') ? body : {};
  const deviceSn = String(
    obj.DeviceSN || obj.device_sn || obj.dev_id || obj.fk_device_id || obj.sn ||
    headers['dev_id'] || headers['x-device-sn'] || headers['x-device-id'] || ''
  ).trim();

  const cmd = String(obj.cmd || obj.Cmd || obj.trans_cmd || headers['request_code'] || 'realtime_glog').trim();
  const transId = String(obj.trans_id || headers['trans_id'] || Date.now()).trim();
  const firmware = String(obj.fk_bin_data_lib || obj.firmware || obj.Firmware || 'M61BH').trim();

  const rawLogs = Array.isArray(obj.logs)
    ? obj.logs
    : Array.isArray(obj.records)
      ? obj.records
      : Array.isArray(obj.punches)
        ? obj.punches
        : (obj.user_id || obj.UserID || obj.pin || obj.enroll_id)
          ? [obj]
          : [];

  const punches = rawLogs.map((r) => ({
    pin: String(r.user_id || r.UserID || r.enroll_id || r.pin || r.EmpCode || '').trim(),
    timestamp: normalizeEbknTimestamp(r.io_time || r.DateTime || r.time || r.timestamp || r.verify_time),
    verify_mode: String(r.verify_mode || r.VerifyMode || 'face_or_finger').trim(),
    in_out_mode: Number(r.io_mode ?? r.InOut ?? r.in_out_mode ?? 0)
  })).filter((p) => p.pin);

  return {
    protocol: 'ebkn_fkweb',
    device_sn: deviceSn,
    cmd,
    trans_id: transId,
    firmware,
    punches
  };
}

function buildFkWebAck({ ok = true, transId = '', responseCode = 'OK', message = '' } = {}) {
  return {
    response_code: ok ? responseCode : 'ERROR',
    trans_id: String(transId || Date.now()),
    cmd_return_code: ok ? 'OK' : 'FAIL',
    message
  };
}

// ---------- 2. WebSocket F500 & 3. LogClient XML Parser ----------
function parseEbknXmlMessage(xml) {
  const text = String(xml || '').trim();
  if (!text) return null;

  const cmd = extractXmlTag(text, 'Request') || extractXmlTag(text, 'Cmd') || extractXmlTag(text, 'Event') || 'TimeLog';
  const deviceSn = extractXmlTag(text, 'DeviceSN') || extractXmlTag(text, 'TerminalID') || extractXmlTag(text, 'SN');
  const firmware = extractXmlTag(text, 'Firmware') || extractXmlTag(text, 'TerminalType') || 'M61BH';

  const punches = [];
  const logBlocks = [
    ...extractXmlBlocks(text, 'Log'),
    ...extractXmlBlocks(text, 'AttLog'),
    ...extractXmlBlocks(text, 'TimeLog')
  ];
  const targets = logBlocks.length > 0 ? logBlocks : [text];

  for (const blk of targets) {
    const pin = extractXmlTag(blk, 'UserID') || extractXmlTag(blk, 'PIN') || extractXmlTag(blk, 'EnrollID');
    const dt = extractXmlTag(blk, 'DateTime') || extractXmlTag(blk, 'Time') || extractXmlTag(blk, 'LogTime');
    if (pin && dt) {
      punches.push({
        pin,
        timestamp: normalizeEbknTimestamp(dt),
        verify_mode: extractXmlTag(blk, 'Action') || extractXmlTag(blk, 'VerifyMode') || 'face',
        in_out_mode: Number(extractXmlTag(blk, 'InOut') || extractXmlTag(blk, 'AttendStat') || 0)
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
  parseFkWebPayload,
  buildFkWebAck,
  parseEbknXmlMessage,
  buildEbknXmlAck,
  buildLockControlXml,
  computeWsAcceptKey,
  encodeWsTextFrame,
  decodeWsFrame,
  handleEbknEvent
};
