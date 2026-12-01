/**
 * Small, dependency-free helpers for the LAN-sync endpoint and the API rate limiter.
 * Kept separate from server.js so they can be unit-tested without starting Express.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { generateQrMatrix } from '../src/lib/qrSvg.js';

const LOOPBACK_HOSTS = new Set(['localhost', '::1', '[::1]']);

/** True when the server is only reachable from this same machine. */
export function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return LOOPBACK_HOSTS.has(h) || /^127\./.test(h);
}

// No 0/O/1/I/L so a code read off a PC screen is hard to mistype on a phone.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generatePairingCode(length = 8) {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

/**
 * Decide which pairing code (if any) /api/lan-sync requires.
 * - LAN_SYNC_TOKEN set            -> use it.
 * - bound to loopback only        -> no code needed (nothing else on the network can connect).
 * - bound to a network interface  -> generate a one-time code so the endpoint is never open to the LAN.
 */
export function resolveLanSyncToken(env = {}, host = '127.0.0.1') {
  const configured = String(env.LAN_SYNC_TOKEN || '').trim();
  if (configured) return { token: configured, generated: false };
  if (isLoopbackHost(host)) return { token: '', generated: false };
  return { token: generatePairingCode(), generated: true };
}

/** Constant-time comparison. An empty expected token means "no auth required". */
export function tokenMatches(provided, expected) {
  if (!expected) return true;
  const a = createHash('sha256').update(String(provided || '')).digest();
  const b = createHash('sha256').update(String(expected)).digest();
  return timingSafeEqual(a, b);
}

/**
 * Evict expired rate-limit entries, then cap the map size (oldest entries first)
 * so a stream of distinct client IPs can never grow memory without bound.
 */
export function sweepRateMap(map, now = Date.now(), maxEntries = 5000) {
  for (const [ip, entry] of map) {
    if (now > entry.resetAt) map.delete(ip);
  }
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  return map.size;
}

/** Pick the best non-loopback LAN IPv4 address for printing a scannable Wi-Fi URL. */
export function detectLanIpv4(interfaces = networkInterfaces()) {
  const candidates = [];
  for (const list of Object.values(interfaces || {})) {
    for (const info of list || []) {
      if (!info || info.internal) continue;
      const isV4 = info.family === 'IPv4' || info.family === 4;
      if (!isV4 || !info.address || info.address.startsWith('169.254.')) continue;
      candidates.push(info.address);
    }
  }
  const preferred =
    candidates.find(ip => /^192\.168\./.test(ip)) ||
    candidates.find(ip => /^10\./.test(ip)) ||
    candidates.find(ip => /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) ||
    candidates[0] ||
    '';
  return preferred;
}

/** Build a compact BAILAN1 QR payload carrying both the PC LAN URL and pairing code. */
export function encodeLanPairingCode(url, token = '') {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('LAN pairing URL must start with http:// or https://');
  }
  const cleanToken = String(token || '').trim();
  return `BAILAN1:${cleanUrl}|${cleanToken}`;
}

/** Parse a BAILAN1:<url>|<token> QR payload. Returns { url, token } or null if not a LAN QR. */
export function parseLanPairingCode(raw) {
  const s = String(raw || '').trim();
  if (!/^BAILAN1:/i.test(s)) return null;
  const body = s.slice('BAILAN1:'.length);
  const sep = body.indexOf('|');
  const rawUrl = (sep === -1 ? body : body.slice(0, sep)).trim().replace(/\/+$/, '');
  const token = (sep === -1 ? '' : body.slice(sep + 1)).trim();
  if (!/^https?:\/\//i.test(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { url: rawUrl, token };
}

/**
 * Render a QR code into compact Unicode half-blocks (2 module rows per terminal line)
 * with a white quiet zone so phone cameras can scan it directly off a PC terminal.
 */
export function renderTerminalQr(text, { quietZone = 2 } = {}) {
  const qr = generateQrMatrix(String(text || ''));
  if (!qr) return '';
  const total = qr.size + quietZone * 2;
  const isDark = (r, c) => {
    const mr = r - quietZone;
    const mc = c - quietZone;
    if (mr < 0 || mc < 0 || mr >= qr.size || mc >= qr.size) return false;
    return Boolean(qr.modules[mr][mc]);
  };
  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '';
    for (let c = 0; c < total; c += 1) {
      // Invert so light modules draw bright blocks on dark terminals (or high-contrast on light)
      const topLight = !isDark(r, c);
      const botLight = r + 1 < total ? !isDark(r + 1, c) : true;
      if (topLight && botLight) line += '█';
      else if (topLight && !botLight) line += '▀';
      else if (!topLight && botLight) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
