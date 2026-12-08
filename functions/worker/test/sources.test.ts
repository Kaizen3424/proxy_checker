import { describe, expect, it } from 'vitest';
import { parseTxt, parseGeonode, parseMonosans, parseSeed } from '../src/sources.ts';

describe('parseTxt', () => {
  it('parses plain ip:port lines', () => {
    const out = parseTxt('1.2.3.4:1080\n5.6.7.8:5678\n');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ ip: '1.2.3.4', port: 1080, sources: ['txt'] });
  });

  it('handles socks5:// prefixes, country suffixes and comments', () => {
    const text = [
      '# Updated Proxies: 2026-12-08 18:06 UTC',
      '# Protocol: socks5 | SSL: all | Anonymity: all',
      'socks5://9.9.9.9:4145',
      '10.1.2.3:1080:Germany',
      '',
    ].join('\n');
    const out = parseTxt(text);
    expect(out.map((c) => `${c.ip}:${c.port}`).sort()).toEqual(['10.1.2.3:1080', '9.9.9.9:4145']);
  });

  it('rejects invalid octets and ports', () => {
    const out = parseTxt('256.1.1.1:1080\n1.2.3.4:0\n1.2.3.4:70000\n1.2.3.4:8080');
    expect(out).toHaveLength(1);
    expect(out[0]!.port).toBe(8080);
  });

  it('dedupes identical entries', () => {
    const out = parseTxt('1.2.3.4:1080\n1.2.3.4:1080\n');
    expect(out).toHaveLength(1);
  });
});

describe('parseGeonode', () => {
  it('parses the real API shape and filters to socks-capable entries', async () => {
    const { readFileSync } = await import('node:fs');
    const entries = JSON.parse(readFileSync(new URL('./fixtures/geonode.json', import.meta.url), 'utf8'));
    const out = parseGeonode({ data: entries }); // real API wraps entries in {data: [...]}
    expect(out).toHaveLength(2); // the http-only entry is filtered out
    const first = out.find((c) => c.ip === '98.191.0.37')!;
    expect(first.port).toBe(4145);
    expect(first.meta).toMatchObject({
      country: 'US',
      anonymity: 'elite',
      asn: 'AS22773',
      uptimePct: 100,
      latencyMs: 163,
    });
    expect(first.sources).toEqual(['geonode']);
  });

  it('returns [] for garbage', () => {
    expect(parseGeonode({ nope: 1 })).toEqual([]);
    expect(parseGeonode(null)).toEqual([]);
  });
});

describe('parseMonosans', () => {
  it('filters to socks5 and maps metadata', async () => {
    const { readFileSync } = await import('node:fs');
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/monosans.json', import.meta.url), 'utf8'));
    const out = parseMonosans(fixture);
    expect(out).toHaveLength(2);
    const s5 = out.find((c) => c.ip === '91.134.141.4')!;
    expect(s5.port).toBe(3128);
    expect(s5.meta).toMatchObject({ country: 'FR', asn: 'AS16276', isp: 'OVH SAS', latencyMs: 144, exitIp: '51.83.12.9' });
    // entry without geolocation/asn still parsed, metadata undefined
    const bare = out.find((c) => c.ip === '2.59.43.253')!;
    expect(bare.meta?.country).toBeUndefined();
    expect(bare.meta?.asn).toBeUndefined();
  });
});

describe('parseSeed', () => {
  it('tags sources as seed', () => {
    const out = parseSeed('8.8.8.8:1080\n');
    expect(out[0]).toMatchObject({ ip: '8.8.8.8', port: 1080, sources: ['seed'] });
  });
});
