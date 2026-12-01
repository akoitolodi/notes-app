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

/**
 * Return true if `hostname` points to localhost, loopback, link-local, or private IPv4/IPv6 ranges.
 * Properly handles bracketed IPv6 literals without falsely blocking public domains like `fda.gov` or `fdroid.org`.
 */
export function isBlockedPrivateHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === 'localhost.localdomain' || h.endsWith('.localhost') || h.endsWith('.local')) {
    return true;
  }
  if (/^(0\.0\.0\.0|127\.|10\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) {
    return true;
  }
  if (h.includes(':')) {
    if (h === '::1' || h === '::') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(h)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(h)) return true;
    if (/^::ffff:/i.test(h)) return true;
  }
  return false;
}

function isServerNoteConflict(prev, inc, lastSyncedAt = 0) {
  if (!prev || !inc) return false;
  const prevBody = String(prev.body ?? '');
  const incBody = typeof inc.body === 'string' ? inc.body : prevBody;
  if (prevBody === incBody) return false;

  const prevTs = Number(prev.updatedAt || 0);
  const incTs = Number(inc.updatedAt || 0);
  if (incBody.trim() === '' && incTs > prevTs) return false;
  if (prevBody.trim() === '' && prevTs >= incTs) return false;

  if (lastSyncedAt > 0) {
    return prevTs > lastSyncedAt && incTs > lastSyncedAt;
  }
  return prevBody.trim().length > 0 && incBody.trim().length > 0;
}

/**
 * Merge incoming LAN sync bundle into the server's existing bundle.
 * When `incoming.detectConflicts` is true, conflicting two-sided edits preserve `existing`
 * on the server so the syncing device receives the other device's version and can prompt the user.
 */
export function mergeLanBundles(existing = {}, incoming = {}, now = Date.now()) {
  const mergeByKey = (baseArr = [], incArr = [], keyFn, onCollision) => {
    const map = new Map();
    for (const item of baseArr) {
      if (!item) continue;
      map.set(keyFn(item), item);
    }
    for (const item of incArr) {
      if (!item) continue;
      const k = keyFn(item);
      const prev = map.get(k);
      if (!prev) {
        map.set(k, item);
      } else if (onCollision) {
        map.set(k, onCollision(prev, item));
      } else if ((item.updatedAt || 0) >= (prev.updatedAt || 0)) {
        map.set(k, item);
      }
    }
    return [...map.values()];
  };

  const isPublicFolder = f => f && !f.locked && !f.isSystemVault && !f.isDecoyVault && f.mode !== 'vault';
  const safeFolders = (incoming.folders || []).filter(isPublicFolder);
  const safeNotes = (incoming.notes || []).filter(n => n && n.mode !== 'vault' && !n.trashed);

  const existingFolderNames = new Map((existing.folders || []).map(f => [f.id, f.name]));
  const incomingFolderNames = new Map(safeFolders.map(f => [f.id, f.name]));
  const noteKey = (n, folderNames) => {
    const fname = String(n.folderName || folderNames.get(n.folderId) || n.subject || 'General').trim().toLowerCase();
    const title = String(n.title || '').trim().toLowerCase();
    return `${fname}::${title}`;
  };

  const detectConflicts = Boolean(incoming.detectConflicts);
  const lastSyncedAt = Number(incoming.lastSyncedAt || 0) || 0;

  const baseNotes = (existing.notes || []).map(n => ({
    ...n,
    folderName: n.folderName || existingFolderNames.get(n.folderId) || n.subject || 'General',
  }));
  const incNotes = safeNotes.map(n => ({
    ...n,
    folderName: n.folderName || incomingFolderNames.get(n.folderId) || n.subject || 'General',
  }));

  const mergedNotes = mergeByKey(
    baseNotes,
    incNotes,
    n => noteKey(n, existingFolderNames),
    (prev, inc) => {
      if (detectConflicts && isServerNoteConflict(prev, inc, lastSyncedAt)) {
        return prev;
      }
      return (inc.updatedAt || 0) >= (prev.updatedAt || 0) ? inc : prev;
    }
  );

  return {
    updatedAt: now,
    folders: mergeByKey(existing.folders || [], safeFolders, f => String(f.name || f.id).toLowerCase()),
    notes: mergedNotes,
    plannerItems: mergeByKey(
      existing.plannerItems || [],
      incoming.plannerItems || [],
      p => p.externalUid || `${p.dateKey}::${p.title}`
    ),
    classSchedule: mergeByKey(
      existing.classSchedule || [],
      incoming.classSchedule || [],
      c => `${c.dayOfWeek}::${c.startTime}::${c.subject}`
    ),
  };
}
