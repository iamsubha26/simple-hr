'use strict';

// Simple HR v3.7 Final Build — Zero-Config One-Click Local Network Share Engine (HTTPS + HTTP)
// 100% Zero External Dependencies · Cross-Platform (Windows 11 / macOS / Linux)
// Features:
//  - Detects the true default-route LAN interface (macOS route / Linux ip route) AND binds ALL active LAN IPv4 interfaces
//  - Zero-config Local Root CA + SAN TLS Certificate generator (via system OpenSSL) for https://hr.local:4343 & https://<LAN-IP>:4343
//  - Simultaneous HTTP fallback listener on port 4321 across all active LAN interfaces
//  - Automatic mDNS advertisement for hr.local (Apple dns-sd on macOS, Avahi on Linux, pure-Node RFC 6762 UDP 5353 on Windows/fallback)
//  - Live activity monitoring, connected device tracker, persistent log history & CSV export in ./data/local_share_logs.json
//  - Instant one-click disable that tears down all LAN HTTP/HTTPS sockets & sends mDNS goodbye without interrupting 127.0.0.1

const http = require('node:http');
const https = require('node:https');
const dgram = require('node:dgram');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { DATA_DIR } = require('./db');

const LOGS_PATH = path.join(DATA_DIR, 'local_share_logs.json');
const CERTS_DIR = path.join(DATA_DIR, 'local_share_certs');
const CA_KEY_PATH = path.join(CERTS_DIR, 'simplehr-local-ca.key');
const CA_CERT_PATH = path.join(CERTS_DIR, 'simplehr-local-ca.crt');
const SRV_KEY_PATH = path.join(CERTS_DIR, 'server.key');
const SRV_CERT_PATH = path.join(CERTS_DIR, 'server.crt');
const SAN_META_PATH = path.join(CERTS_DIR, 'san_meta.json');

const DEFAULT_HOSTNAME = 'hr.local';
const DEFAULT_HTTPS_PORT = 4343;
const MAX_EVENTS = 1500;
const MAX_SESSIONS = 100;
const MDNS_ADDR = '224.0.0.251';
const MDNS_PORT = 5353;

const runtime = {
  enabled: false,
  hostname: DEFAULT_HOSTNAME,
  lanIp: '',
  lanInterface: '',
  lanPort: 4321,
  httpsPort: DEFAULT_HTTPS_PORT,
  httpsActive: false,
  httpsError: '',
  port80Active: false,
  boundIps: [],
  lanServers: [],
  httpsServers: [],
  port80Server: null,
  mdnsProcs: [],
  mdnsSocket: null,
  mdnsActive: false,
  mdnsMethod: 'none',
  mdnsNote: '',
  activeSessionId: null,
  startedAt: null,
  startedBy: null,
  requestCount: 0,
  allInterfaces: []
};

function ensureLogsFile() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(LOGS_PATH)) {
    const blank = {
      schema_version: 1,
      hostname: DEFAULT_HOSTNAME,
      sessions: [],
      events: []
    };
    fs.writeFileSync(LOGS_PATH, JSON.stringify(blank, null, 2), 'utf8');
    return blank;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(LOGS_PATH, 'utf8'));
    return {
      schema_version: 1,
      hostname: parsed.hostname || DEFAULT_HOSTNAME,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      events: Array.isArray(parsed.events) ? parsed.events : []
    };
  } catch (err) {
    console.warn('[LocalShare] Corrupted log file reset:', err.message);
    return { schema_version: 1, hostname: DEFAULT_HOSTNAME, sessions: [], events: [] };
  }
}

let _logCache = null;
let _saveTimer = null;

function getLogStore() {
  if (!_logCache) _logCache = ensureLogsFile();
  return _logCache;
}

function flushLogStoreNow() {
  if (_saveTimer) {
    clearTimeout(_saveTimer);
    _saveTimer = null;
  }
  try {
    const store = getLogStore();
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${LOGS_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, LOGS_PATH);
  } catch (err) {
    console.warn('[LocalShare] Unable to persist local share logs:', err.message);
  }
}

function scheduleLogFlush() {
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    flushLogStoreNow();
  }, 400);
  if (typeof _saveTimer.unref === 'function') _saveTimer.unref();
}

function appendEvent(evt, immediate = false) {
  const store = getLogStore();
  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    ts: new Date().toISOString(),
    session_id: evt.session_id || runtime.activeSessionId || null,
    ip: cleanIp(evt.ip || ''),
    device: evt.device || 'Unknown Device',
    protocol: evt.protocol || 'http',
    method: evt.method || 'GET',
    path: evt.path || '/',
    category: evt.category || 'view',
    action: evt.action || 'Activity',
    user: evt.user || 'Guest',
    role: evt.role || 'guest',
    status: Number(evt.status || 200),
    duration_ms: Math.max(0, Math.round(Number(evt.duration_ms || 0)))
  };
  store.events.unshift(entry);
  if (store.events.length > MAX_EVENTS) store.events.length = MAX_EVENTS;
  if (immediate) flushLogStoreNow();
  else scheduleLogFlush();
  return entry;
}

function cleanIp(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'unknown';
  if (s.startsWith('::ffff:')) return s.slice(7);
  if (s === '::1') return '127.0.0.1';
  return s;
}

