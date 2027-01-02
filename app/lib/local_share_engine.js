'use strict';

// Simple HR v3.7 Final Build — Zero-Config One-Click Local Network Share Engine
// 100% Zero External Dependencies · Cross-Platform (Windows 11 / macOS / Linux)
// Features:
//  - One-click LAN HTTP listener on the machine's active Wi-Fi/Ethernet IPv4 interface
//  - Automatic mDNS advertisement for http://hr.local (Apple dns-sd on macOS, Avahi on Linux, pure-Node RFC 6762 UDP 5353 on Windows/fallback)
//  - Opportunistic port-80 redirector (http://hr.local -> http://hr.local:<port>) when OS permits
//  - Live activity monitoring, connected device tracker, persistent log history & CSV export in ./data/local_share_logs.json
//  - Instant one-click disable that tears down LAN sockets & sends mDNS goodbye without interrupting 127.0.0.1

const http = require('node:http');
const dgram = require('node:dgram');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { DATA_DIR } = require('./db');

const LOGS_PATH = path.join(DATA_DIR, 'local_share_logs.json');
const DEFAULT_HOSTNAME = 'hr.local';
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
  port80Active: false,
  lanServer: null,
  port80Server: null,
  mdnsProc: null,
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

function detectLanInterfaces() {
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of (addrs || [])) {
      if (!a || a.internal) continue;
      const fam = typeof a.family === 'number' ? (a.family === 4 ? 'IPv4' : 'IPv6') : a.family;
      if (fam !== 'IPv4') continue;
      const ip = a.address;
      if (!ip || ip.startsWith('169.254.')) continue; // skip link-local
      let score = 10;
      const lower = name.toLowerCase();
      if (/^(en0|wi-fi|wifi|wlan0|wlp)/.test(lower)) score += 40;
      else if (/^(en1|eth0|ethernet|enp)/.test(lower)) score += 30;
      if (/docker|br-|veth|utun|tun|tap|vmnet|vbox|lo|awdl|llw|bridge/.test(lower)) score -= 35;
      if (ip.startsWith('192.168.')) score += 20;
      else if (ip.startsWith('10.')) score += 15;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score += 10;
      list.push({ name, address: ip, score });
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
  if (p === '/api/auth/login') return { category: 'auth', action: 'Signed In' };
  if (p === '/api/auth/logout') return { category: 'auth', action: 'Signed Out' };
  if (p === '/api/auth/me') return { category: 'auth', action: 'Verified Session' };
  if (p === '/api/bootstrap') return { category: 'view', action: 'Loaded Workspace Data' };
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
  // Skip noisy static assets and rapid live-log polling requests
  if (/\.(css|js|png|ico|svg|woff2?|jpg|jpeg|webp|json)$/i.test(p) && !p.startsWith('/api/')) return true;
  if (p === '/api/health' || p === '/api/local-share/status' || p === '/api/local-share/logs') return true;
  return false;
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
  header.writeUInt16BE(0, 0);      // ID = 0 (mDNS)
  header.writeUInt16BE(0x8400, 2); // QR=1 (Response), AA=1 (Authoritative)
  header.writeUInt16BE(0, 4);      // QDCOUNT = 0
  header.writeUInt16BE(1, 6);      // ANCOUNT = 1
  header.writeUInt16BE(0, 8);      // NSCOUNT = 0
  header.writeUInt16BE(0, 10);     // ARCOUNT = 0

  const nameBuf = encodeDnsName(hostname);
  const meta = Buffer.alloc(10);
  meta.writeUInt16BE(1, 0);        // Type A
  meta.writeUInt16BE(0x8001, 2);   // Class IN + cache-flush bit
  meta.writeUInt32BE(ttl >>> 0, 4);
  meta.writeUInt16BE(4, 8);        // RDLENGTH = 4
  const rdata = Buffer.from(octets);
  return Buffer.concat([header, nameBuf, meta, rdata]);
}

function parseMdnsQuestions(msg) {
  const names = [];
  if (!Buffer.isBuffer(msg) || msg.length < 12) return names;
  const flags = msg.readUInt16BE(2);
  if ((flags & 0x8000) !== 0) return names; // ignore responses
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
    offset += 4; // QTYPE + QCLASS
    if (labels.length && (qtype === 1 || qtype === 255)) {
      names.push(labels.join('.').toLowerCase());
    }
  }
  return names;
}

