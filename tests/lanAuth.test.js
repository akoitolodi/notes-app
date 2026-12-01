import { describe, it, expect } from 'vitest';
import {
  isLoopbackHost,
  generatePairingCode,
  resolveLanSyncToken,
  tokenMatches,
  sweepRateMap,
} from '../lib/lanAuth.js';

describe('LAN sync pairing code', () => {
  it('treats only this-machine addresses as loopback', () => {
    expect(isLoopbackHost('127.0.0.1')).toBe(true);
    expect(isLoopbackHost('127.1.2.3')).toBe(true);
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('::1')).toBe(true);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
    expect(isLoopbackHost('192.168.1.5')).toBe(false);
    expect(isLoopbackHost('')).toBe(false);
  });

  it('needs no code on loopback, but never leaves a network-facing server open', () => {
    expect(resolveLanSyncToken({}, '127.0.0.1')).toEqual({ token: '', generated: false });

    const open = resolveLanSyncToken({}, '0.0.0.0');
    expect(open.generated).toBe(true);
    expect(open.token).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    expect(resolveLanSyncToken({ LAN_SYNC_TOKEN: '  my-code  ' }, '0.0.0.0')).toEqual({
      token: 'my-code',
      generated: false,
    });
  });

  it('generates different codes each time', () => {
    const codes = new Set(Array.from({ length: 50 }, () => generatePairingCode()));
    expect(codes.size).toBeGreaterThan(45);
  });

  it('accepts only the exact code (and everything when no code is required)', () => {
    expect(tokenMatches('ABCD2345', 'ABCD2345')).toBe(true);
    expect(tokenMatches('abcd2345', 'ABCD2345')).toBe(false);
    expect(tokenMatches('', 'ABCD2345')).toBe(false);
    expect(tokenMatches(undefined, 'ABCD2345')).toBe(false);
    expect(tokenMatches('ABCD2345x', 'ABCD2345')).toBe(false);
    expect(tokenMatches('anything', '')).toBe(true);
  });
});

describe('sweepRateMap', () => {
  it('evicts expired entries and keeps live ones', () => {
    const now = 1_000_000;
    const map = new Map([
      ['10.0.0.1', { count: 3, resetAt: now - 1 }],
      ['10.0.0.2', { count: 1, resetAt: now + 30_000 }],
    ]);
    expect(sweepRateMap(map, now)).toBe(1);
    expect([...map.keys()]).toEqual(['10.0.0.2']);
  });

  it('caps the map size even when no entry has expired yet', () => {
    const now = 1_000_000;
    const map = new Map();
    for (let i = 0; i < 100; i += 1) map.set(`ip-${i}`, { count: 1, resetAt: now + 60_000 });
    expect(sweepRateMap(map, now, 10)).toBe(10);
    expect(map.has('ip-99')).toBe(true);
    expect(map.has('ip-0')).toBe(false);
  });
});