function detectDefaultRouteInterface() {
  try {
    if (process.platform === 'darwin') {
      const out = execFileSync('/sbin/route', ['-n', 'get', 'default'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/interface:\s*(\S+)/i);
      if (m && m[1]) return m[1].trim();
    } else if (process.platform === 'linux') {
      const out = execFileSync('ip', ['route', 'show', 'default'], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/\bdev\s+(\S+)/i);
      if (m && m[1]) return m[1].trim();
    }
  } catch (err) {
    // Non-fatal fallback to interface heuristics
  }
  return '';
}

function detectLanInterfaces() {
  const defaultIface = detectDefaultRouteInterface();
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of (addrs || [])) {
      if (!a || a.internal) continue;
      const fam = typeof a.family === 'number' ? (a.family === 4 ? 'IPv4' : 'IPv6') : a.family;
      if (fam !== 'IPv4') continue;
      const ip = a.address;
      if (!ip || ip.startsWith('169.254.')) continue;
      const lower = name.toLowerCase();
      if (/docker|br-|veth|utun|tun|tap|vmnet|vbox|lo|awdl|llw|bridge/.test(lower)) continue;
      let score = 10;
      const isDefault = Boolean(defaultIface && name === defaultIface);
      if (isDefault) score += 100;
      if (/^(en0|wi-fi|wifi|wlan0|wlp)/.test(lower)) score += 40;
      else if (/^(en\d+|eth\d+|ethernet|enp)/.test(lower)) score += 30;
      if (ip.startsWith('192.168.')) score += 20;
      else if (ip.startsWith('10.')) score += 15;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 10;
      list.push({ name, address: ip, score, is_default_route: isDefault });
    }
  }
  list.sort((a, b) => b.score - a.score);
  return list;
}

function parseUserAgent(ua) {
  const s = String(ua || '');
  if (!s) return 'Unknown Device';
  let osName = 'Device';
  if (/iPhone/i.test(s)) osName = 'iPhone';
  else if (/iPad/i.test(s)) osName = 'iPad';
  else if (/Android/i.test(s)) osName = 'Android';
  else if (/Windows/i.test(s)) osName = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(s)) osName = 'Mac';
  else if (/Linux/i.test(s)) osName = 'Linux';

  let browser = '';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\/|CriOS/i.test(s)) browser = 'Chrome';
  else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s)) browser = 'Safari';
  else if (/curl/i.test(s)) browser = 'cURL';

  return browser ? `${osName} · ${browser}` : osName;
}

function classifyRequest(method, pathname, status) {
  const m = String(method || 'GET').toUpperCase();
  const p = String(pathname || '/');
  if (status >= 400) {
    if (p === '/api/auth/login') return { category: 'auth', action: 'Failed Sign-In Attempt' };
    if (status === 401 || status === 403) return { category: 'error', action: `Access Denied (${p})` };
    return { category: 'error', action: `Error ${status} on ${m} ${p}` };
  }
  if (p === '/' || p === '/index.html') return { category: 'view', action: 'Opened Simple HR App' };
  if (p === '/local-share/ca.crt') return { category: 'system', action: 'Downloaded HTTPS Root Certificate' };
  if (p === '/api/auth/login') return { category: 'auth', action: 'Signed In' };
  if (p === '/api/auth/logout') return { category: 'auth', action: 'Signed Out' };
  if (p === '/api/auth/me') return { category: 'auth', action: 'Verified Session' };
  if (p === '/api/bootstrap' || p === '/api/store') return { category: 'view', action: 'Loaded Workspace Data' };
  if (p === '/api/save') return { category: 'write', action: 'Saved Payroll / HR Changes' };
  if (p.startsWith('/api/reports/export')) return { category: 'export', action: 'Exported Report File' };
  if (p.startsWith('/api/reports/preview')) return { category: 'view', action: 'Previewed Report' };
  if (p.startsWith('/api/payslip')) return { category: 'export', action: 'Viewed / Downloaded Payslip' };
  if (p.startsWith('/api/employees/bulk-export')) return { category: 'export', action: 'Exported Employee Bulk Sheet' };
  if (p.startsWith('/api/employees/bulk-import')) return { category: 'write', action: 'Imported Employee Bulk Sheet' };
  if (p.startsWith('/api/employees')) return { category: m === 'GET' ? 'view' : 'write', action: m === 'GET' ? 'Viewed Employees' : 'Updated Employee Record' };
  if (p.startsWith('/api/attendance') || p.startsWith('/api/leaves')) return { category: m === 'GET' ? 'view' : 'write', action: m === 'GET' ? 'Viewed Attendance / Leaves' : 'Updated Attendance / Leaves' };
  if (p.startsWith('/api/payroll')) return { category: m === 'GET' ? 'view' : 'write', action: m === 'GET' ? 'Viewed Monthly Payroll' : 'Updated Payroll Workflow' };
  if (p.startsWith('/api/companies')) return { category: m === 'GET' ? 'view' : 'write', action: m === 'GET' ? 'Viewed Companies' : 'Updated Company / Branches' };
  if (p.startsWith('/api/compliance') || p.startsWith('/api/challan')) return { category: 'export', action: 'Accessed Tax & Compliance' };
  if (p.startsWith('/api/ai') || p.startsWith('/api/assistant')) return { category: 'view', action: 'Used Smart Assistant' };
  if (p.startsWith('/api/local-share')) return { category: 'system', action: 'Checked Local Share Status' };
  if (p.startsWith('/api/')) return { category: m === 'GET' ? 'view' : 'write', action: `${m} ${p}` };
  return { category: 'view', action: `Viewed ${p}` };
}

function shouldSkipLogging(pathname) {
  const p = String(pathname || '');
  if (/\.(css|js|png|ico|svg|woff2?|jpg|jpeg|webp|json)$/i.test(p) && !p.startsWith('/api/')) return true;
  if (p === '/api/health' || p === '/api/local-share/status' || p === '/api/local-share/logs') return true;
  return false;
}