function startPureNodeMdns(hostname, ipv4) {
  return new Promise((resolve) => {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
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
      sock.on('message', (msg) => {
        const questions = parseMdnsQuestions(msg);
        const target = hostname.toLowerCase();
        if (questions.includes(target)) {
          const pkt = buildMdnsAResponse(hostname, ipv4, 120);
          if (pkt) {
            sock.send(pkt, 0, pkt.length, MDNS_PORT, MDNS_ADDR, (sendErr) => {
              if (sendErr) console.warn('[LocalShare] mDNS reply error:', sendErr.message);
            });
          }
        }
      });
      sock.bind(MDNS_PORT, () => {
        try {
          sock.setMulticastTTL(255);
          sock.setMulticastLoopback(true);
          sock.addMembership(MDNS_ADDR, ipv4);
          const announce = buildMdnsAResponse(hostname, ipv4, 120);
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

function startNativeMdnsProcess(hostname, ipv4, port) {
  return new Promise((resolve) => {
    let cmd = null;
    let args = [];
    let label = '';
    if (process.platform === 'darwin') {
      cmd = '/usr/bin/dns-sd';
      args = ['-P', 'Simple HR', '_http._tcp', 'local', String(port), hostname, ipv4, 'path=/'];
      label = 'Apple Bonjour (dns-sd)';
    } else if (process.platform === 'linux') {
      cmd = 'avahi-publish';
      args = ['-a', '-R', hostname, ipv4];
      label = 'Avahi mDNS (avahi-publish)';
    } else {
      return resolve({ ok: false, proc: null, label: '' });
    }
    try {
      const child = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: true, proc: child, label });
        }
      }, 250);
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

function stopMdns() {
  if (runtime.mdnsProc) {
    try { runtime.mdnsProc.kill('SIGTERM'); } catch (err) { console.warn('[LocalShare] mDNS proc stop:', err.message); }
    runtime.mdnsProc = null;
  }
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

function tryStartPort80Redirector(lanIp, targetPort, hostname) {
  return new Promise((resolve) => {
    try {
      const redir = http.createServer((req, res) => {
        const reqPath = req.url || '/';
        const dest = `http://${hostname}:${targetPort}${reqPath}`;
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

function listenLanServer(srv, lanIp, preferredPort) {
  return new Promise((resolve, reject) => {
    const candidates = [preferredPort, preferredPort + 1, preferredPort + 2, preferredPort + 3, preferredPort + 4, preferredPort + 5];
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        return reject(new Error(`Could not bind LAN port near ${preferredPort}`));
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
      srv.listen(p, lanIp);
    };
    tryNext();
  });
}

async function enableLocalShare({ requestHandler, primaryPort = 4321, actor = 'admin', role = 'super_admin', getSessionUser }) {
  if (runtime.enabled && runtime.lanServer && runtime.lanServer.listening) {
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
  const hostname = DEFAULT_HOSTNAME;

  const lanServer = http.createServer((req, res) => {
    const startMs = Date.now();
    const rawUrl = req.url || '/';
    let pathname = '/';
    try {
      pathname = new URL(rawUrl, `http://${hostname}:${runtime.lanPort}`).pathname;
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
  });

  lanServer.headersTimeout = 15000;
  lanServer.requestTimeout = 55000;
  lanServer.keepAliveTimeout = 5000;

  let boundPort;
  try {
    boundPort = await listenLanServer(lanServer, lanIp, Number(primaryPort) || 4321);
  } catch (err) {
    return { ok: false, error: `Failed to start LAN listener on ${lanIp}: ${err.message}` };
  }

  runtime.lanServer = lanServer;
  runtime.lanIp = lanIp;
  runtime.lanInterface = chosen.name;
  runtime.lanPort = boundPort;
  runtime.hostname = hostname;
  runtime.enabled = true;
  runtime.startedAt = new Date().toISOString();
  runtime.startedBy = actor;
  runtime.requestCount = 0;

  // Opportunistic port-80 redirector (so http://hr.local works without :4321 where OS allows)
  const p80 = await tryStartPort80Redirector(lanIp, boundPort, hostname);
  runtime.port80Active = p80.ok;
  runtime.port80Server = p80.server;

  // Start zero-config mDNS advertisement for hr.local
  const nativeMdns = await startNativeMdnsProcess(hostname, lanIp, boundPort);
  if (nativeMdns.ok) {
    runtime.mdnsProc = nativeMdns.proc;
    runtime.mdnsActive = true;
    runtime.mdnsMethod = nativeMdns.label;
    runtime.mdnsNote = `Advertising ${hostname} → ${lanIp} via ${nativeMdns.label}`;
  } else {
    const pureMdns = await startPureNodeMdns(hostname, lanIp);
    if (pureMdns.ok) {
      runtime.mdnsSocket = pureMdns.socket;
      runtime.mdnsActive = true;
      runtime.mdnsMethod = pureMdns.note;
      runtime.mdnsNote = `Advertising ${hostname} → ${lanIp} via ${pureMdns.note}`;
    } else {
      runtime.mdnsActive = false;
      runtime.mdnsMethod = 'Direct IP';
      runtime.mdnsNote = `mDNS unavailable (${pureMdns.note || 'OS restricted'}); use direct LAN URL http://${lanIp}:${boundPort}`;
    }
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
    lan_port: boundPort,
    hostname,
    primary_url: runtime.port80Active ? `http://${hostname}` : `http://${hostname}:${boundPort}`,
    fallback_url: `http://${lanIp}:${boundPort}`,
    mdns_method: runtime.mdnsMethod,
    requests: 0
  });
  if (store.sessions.length > MAX_SESSIONS) store.sessions.length = MAX_SESSIONS;

  appendEvent({
    session_id: sessionId,
    ip: lanIp,
    device: `${os.hostname()} (Host)`,
    method: 'SYSTEM',
    path: '/local-share/enable',
    category: 'system',
    action: `Local Share Enabled (${runtime.port80Active ? `http://${hostname}` : `http://${hostname}:${boundPort}`})`,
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
    try {
      if (typeof runtime.port80Server.closeAllConnections === 'function') runtime.port80Server.closeAllConnections();
      runtime.port80Server.close();
    } catch (err) {
      console.warn('[LocalShare] Port 80 close:', err.message);
    }
    runtime.port80Server = null;
    runtime.port80Active = false;
  }

  if (runtime.lanServer) {
    await new Promise((resolve) => {
      try {
        if (typeof runtime.lanServer.closeAllConnections === 'function') runtime.lanServer.closeAllConnections();
        runtime.lanServer.close(() => resolve());
        setTimeout(resolve, 600);
      } catch (err) {
        console.warn('[LocalShare] LAN server close:', err.message);
        resolve();
      }
    });
    runtime.lanServer = null;
  }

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
        method: 'SYSTEM',
        path: '/local-share/disable',
        category: 'system',
        action: 'Local Share Disabled (Network Access Closed)',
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
  const primaryUrl = runtime.enabled
    ? (runtime.port80Active ? `http://${runtime.hostname}` : `http://${runtime.hostname}:${activePort}`)
    : `http://${runtime.hostname}:${activePort}`;
  const fallbackUrl = activeIp ? `http://${activeIp}:${activePort}` : '';

  // Keep current session request count synced in memory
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
    port_80_active: runtime.port80Active,
    primary_url: primaryUrl,
    fallback_url: fallbackUrl,
    mdns_active: runtime.mdnsActive,
    mdns_method: runtime.mdnsMethod,
    mdns_note: runtime.mdnsNote,
    started_at: runtime.startedAt,
    started_by: runtime.startedBy,
    uptime_sec: runtime.enabled && runtime.startedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(runtime.startedAt)) / 1000)) : 0,
    interfaces: ifaces.map((i) => ({ name: i.name, address: i.address })),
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
  const header = ['Timestamp', 'IP Address', 'Device', 'User', 'Role', 'Category', 'Action', 'Method', 'Path', 'Status', 'Duration (ms)'];
  const lines = [header.join(',')];
  for (const ev of store.events) {
    lines.push([
      ev.ts, ev.ip, ev.device, ev.user, ev.role, ev.category, ev.action, ev.method, ev.path, ev.status, ev.duration_ms
    ].map(csvSafeCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

function shutdownLocalShare() {
  stopMdns();
  if (runtime.port80Server) {
    try {
      if (typeof runtime.port80Server.closeAllConnections === 'function') runtime.port80Server.closeAllConnections();
      runtime.port80Server.close();
    } catch (err) {
      console.warn('[LocalShare] Shutdown port 80:', err.message);
    }
    runtime.port80Server = null;
  }
  if (runtime.lanServer) {
    try {
      if (typeof runtime.lanServer.closeAllConnections === 'function') runtime.lanServer.closeAllConnections();
      runtime.lanServer.close();
    } catch (err) {
      console.warn('[LocalShare] Shutdown LAN server:', err.message);
    }
    runtime.lanServer = null;
  }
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
  runtime.activeSessionId = null;
}

module.exports = {
  DEFAULT_HOSTNAME,
  LOGS_PATH,
  detectLanInterfaces,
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
