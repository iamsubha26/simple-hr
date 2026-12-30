'use strict';

// Zero-Dependency Local Network (LAN) Auto-Discovery & TCP Reachability Engine
// Works identically on macOS, Windows, and Linux using Node.js built-ins (node:os, node:net).

const os = require('node:os');
const net = require('node:net');

const DEFAULT_BIO_PORTS = [5005, 4370, 8089, 8080, 80];

function getLocalNetworkInfo() {
  const ifaces = os.networkInterfaces();
  const lanIps = [];

  for (const [name, list] of Object.entries(ifaces)) {
    for (const info of (list || [])) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        const parts = info.address.split('.');
        const subnet = parts.length === 4 ? `${parts[0]}.${parts[1]}.${parts[2]}` : '';
        lanIps.push({
          interface: name,
          ip: info.address,
          netmask: info.netmask || '255.255.255.0',
          subnet,
          cidr: subnet ? `${subnet}.0/24` : ''
        });
      }
    }
  }

  return {
    primary_ip: lanIps[0]?.ip || '127.0.0.1',
    primary_subnet: lanIps[0]?.subnet || '',
    primary_cidr: lanIps[0]?.cidr || '',
    interfaces: lanIps
  };
}

function probeTcpPort(ip, port, timeoutMs = 420) {
  return new Promise((resolve) => {
    const start = Date.now();
    const sock = new net.Socket();
    let settled = false;

    const finish = (open) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch (sockErr) {
        console.warn('[SimpleHR:lan] Socket destroy warning:', sockErr?.message || sockErr);
      }
      resolve({ port, open, latency_ms: open ? Math.max(1, Date.now() - start) : null });
    };

    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    try {
      sock.connect(Number(port), String(ip));
    } catch (_) {
      finish(false);
    }
  });
}

async function pingDevice(ip, port = 5005, timeoutMs = 1200) {
  if (!ip || !/^(\d{1,3}\.){3}\d{1,3}$/.test(String(ip).trim())) {
    return { ok: false, reachable: false, error: 'Invalid IPv4 address' };
  }
  const res = await probeTcpPort(String(ip).trim(), Number(port) || 5005, timeoutMs);
  return {
    ok: true,
    ip: String(ip).trim(),
    port: Number(port) || 5005,
    reachable: res.open,
    latency_ms: res.latency_ms,
    checked_at: new Date().toISOString()
  };
}

function classifyDeviceFromPorts(openPorts) {
  const has = (p) => openPorts.includes(p);
  if (has(5005) || has(8089)) {
    return { family: 'Secureye / EBKN M61', suggested_protocol: has(8089) ? 'ebkn_ws' : 'ebkn_fkweb', confidence: 'high' };
  }
  if (has(4370)) {
    return { family: 'ZKTeco / eSSL Terminal', suggested_protocol: 'zkteco_adms', confidence: 'high' };
  }
  if (has(8080) || has(80)) {
    return { family: 'HTTP / FkWeb Biometric Terminal', suggested_protocol: 'ebkn_fkweb', confidence: 'medium' };
  }
  return { family: 'Generic Network Device', suggested_protocol: 'generic_hmac', confidence: 'low' };
}

async function scanLanForBiometricDevices({ subnet = '', ports = DEFAULT_BIO_PORTS, timeoutMs = 320, concurrency = 45 } = {}) {
  const netInfo = getLocalNetworkInfo();
  const targetSubnet = String(subnet || netInfo.primary_subnet || '').trim().replace(/\.0\/24$/, '').replace(/\.$/, '');
  if (!targetSubnet || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(targetSubnet)) {
    return {
      ok: false,
      error: 'No active IPv4 local network detected. Connect to office Wi-Fi/Ethernet or enter a subnet (e.g., 192.168.1).',
      network: netInfo,
      devices: []
    };
  }

  const start = Date.now();
  const localIps = new Set(netInfo.interfaces.map((i) => i.ip));
  const ips = [];
  for (let host = 1; host <= 254; host += 1) {
    const ip = `${targetSubnet}.${host}`;
    if (!localIps.has(ip)) ips.push(ip);
  }

  const portList = Array.isArray(ports) && ports.length > 0 ? ports.map(Number).filter(Boolean) : DEFAULT_BIO_PORTS;
  const discovered = [];
  let cursor = 0;

  async function worker() {
    while (cursor < ips.length) {
      const idx = cursor;
      cursor += 1;
      const ip = ips[idx];
      const checks = await Promise.all(portList.map((p) => probeTcpPort(ip, p, timeoutMs)));
      const openChecks = checks.filter((c) => c.open);
      if (openChecks.length > 0) {
        const openPorts = openChecks.map((c) => c.port);
        const cls = classifyDeviceFromPorts(openPorts);
        discovered.push({
          ip,
          open_ports: openPorts,
          best_port: openPorts[0],
          latency_ms: Math.min(...openChecks.map((c) => c.latency_ms || 999)),
          detected_family: cls.family,
          suggested_protocol: cls.suggested_protocol,
          confidence: cls.confidence
        });
      }
    }
  }

  const workers = [];
  const workerCount = Math.min(Math.max(1, concurrency), ips.length);
  for (let w = 0; w < workerCount; w += 1) workers.push(worker());
  await Promise.all(workers);

  discovered.sort((a, b) => {
    const order = { high: 0, medium: 1, low: 2 };
    return (order[a.confidence] ?? 3) - (order[b.confidence] ?? 3) || a.ip.localeCompare(b.ip, undefined, { numeric: true });
  });

  return {
    ok: true,
    subnet: `${targetSubnet}.0/24`,
    scanned_hosts: ips.length,
    ports_probed: portList,
    duration_ms: Date.now() - start,
    network: netInfo,
    devices: discovered
  };
}

module.exports = {
  DEFAULT_BIO_PORTS,
  getLocalNetworkInfo,
  probeTcpPort,
  pingDevice,
  classifyDeviceFromPorts,
  scanLanForBiometricDevices
};