// =========================================================================
// Zero-Config Local Root CA + SAN TLS Certificate Generator (HTTPS Support)
// =========================================================================
function findOpensslBinary() {
  const candidates = process.platform === 'win32'
    ? ['openssl.exe', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe', 'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe']
    : ['/opt/homebrew/bin/openssl', '/usr/local/bin/openssl', '/usr/bin/openssl', 'openssl'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore', timeout: 2000 });
      return bin;
    } catch (err) {
      // Try next candidate
    }
  }
  return null;
}

function ensureLocalShareCerts(lanIps = []) {
  const openssl = findOpensslBinary();
  if (!openssl) {
    return { ok: false, error: 'OpenSSL not found on this machine (HTTPS requires OpenSSL; HTTP remains active)' };
  }
  if (!fs.existsSync(CERTS_DIR)) fs.mkdirSync(CERTS_DIR, { recursive: true });

  const sortedIps = Array.from(new Set(['127.0.0.1', ...lanIps.filter(Boolean)])).sort();
  const sanSignature = `v2_365d|${DEFAULT_HOSTNAME}|${sortedIps.join(',')}`;

  // 1. Ensure persistent Local Root CA (valid 10 years)
  if (!fs.existsSync(CA_KEY_PATH) || !fs.existsSync(CA_CERT_PATH)) {
    const caConfPath = path.join(CERTS_DIR, 'ca.cnf');
    const caConf = [
      '[req]',
      'distinguished_name = dn',
      'x509_extensions = v3_ca',
      'prompt = no',
      '[dn]',
      'CN = Simple HR Local Share Root CA',
      'O = Simple HR',
      '[v3_ca]',
      'basicConstraints = critical,CA:TRUE',
      'keyUsage = critical,digitalSignature,cRLSign,keyCertSign',
      'subjectKeyIdentifier = hash'
    ].join('\n');
    fs.writeFileSync(caConfPath, caConf, 'utf8');
    try {
      execFileSync(openssl, ['genrsa', '-out', CA_KEY_PATH, '2048'], { stdio: 'ignore', timeout: 10000 });
      execFileSync(openssl, ['req', '-x509', '-new', '-nodes', '-key', CA_KEY_PATH, '-sha256', '-days', '3650', '-out', CA_CERT_PATH, '-config', caConfPath], { stdio: 'ignore', timeout: 10000 });
    } catch (err) {
      return { ok: false, error: `Root CA generation failed: ${err.message}` };
    } finally {
      try { fs.unlinkSync(caConfPath); } catch (uErr) { console.warn('[LocalShare] caConf cleanup:', uErr.message); }
    }
  }

  // 2. Check if server cert already covers current hostname + all active LAN IPs
  let existingSig = '';
  try {
    if (fs.existsSync(SAN_META_PATH)) {
      existingSig = JSON.parse(fs.readFileSync(SAN_META_PATH, 'utf8')).san_signature || '';
    }
  } catch (err) {
    existingSig = '';
  }

  if (!fs.existsSync(SRV_KEY_PATH) || !fs.existsSync(SRV_CERT_PATH) || existingSig !== sanSignature) {
    const extPath = path.join(CERTS_DIR, 'san.ext');
    const csrPath = path.join(CERTS_DIR, 'server.csr');
    const altNames = [`DNS.1 = ${DEFAULT_HOSTNAME}`, 'DNS.2 = localhost'];
    sortedIps.forEach((ip, idx) => altNames.push(`IP.${idx + 1} = ${ip}`));
    const extContent = [
      'authorityKeyIdentifier=keyid,issuer',
      'basicConstraints=CA:FALSE',
      'keyUsage = digitalSignature, nonRepudiation, keyEncipherment, dataEncipherment',
      'extendedKeyUsage = serverAuth',
      'subjectAltName = @alt_names',
      '[alt_names]',
      ...altNames
    ].join('\n');
    fs.writeFileSync(extPath, extContent, 'utf8');
    try {
      execFileSync(openssl, ['genrsa', '-out', SRV_KEY_PATH, '2048'], { stdio: 'ignore', timeout: 10000 });
      execFileSync(openssl, ['req', '-new', '-key', SRV_KEY_PATH, '-subj', `/CN=${DEFAULT_HOSTNAME}/O=Simple HR`, '-out', csrPath], { stdio: 'ignore', timeout: 10000 });
      execFileSync(openssl, ['x509', '-req', '-in', csrPath, '-CA', CA_CERT_PATH, '-CAkey', CA_KEY_PATH, '-CAcreateserial', '-out', SRV_CERT_PATH, '-days', '365', '-sha256', '-extfile', extPath], { stdio: 'ignore', timeout: 10000 });
      fs.writeFileSync(SAN_META_PATH, JSON.stringify({ san_signature: sanSignature, updated_at: new Date().toISOString() }, null, 2), 'utf8');
    } catch (err) {
      return { ok: false, error: `Server TLS cert generation failed: ${err.message}` };
    } finally {
      try { if (fs.existsSync(extPath)) fs.unlinkSync(extPath); } catch (uErr) { console.warn('[LocalShare] ext cleanup:', uErr.message); }
      try { if (fs.existsSync(csrPath)) fs.unlinkSync(csrPath); } catch (uErr) { console.warn('[LocalShare] csr cleanup:', uErr.message); }
    }
  }

  try {
    return {
      ok: true,
      key: fs.readFileSync(SRV_KEY_PATH),
      cert: fs.readFileSync(SRV_CERT_PATH),
      caPath: CA_CERT_PATH
    };
  } catch (err) {
    return { ok: false, error: `Unable to read generated certs: ${err.message}` };
  }
}

