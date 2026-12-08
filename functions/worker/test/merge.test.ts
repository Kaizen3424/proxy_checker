import { describe, expect, it } from 'vitest';
import { mergeLiveUpdate, mergeProxyDeath } from '../src/merge.js';
import type { ProxyRow } from '../src/types.js';
import type { CheckOutcome } from '../src/checker.js';

function row(overrides: Partial<ProxyRow> = {}): ProxyRow {
  return {
    $id: '1.2.3.4_1080',
    ip: '1.2.3.4',
    port: 1080,
    latencyMs: 400,
    exitIp: '5.6.7.8',
    country: 'US',
    city: 'Dallas',
    asn: 'AS123',
    isp: 'TestISP',
    anonymity: 'elite',
    uptimePct: 100,
    ssl: true,
    lastChecked: new Date(Date.now() - 3600_000).toISOString(),
    firstSeen: new Date(Date.now() - 86_400_000).toISOString(),
    sources: ['monosans'],
    checksTotal: 10,
    checksSuccess: 10,
    recent: '1'.repeat(20),
    consecutiveFails: 0,
    ...overrides,
  };
}

const outcome = (overrides: Partial<CheckOutcome> = {}): CheckOutcome => ({
  alive: true,
  latencyMs: 400,
  exitIp: '5.6.7.8',
  country: 'US',
  city: 'Dallas',
  asn: 'AS123',
  isp: 'TestISP',
  ssl: true,
  anonymity: 'elite',
  ...overrides,
});

describe('mergeLiveUpdate', () => {
  it('skips the write when nothing changed', () => {
    const r = row({ lastChecked: new Date().toISOString() });
    expect(mergeLiveUpdate(r, outcome(), new Date().toISOString(), 20 * 3600_000)).toBeNull();
  });

  it('writes at P1 when published state changes (latency)', () => {
    const r = row({ lastChecked: new Date().toISOString() });
    const m = mergeLiveUpdate(r, outcome({ latencyMs: 100 }), new Date().toISOString(), 20 * 3600_000);
    expect(m).not.toBeNull();
    expect(m!.priority).toBe(1);
    expect(m!.changes['latencyMs']).toBe(100);
  });

  it('single uptime miss does not trigger a write (bucket quantization)', () => {
    const r2 = row({ recent: '1'.repeat(19) + '0', uptimePct: 95, lastChecked: new Date().toISOString() });
    const m = mergeLiveUpdate(r2, outcome(), new Date().toISOString(), 20 * 3600_000);
    // after a success: still 19/20 = 95%, bucket(95) === bucket(95) → no state change,
    // timestamp fresh → no write at all
    expect(m).toBeNull();
  });

  it('writes at P3 (timestamp only) when stale', () => {
    const r = row({ lastChecked: new Date(Date.now() - 21 * 3600_000).toISOString() });
    const m = mergeLiveUpdate(r, outcome(), new Date().toISOString(), 20 * 3600_000);
    expect(m).not.toBeNull();
    expect(m!.priority).toBe(3);
    expect(m!.changes['lastChecked']).toBeDefined();
  });

  it('updates country and resets consecutiveFails', () => {
    const r = row({ country: '', consecutiveFails: 2, lastChecked: new Date().toISOString() });
    const m = mergeLiveUpdate(r, outcome({ country: 'DE' }), new Date().toISOString(), 20 * 3600_000);
    expect(m!.changes['country']).toBe('DE');
    expect(m!.changes['consecutiveFails']).toBe(0);
  });
});

describe('mergeProxyDeath', () => {
  it('increments fails before threshold', () => {
    const m = mergeProxyDeath(row(), 'now');
    expect(m.remove).toBe(false);
    expect(m.changes!['consecutiveFails']).toBe(1);
  });

  it('removes at 3 consecutive fails', () => {
    const m = mergeProxyDeath(row({ consecutiveFails: 2 }), 'now');
    expect(m.remove).toBe(true);
  });
});
