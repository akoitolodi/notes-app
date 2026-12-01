import { describe, it, expect } from 'vitest';
import {
  detectLanIpv4,
  encodeLanPairingCode as serverEncodeLanQr,
  parseLanPairingCode as serverParseLanQr,
  renderTerminalQr,
} from '../lib/lanAuth.js';
import {
  encodeLanPairingCode as clientEncodeLanQr,
  parseLanPairingCode as clientParseLanQr,
} from '../src/lib/baiDrop';

describe('BaiDrop Terminal QR 1-Tap Pairing (BAILAN1)', () => {
  it('round-trips URL and pairing code identically on server and client', () => {
    const payload = serverEncodeLanQr('http://192.168.1.42:8080/', 'ABCD2345');
    expect(payload).toBe('BAILAN1:http://192.168.1.42:8080|ABCD2345');
    expect(clientEncodeLanQr('http://192.168.1.42:8080/', 'ABCD2345')).toBe(payload);

    expect(serverParseLanQr(payload)).toEqual({
      url: 'http://192.168.1.42:8080',
      token: 'ABCD2345',
    });
    expect(clientParseLanQr(payload.toLowerCase())).toEqual({
      url: 'http://192.168.1.42:8080',
      token: 'abcd2345',
    });
  });

  it('rejects non-LAN QR codes and unsafe URL schemes', () => {
    expect(clientParseLanQr('BAIDROP1:abc123')).toBeNull();
    expect(clientParseLanQr('BAILAN1:javascript:alert(1)|CODE')).toBeNull();
    expect(clientParseLanQr('BAILAN1:not-a-url|CODE')).toBeNull();
    expect(clientParseLanQr('')).toBeNull();
  });

  it('renders a non-empty compact Unicode QR code with quiet zone', () => {
    const payload = serverEncodeLanQr('http://192.168.1.5:8080', 'ABCD2345');
    const art = renderTerminalQr(payload);
    const lines = art.split('\n');
    expect(lines.length).toBeGreaterThan(12);
    expect(lines[0]).toMatch(/^█+$/); // top quiet zone is solid light blocks
    expect(art).toMatch(/[▀▄ ]/);     // contains dark QR modules
  });

  it('prefers private Wi-Fi IPv4 addresses over loopback and link-local', () => {
    const fakeIfaces = {
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      linkLocal: [{ address: '169.254.10.2', family: 'IPv4', internal: false }],
      v6: [{ address: 'fe80::1', family: 'IPv6', internal: false }],
      wifi: [{ address: '192.168.1.55', family: 'IPv4', internal: false }],
    };
    expect(detectLanIpv4(fakeIfaces)).toBe('192.168.1.55');
  });
});