function getCaCertPath() {
  if (fs.existsSync(CA_CERT_PATH)) return CA_CERT_PATH;
  const ifaces = detectLanInterfaces();
  const res = ensureLocalShareCerts(ifaces.map((i) => i.address));
  return res.ok ? CA_CERT_PATH : null;
}

// =========================================================================
// Pure-Node RFC 6762 mDNS Packet Builder & Parser (Windows / Linux Fallback)
// =========================================================================
function encodeDnsName(hostname) {
  const parts = String(hostname || '').replace(/\.$/, '').split('.').filter(Boolean);
  const bufs = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'utf8');
    bufs.push(Buffer.from([b.length]), b);
  }
  bufs.push(Buffer.from([0]));
  return Buffer.concat(bufs);
}

function buildMdnsAResponse(hostname, ipv4, ttl = 120) {
  const octets = String(ipv4 || '').split('.').map((x) => Number(x) & 255);
  if (octets.length !== 4) return null;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(1, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);

  const nameBuf = encodeDnsName(hostname);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(1, 0);
  meta.writeUInt16BE(0x8001, 2);
  meta.writeUInt32BE(ttl >>> 0, 4);
  meta.writeUInt16BE(4, 8);
  const rdata = Buffer.from(octets);
  return Buffer.concat([header, nameBuf, meta, rdata]);
}

function parseMdnsQuestions(msg) {
  const names = [];
  if (!Buffer.isBuffer(msg) || msg.length < 12) return names;
  const flags = msg.readUInt16BE(2);
  if ((flags & 0x8000) !== 0) return names;
  const qdcount = msg.readUInt16BE(4);
  let offset = 12;
  for (let i = 0; i < qdcount && offset < msg.length; i++) {
    const labels = [];
    let guard = 0;
    while (offset < msg.length && guard < 64) {
      guard += 1;
      const len = msg[offset];
      if (len === 0) {
        offset += 1;
        break;
      }
      if ((len & 0xc0) === 0xc0) {
        offset += 2;
        break;
      }
      offset += 1;
      if (offset + len > msg.length) break;
      labels.push(msg.slice(offset, offset + len).toString('utf8'));
      offset += len;
    }
    if (offset + 4 > msg.length) break;
    const qtype = msg.readUInt16BE(offset);
    offset += 4;
    if (labels.length && (qtype === 1 || qtype === 255)) {
      names.push(labels.join('.').toLowerCase());
    }
  }
  return names;
}

function startPureNodeMdns(hostname, primaryIp, allIps = []) {
  return new Promise((resolve) => {
    try {
      let sock;
      try {
        sock = dgram.createSocket({ type: 'udp4', reuseAddr: true, reusePort: true });
      } catch (rpErr) {
        sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      }
      let settled = false;
      const finish = (ok, note) => {
        if (settled) return;
        settled = true;
        resolve({ ok, note, socket: ok ? sock : null });
      };
      sock.on('error', (err) => {
        if (!settled) {
          try { sock.close(); } catch (closeErr) { console.warn('[LocalShare] mDNS socket close:', closeErr.message); }
          finish(false, err.code || err.message);
        }
      });
      sock.on('message', (msg, rinfo) => {
        const questions = parseMdnsQuestions(msg);
        const target = hostname.toLowerCase();
        if (questions.includes(target)) {
          const pkt = buildMdnsAResponse(hostname, primaryIp, 120);
          if (pkt) {
            sock.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_ADDR, (sendErr) => {
              if (sendErr) console.warn('[LocalShare] mDNS multicast reply error:', sendErr.message);
            });
            if (rinfo && rinfo.address && rinfo.port) {
              sock.send(pkt, 0, pkt.length, rinfo.port, rinfo.address, (uErr) => {
                if (uErr) console.warn('[LocalShare] mDNS unicast reply error:', uErr.message);
              });
            }
          }
        }
      });
      sock.bind(MDNS_PORT, () => {
        try {
          sock.setMulticastTTL(255);
          sock.setMulticastLoopback(true);
          const ips = allIps.length ? allIps : [primaryIp];
          for (const ip of ips) {
            try { sock.addMembership(MDNS_ADDR, ip); } catch (mJoinErr) { console.warn('[LocalShare] mDNS join skip:', mJoinErr.message); }
          }
          const announce = buildMdnsAResponse(hostname, primaryIp, 120);
          if (announce) {
            sock.send(announce, 0, announce.length, MDNS_PORT, MDNS_ADDR, (err) => {
              if (err) console.warn('[LocalShare] mDNS announce warning:', err.message);
            });
          }
          finish(true, 'Built-in RFC 6762 mDNS Responder (UDP 5353)');
        } catch (mErr) {
          try { sock.close(); } catch (closeErr) { console.warn('[LocalShare] mDNS cleanup:', closeErr.message); }
          finish(false, mErr.message);
        }
      });
    } catch (err) {
      resolve({ ok: false, note: err.message, socket: null });
    }
  });
}

function spawnMdnsHelper(cmd, args, label) {
  return new Promise((resolve) => {
    try {
      const child = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: true, proc: child, label });
        }
      }, 220);
      if (typeof timer.unref === 'function') timer.unref();
      child.on('error', () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve({ ok: false, proc: null, label: '' });
        }
      });
      child.on('exit', (code) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve({ ok: false, proc: null, label: `exit ${code}` });
        }
      });
    } catch (err) {
      resolve({ ok: false, proc: null, label: err.message });
    }
  });
}

