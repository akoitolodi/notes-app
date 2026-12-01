/**
 * Small, dependency-free helpers for the LAN-sync endpoint and the API rate limiter.
 * Kept separate from server.js so they can be unit-tested without starting Express.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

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
