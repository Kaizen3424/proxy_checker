import { describe, expect, it } from 'vitest';
import {
  applyQuery, parseQuery, sortProxies, toCsv, toTxt, CursorError,
  type ProxyQuery,
} from '../src/lib/query';
import type { Proxy, Snapshot } from '../src/lib/types';

function proxy(overrides: Partial<Proxy> = {}): Proxy {
  return {
    id: '10.0.0.1:1080',
    ip: '10.0.0.1',
    port: 1080,
    protocol: 'socks5',
    latencyMs: 300,
    exitIp: '10.9.9.9',
    country: 'US',
    city: 'Dallas',
    asn: 'AS1',
    isp: 'Test',
    anonymity: 'elite',
    uptimePct: 100,
    ssl: true,
    lastChecked: '2026-12-08T17:00:00.000Z',
    firstSeen: '2026-12-01T17:00:00.000Z',
    sources: ['monosans'],
    score: 2500,
    ...overrides,
  };
}

function snapshot(proxies: Proxy[]): Snapshot {
  return {
    version: 'v1',
    updatedAt: '2026-12-08T18:00:00.000Z',
    proxies,
    stats: {
      totals: { live: proxies.length, countries: 1, sources: 1 },
      byAnonymity: {},
      byCountry: [],
      checksLast24h: 0,
      lastUpdatedAt: '2026-12-08T18:00:00.000Z',
      version: 'v1',
    },
    sources: [],
  };
}

const q = (over: Partial<ProxyQuery> = {}): ProxyQuery => ({
  country: [], anonymity: [], minUptime: 0, maxLatency: Number.MAX_SAFE_INTEGER,
  ssl: null, limit: 50, cursor: null, format: 'json',
  ...over,
});

describe('parseQuery', () => {
  it('parses defaults', () => {
    const r = parseQuery(new URLSearchParams());
    expect(r.error).toBeUndefined();
    expect(r.query).toMatchObject({ limit: 50, format: 'json', minUptime: 0, ssl: null });
  });

  it('parses filters', () => {
    const r = parseQuery(new URLSearchParams('country=us&country=de&anonymity=elite&minUptime=50&maxLatency=800&ssl=true&limit=10'));
    expect(r.query).toMatchObject({
      country: ['US', 'DE'], anonymity: ['elite'], minUptime: 50, maxLatency: 800, ssl: true, limit: 10,
    });
  });

  it('rejects bad input', () => {
    expect(parseQuery(new URLSearchParams('country=USA')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('anonymity=hax')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('limit=0')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('limit=101')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('format=xml')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('protocol=http')).error).toBeDefined();
    expect(parseQuery(new URLSearchParams('ssl=yes')).error).toBeDefined();
  });
});

describe('applyQuery', () => {
  const snap = snapshot([
    proxy({ id: '1.1.1.1:1', ip: '1.1.1.1', port: 1, latencyMs: 100, uptimePct: 100, score: 2500, country: 'US', anonymity: 'elite', ssl: true }),
    proxy({ id: '2.2.2.2:2', ip: '2.2.2.2', port: 2, latencyMs: 500, uptimePct: 80, score: 1333, country: 'DE', anonymity: 'anonymous', ssl: false }),
    proxy({ id: '3.3.3.3:3', ip: '3.3.3.3', port: 3, latencyMs: 200, uptimePct: 90, score: 2000, country: 'US', anonymity: 'transparent', ssl: true }),
  ]);

  it('sorts by score desc deterministically', () => {
    const r = applyQuery(snap, q());
    expect(r.data.map((p) => p.id)).toEqual(['1.1.1.1:1', '3.3.3.3:3', '2.2.2.2:2']);
    expect(r.total).toBe(3);
  });

  it('filters by country, anonymity, uptime, latency, ssl', () => {
    expect(applyQuery(snap, q({ country: ['US'] })).total).toBe(2);
    expect(applyQuery(snap, q({ anonymity: ['anonymous'] })).data[0]!.id).toBe('2.2.2.2:2');
    expect(applyQuery(snap, q({ minUptime: 90 })).total).toBe(2);
    expect(applyQuery(snap, q({ maxLatency: 300 })).total).toBe(2);
    expect(applyQuery(snap, q({ ssl: true })).total).toBe(2);
    expect(applyQuery(snap, q({ ssl: false })).total).toBe(1);
  });

  it('paginates with cursors and detects expiry', () => {
    const page1 = applyQuery(snap, q({ limit: 2 }));
    expect(page1.data).toHaveLength(2);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = applyQuery(snap, q({ limit: 2, cursor: page1.nextCursor! }));
    expect(page2.data).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    const ids = [...page1.data, ...page2.data].map((p) => p.id);
    expect(new Set(ids).size).toBe(3);

    const stale = Buffer.from(JSON.stringify({ v: 'OLD', o: 1 })).toString('base64url');
    expect(() => applyQuery(snap, q({ cursor: stale }))).toThrow(CursorError);
    expect(() => applyQuery(snap, q({ cursor: 'not-a-cursor' }))).toThrow(CursorError);
  });
});

describe('formats', () => {
  it('txt emits ip:port lines', () => {
    const snap = snapshot([proxy(), proxy({ id: '5.5.5.5:5', ip: '5.5.5.5', port: 5 })]);
    expect(toTxt(applyQuery(snap, q()).data)).toBe('10.0.0.1:1080\n5.5.5.5:5\n');
  });

  it('csv emits header + escaped rows', () => {
    const snap = snapshot([proxy({ isp: 'Has, comma' })]);
    const csv = toCsv(applyQuery(snap, q()).data);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toBe('id,ip,port,protocol,latencyMs,exitIp,country,city,asn,isp,anonymity,uptimePct,ssl,lastChecked,firstSeen,sources,score');
    expect(lines[1]).toContain('"Has, comma"');
    expect(lines[1]).toContain('monosans');
  });
});

describe('sortProxies', () => {
  it('ties break by latency then id', () => {
    const sorted = sortProxies([
      proxy({ id: 'b:1', score: 100, latencyMs: 50 }),
      proxy({ id: 'a:1', score: 100, latencyMs: 50 }),
      proxy({ id: 'c:1', score: 200, latencyMs: 900 }),
    ]);
    expect(sorted.map((p) => p.id)).toEqual(['c:1', 'a:1', 'b:1']);
  });
});