async function startNativeMdnsProcess(hostname, ipv4, httpPort, httpsPort, httpsActive) {
  if (process.platform === 'darwin') {
    // Register ONLY the active default-route LAN IP so mDNSResponder has a single clean A record with zero name conflict
    const res = await spawnMdnsHelper(
      '/usr/bin/dns-sd',
      ['-P', 'Simple HR', httpsActive ? '_https._tcp' : '_http._tcp', 'local', String(httpsActive ? httpsPort : httpPort), hostname, ipv4, 'path=/'],
      'Apple Bonjour (dns-sd)'
    );
    return { ok: res.ok, procs: res.proc ? [res.proc] : [], label: 'Apple Bonjour (dns-sd)' };
  }
  if (process.platform === 'linux') {
    const av = await spawnMdnsHelper('avahi-publish', ['-a', '-R', hostname, ipv4], 'Avahi mDNS (avahi-publish)');
    return { ok: av.ok, procs: av.proc ? [av.proc] : [], label: av.label };
  }
  return { ok: false, procs: [], label: '' };
}

function stopMdns() {
  for (const proc of runtime.mdnsProcs) {
    try { proc.kill('SIGTERM'); } catch (err) { console.warn('[LocalShare] mDNS proc stop:', err.message); }
  }
  runtime.mdnsProcs = [];
  if (runtime.mdnsSocket) {
    try {
      if (runtime.lanIp) {
        const goodbye = buildMdnsAResponse(runtime.hostname, runtime.lanIp, 0);
        if (goodbye) {
          runtime.mdnsSocket.send(goodbye, 0, goodbye.length, MDNS_PORT, MDNS_ADDR, () => {});
        }
      }
      runtime.mdnsSocket.close();
    } catch (err) {
      console.warn('[LocalShare] mDNS socket close:', err.message);
    }
    runtime.mdnsSocket = null;
  }
  runtime.mdnsActive = false;
  runtime.mdnsMethod = 'none';
  runtime.mdnsNote = '';
}

function tryStartPort80Redirector(lanIp, targetUrlBase) {
  return new Promise((resolve) => {
    try {
      const redir = http.createServer((req, res) => {
        const reqPath = req.url || '/';
        const dest = `${targetUrlBase}${reqPath}`;
        res.writeHead(302, { Location: dest, 'Cache-Control': 'no-store' });
        res.end();
      });
      redir.on('error', () => resolve({ ok: false, server: null }));
      redir.listen(80, lanIp, () => resolve({ ok: true, server: redir }));
    } catch (err) {
      resolve({ ok: false, server: null });
    }
  });
}

function listenOnIp(srv, ip, preferredPort) {
  return new Promise((resolve, reject) => {
    const candidates = [preferredPort, preferredPort + 1, preferredPort + 2, preferredPort + 3];
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        return reject(new Error(`Could not bind port near ${preferredPort} on ${ip}`));
      }
      const p = candidates[idx++];
      const onError = (err) => {
        srv.removeListener('listening', onListen);
        if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          tryNext();
        } else {
          reject(err);
        }
      };
      const onListen = () => {
        srv.removeListener('error', onError);
        resolve(p);
      };
      srv.once('error', onError);
      srv.once('listening', onListen);
      srv.listen(p, ip);
    };
    tryNext();
  });
}

function createInstrumentedHandler({ protocol, requestHandler, getSessionUser }) {
  return (req, res) => {
    const startMs = Date.now();
    const rawUrl = req.url || '/';
    let pathname = '/';
    try {
      pathname = new URL(rawUrl, `${protocol}://${runtime.hostname}:${protocol === 'https' ? runtime.httpsPort : runtime.lanPort}`).pathname;
    } catch (uErr) {
      pathname = rawUrl.split('?')[0] || '/';
    }
    const clientIp = cleanIp(req.socket?.remoteAddress || '');
    const device = parseUserAgent(req.headers['user-agent']);

    res.on('finish', () => {
      if (shouldSkipLogging(pathname)) return;
      runtime.requestCount += 1;
      let user = 'Guest';
      let userRole = 'guest';
      try {
        if (typeof getSessionUser === 'function') {
          const sessUser = getSessionUser(req);
          if (sessUser) {
            user = sessUser.name || sessUser.username || 'User';
            userRole = sessUser.role || 'user';
          }
        }
      } catch (sErr) {
        console.warn('[LocalShare] Session lookup warning:', sErr.message);
      }
      const cls = classifyRequest(req.method, pathname, res.statusCode);
      appendEvent({
        ip: clientIp,
        device,
        protocol,
        method: req.method,
        path: pathname,
        category: cls.category,
        action: cls.action,
        user,
        role: userRole,
        status: res.statusCode,
        duration_ms: Date.now() - startMs
      });
    });

    requestHandler(req, res);
  };
}

function closeServerList(list) {
  return Promise.all((list || []).map((srv) => new Promise((resolve) => {
    try {
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
      srv.close(() => resolve());
      setTimeout(resolve, 500);
    } catch (err) {
      console.warn('[LocalShare] Server close:', err.message);
      resolve();
    }
  })));
}

async function enableLocalShare({ requestHandler, primaryPort = 4321, actor = 'admin', role = 'super_admin', getSessionUser }) {
  if (runtime.enabled && runtime.lanServers.length > 0) {
    return { ok: true, already_enabled: true, status: getLocalShareStatus() };
  }

  const ifaces = detectLanInterfaces();
  runtime.allInterfaces = ifaces;
  if (!ifaces.length) {
    return {
      ok: false,
      error: 'No active Wi-Fi or Ethernet network detected on this computer. Connect to your local Wi-Fi/LAN and click Enable again.'
    };
  }

  const chosen = ifaces[0];
  const lanIp = chosen.address;
  const allIps = ifaces.map((i) => i.address);
  const hostname = DEFAULT_HOSTNAME;

  // 1. Bind HTTP listener on ALL active LAN IPv4 interfaces
  const httpHandler = createInstrumentedHandler({ protocol: 'http', requestHandler, getSessionUser });
  const httpServers = [];
  const boundIps = [];
  let boundHttpPort = Number(primaryPort) || 4321;

  for (const iface of ifaces) {
    const srv = http.createServer(httpHandler);
    srv.headersTimeout = 15000;
    srv.requestTimeout = 55000;
    srv.keepAliveTimeout = 5000;
    try {
      const p = await listenOnIp(srv, iface.address, boundHttpPort);
      if (iface.address === lanIp) boundHttpPort = p;
      httpServers.push(srv);
      boundIps.push(iface.address);
    } catch (err) {
      console.warn(`[LocalShare] HTTP bind skipped on ${iface.address}:`, err.message);
    }
  }

  if (!httpServers.length) {
    return { ok: false, error: `Failed to start LAN HTTP listener on ${lanIp}` };
  }

  // 2. Generate zero-config Local CA + SAN TLS cert and bind HTTPS on ALL active LAN IPv4 interfaces
  const httpsServers = [];
  let httpsActive = false;
  let httpsError = '';
  let boundHttpsPort = DEFAULT_HTTPS_PORT;

  const certRes = ensureLocalShareCerts(boundIps);
  if (certRes.ok) {
    const httpsHandler = createInstrumentedHandler({ protocol: 'https', requestHandler, getSessionUser });
    for (const ip of boundIps) {
      try {
        const tlsSrv = https.createServer({ key: certRes.key, cert: certRes.cert }, httpsHandler);
        tlsSrv.headersTimeout = 15000;
        tlsSrv.requestTimeout = 55000;
        tlsSrv.keepAliveTimeout = 5000;
        const hp = await listenOnIp(tlsSrv, ip, boundHttpsPort);
        if (ip === lanIp) boundHttpsPort = hp;
        httpsServers.push(tlsSrv);
      } catch (err) {
        console.warn(`[LocalShare] HTTPS bind skipped on ${ip}:`, err.message);
      }
    }
    httpsActive = httpsServers.length > 0;
    if (!httpsActive) httpsError = 'Could not bind HTTPS port 4343';
  } else {
    httpsError = certRes.error || 'TLS cert unavailable';
  }

  runtime.lanServers = httpServers;
  runtime.httpsServers = httpsServers;
  runtime.boundIps = boundIps;
  runtime.lanIp = lanIp;
  runtime.lanInterface = chosen.name;
  runtime.lanPort = boundHttpPort;
  runtime.httpsPort = boundHttpsPort;
  runtime.httpsActive = httpsActive;
  runtime.httpsError = httpsError;
  runtime.hostname = hostname;
  runtime.enabled = true;
  runtime.startedAt = new Date().toISOString();
  runtime.startedBy = actor;
  runtime.requestCount = 0;

  // 3. Opportunistic port-80 redirector (http://hr.local -> https://hr.local:4343 or http://hr.local:4321)
  const preferredUrlBase = httpsActive ? `https://${hostname}:${boundHttpsPort}` : `http://${hostname}:${boundHttpPort}`;
  const p80 = await tryStartPort80Redirector(lanIp, preferredUrlBase);
  runtime.port80Active = p80.ok;
  runtime.port80Server = p80.server;

  // 4. Start zero-config mDNS advertisement for hr.local -> active default-route LAN IP (both native Bonjour + pure-Node UDP 5353 responder)
  const nativeMdns = await startNativeMdnsProcess(hostname, lanIp, boundHttpPort, boundHttpsPort, httpsActive);
  const pureMdns = await startPureNodeMdns(hostname, lanIp, [lanIp]);
  if (nativeMdns.ok) runtime.mdnsProcs = nativeMdns.procs;
  if (pureMdns.ok) runtime.mdnsSocket = pureMdns.socket;
  if (nativeMdns.ok && pureMdns.ok) {
    runtime.mdnsActive = true;
    runtime.mdnsMethod = `${nativeMdns.label} + UDP 5353`;
    runtime.mdnsNote = `Advertising ${hostname} → ${lanIp} (${chosen.name}) via Bonjour + built-in mDNS`;
  } else if (nativeMdns.ok) {
    runtime.mdnsActive = true;
    runtime.mdnsMethod = nativeMdns.label;
    runtime.mdnsNote = `Advertising ${hostname} → ${lanIp} (${chosen.name}) via ${nativeMdns.label}`;
  } else if (pureMdns.ok) {
    runtime.mdnsActive = true;
    runtime.mdnsMethod = pureMdns.note;
    runtime.mdnsNote = `Advertising ${hostname} → ${lanIp} (${chosen.name}) via ${pureMdns.note}`;
  } else {
    runtime.mdnsActive = false;
    runtime.mdnsMethod = 'Direct IP';
    runtime.mdnsNote = `mDNS unavailable (${pureMdns.note || 'OS restricted'}); use Direct LAN IP ${lanIp}`;
  }

  const sessionId = `ls_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  runtime.activeSessionId = sessionId;

  const store = getLogStore();
  store.sessions.unshift({
    id: sessionId,
    started_at: runtime.startedAt,
    ended_at: null,
    started_by: actor,
    ended_by: null,
    lan_ip: lanIp,
    lan_port: boundHttpPort,
    https_port: httpsActive ? boundHttpsPort : null,
    https_active: httpsActive,
    hostname,
    primary_url: httpsActive ? `https://${hostname}:${boundHttpsPort}` : `http://${hostname}:${boundHttpPort}`,
    fallback_url: httpsActive ? `https://${lanIp}:${boundHttpsPort}` : `http://${lanIp}:${boundHttpPort}`,
    mdns_method: runtime.mdnsMethod,
    requests: 0
  });
  if (store.sessions.length > MAX_SESSIONS) store.sessions.length = MAX_SESSIONS;

  appendEvent({
    session_id: sessionId,
    ip: lanIp,
    device: `${os.hostname()} (Host)`,
    protocol: httpsActive ? 'https' : 'http',
    method: 'SYSTEM',
    path: '/local-share/enable',
    category: 'system',
    action: `Local Share Enabled (${httpsActive ? `HTTPS :${boundHttpsPort} + ` : ''}HTTP :${boundHttpPort} on ${boundIps.join(', ')})`,
    user: actor,
    role,
    status: 200,
    duration_ms: 0
  }, true);

  return { ok: true, status: getLocalShareStatus() };
}

async function disableLocalShare({ actor = 'admin', role = 'super_admin', silent = false } = {}) {
  const wasEnabled = runtime.enabled;
  const prevSessionId = runtime.activeSessionId;
  const prevIp = runtime.lanIp;

  stopMdns();

  if (runtime.port80Server) {
    await closeServerList([runtime.port80Server]);
    runtime.port80Server = null;
    runtime.port80Active = false;
  }

  await closeServerList(runtime.httpsServers);
  runtime.httpsServers = [];
  runtime.httpsActive = false;

  await closeServerList(runtime.lanServers);
  runtime.lanServers = [];
  runtime.boundIps = [];

  runtime.enabled = false;
  runtime.activeSessionId = null;

  if (wasEnabled && prevSessionId) {
    const store = getLogStore();
    const sess = store.sessions.find((s) => s.id === prevSessionId);
    if (sess) {
      sess.ended_at = new Date().toISOString();
      sess.ended_by = actor;
      sess.requests = runtime.requestCount;
    }
    if (!silent) {
      appendEvent({
        session_id: prevSessionId,
        ip: prevIp || '127.0.0.1',
        device: `${os.hostname()} (Host)`,
        protocol: 'system',
        method: 'SYSTEM',
        path: '/local-share/disable',
        category: 'system',
        action: 'Local Share Disabled (HTTP & HTTPS Network Access Closed)',
        user: actor,
        role,
        status: 200,
        duration_ms: 0
      }, true);
    } else {
      flushLogStoreNow();
    }
  }

  runtime.startedAt = null;
  runtime.startedBy = null;
  runtime.requestCount = 0;

  return { ok: true, status: getLocalShareStatus() };
}

function buildConnectedDevices(events, activeSessionId) {
  const map = new Map();
  const now = Date.now();
  for (const ev of events) {
    if (activeSessionId && ev.session_id !== activeSessionId) continue;
    if (ev.method === 'SYSTEM') continue;
    const key = ev.ip || 'unknown';
    const existing = map.get(key);
    const tsMs = Date.parse(ev.ts) || 0;
    if (!existing) {
      map.set(key, {
        ip: key,
        device: ev.device,
        last_user: ev.user,
        last_role: ev.role,
        last_action: ev.action,
        last_seen: ev.ts,
        online: (now - tsMs) <= 5 * 60 * 1000,
        requests: 1
      });
    } else {
      existing.requests += 1;
      if (existing.last_user === 'Guest' && ev.user && ev.user !== 'Guest') {
        existing.last_user = ev.user;
        existing.last_role = ev.role;
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => Date.parse(b.last_seen) - Date.parse(a.last_seen));
}

function getLocalShareStatus() {
  const store = getLogStore();
  const ifaces = detectLanInterfaces();
  const activeIp = runtime.enabled ? runtime.lanIp : (ifaces[0]?.address || '');
  const activePort = runtime.enabled ? runtime.lanPort : 4321;
  const activeHttpsPort = runtime.enabled ? runtime.httpsPort : DEFAULT_HTTPS_PORT;

  const httpsHostUrl = `https://${runtime.hostname}:${activeHttpsPort}`;
  const httpHostUrl = `http://${runtime.hostname}:${activePort}`;
  const primaryUrl = runtime.enabled
    ? (runtime.httpsActive ? httpsHostUrl : httpHostUrl)
    : httpsHostUrl;
  const fallbackUrl = activeIp
    ? (runtime.httpsActive ? `https://${activeIp}:${activeHttpsPort}` : `http://${activeIp}:${activePort}`)
    : '';

  const allUrls = ifaces.map((i) => ({
    iface: i.name,
    ip: i.address,
    is_default: Boolean(i.is_default_route),
    https_url: `https://${i.address}:${activeHttpsPort}`,
    http_url: `http://${i.address}:${activePort}`
  }));

  if (runtime.enabled && runtime.activeSessionId) {
    const curSess = store.sessions.find((s) => s.id === runtime.activeSessionId);
    if (curSess) curSess.requests = runtime.requestCount;
  }

  const connectedDevices = runtime.enabled ? buildConnectedDevices(store.events, runtime.activeSessionId) : [];
  const allDevices = buildConnectedDevices(store.events, null);
  const now = Date.now();
  const errorsCount = store.events.filter((e) => e.category === 'error' || e.status >= 400).length;
  const last5mCount = store.events.filter((e) => e.method !== 'SYSTEM' && (now - (Date.parse(e.ts) || 0)) <= 5 * 60 * 1000).length;

  return {
    enabled: runtime.enabled,
    hostname: runtime.hostname,
    lan_ip: activeIp,
    lan_interface: runtime.enabled ? runtime.lanInterface : (ifaces[0]?.name || ''),
    lan_port: activePort,
    https_port: activeHttpsPort,
    https_active: runtime.httpsActive,
    https_error: runtime.httpsError,
    ca_cert_available: fs.existsSync(CA_CERT_PATH),
    port_80_active: runtime.port80Active,
    primary_url: primaryUrl,
    https_url: httpsHostUrl,
    http_url: httpHostUrl,
    fallback_url: fallbackUrl,
    all_urls: allUrls,
    bound_ips: runtime.boundIps,
    mdns_active: runtime.mdnsActive,
    mdns_method: runtime.mdnsMethod,
    mdns_note: runtime.mdnsNote,
    started_at: runtime.startedAt,
    started_by: runtime.startedBy,
    uptime_sec: runtime.enabled && runtime.startedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(runtime.startedAt)) / 1000)) : 0,
    interfaces: ifaces.map((i) => ({ name: i.name, address: i.address, is_default: Boolean(i.is_default_route) })),
    connected_devices: connectedDevices,
    stats: {
      session_requests: runtime.requestCount,
      total_logged_events: store.events.length,
      total_sessions: store.sessions.length,
      active_devices_now: connectedDevices.filter((d) => d.online).length,
      known_devices_total: allDevices.length,
      requests_last_5m: last5mCount,
      errors_count: errorsCount
    },
    recent_events: store.events.slice(0, 120),
    sessions: store.sessions.slice(0, 30)
  };
}

function getLocalShareLogs({ search = '', category = 'ALL', limit = 250 } = {}) {
  const store = getLogStore();
  const q = String(search || '').trim().toLowerCase();
  const cat = String(category || 'ALL').toLowerCase();
  const max = Math.min(Math.max(Number(limit) || 250, 10), MAX_EVENTS);
  const filtered = store.events.filter((ev) => {
    if (cat !== 'all' && String(ev.category || '').toLowerCase() !== cat) return false;
    if (!q) return true;
    return [ev.ip, ev.device, ev.user, ev.role, ev.action, ev.path, ev.method, String(ev.status)]
      .some((v) => String(v || '').toLowerCase().includes(q));
  });
  return {
    ok: true,
    total_matched: filtered.length,
    total_stored: store.events.length,
    events: filtered.slice(0, max)
  };
}

function clearLocalShareLogs({ actor = 'admin', role = 'super_admin' } = {}) {
  const store = getLogStore();
  store.events = [];
  if (!runtime.enabled) {
    store.sessions = [];
  } else {
    store.sessions = store.sessions.filter((s) => s.id === runtime.activeSessionId);
  }
  appendEvent({
    ip: '127.0.0.1',
    device: `${os.hostname()} (Host)`,
    protocol: 'system',
    method: 'SYSTEM',
    path: '/local-share/logs/clear',
    category: 'system',
    action: 'Cleared Local Share Log History',
    user: actor,
    role,
    status: 200,
    duration_ms: 0
  }, true);
  return { ok: true, status: getLocalShareStatus() };
}

function csvSafeCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function exportLocalShareLogsCsv() {
  const store = getLogStore();
  const header = ['Timestamp', 'Protocol', 'IP Address', 'Device', 'User', 'Role', 'Category', 'Action', 'Method', 'Path', 'Status', 'Duration (ms)'];
  const lines = [header.join(',')];
  for (const ev of store.events) {
    lines.push([
      ev.ts, ev.protocol || 'http', ev.ip, ev.device, ev.user, ev.role, ev.category, ev.action, ev.method, ev.path, ev.status, ev.duration_ms
    ].map(csvSafeCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function shutdownLocalShare() {
  stopMdns();
  for (const srv of [...runtime.httpsServers, ...runtime.lanServers, ...(runtime.port80Server ? [runtime.port80Server] : [])]) {
    try {
      if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
      srv.close();
    } catch (err) {
      console.warn('[LocalShare] Shutdown close:', err.message);
    }
  }
  runtime.httpsServers = [];
  runtime.lanServers = [];
  runtime.port80Server = null;
  runtime.boundIps = [];
  if (runtime.enabled && runtime.activeSessionId) {
    const store = getLogStore();
    const sess = store.sessions.find((s) => s.id === runtime.activeSessionId);
    if (sess && !sess.ended_at) {
      sess.ended_at = new Date().toISOString();
      sess.ended_by = 'system_shutdown';
      sess.requests = runtime.requestCount;
    }
    flushLogStoreNow();
  }
  runtime.enabled = false;
  runtime.httpsActive = false;
  runtime.activeSessionId = null;
}

module.exports = {
  DEFAULT_HOSTNAME,
  DEFAULT_HTTPS_PORT,
  LOGS_PATH,
  CERTS_DIR,
  detectDefaultRouteInterface,
  detectLanInterfaces,
  ensureLocalShareCerts,
  getCaCertPath,
  parseUserAgent,
  classifyRequest,
  buildMdnsAResponse,
  parseMdnsQuestions,
  enableLocalShare,
  disableLocalShare,
  getLocalShareStatus,
  getLocalShareLogs,
  clearLocalShareLogs,
  exportLocalShareLogsCsv,
  shutdownLocalShare
};
