/**
 * Pure merge rules deciding whether a check outcome changes the stored state of
 * a live proxy, and at which budget priority. Unit-tested; no I/O.
 *
 * The free plan allows ~250 K row writes/month, so writes happen only when the
 * published state actually changes (or a timestamp goes stale).
 */

import { P1, P3, type Priority } from './budget.ts';
import type { CheckOutcome } from './checker.ts';
import type { ProxyRow } from './types.ts';

export interface MergeResult {
  changes: Record<string, unknown>;
  priority: Priority;
}

function uptimeOf(recent: string): number {
  if (recent.length === 0) return 0;
  let hits = 0;
  for (const ch of recent) if (ch === '1') hits++;
  return Math.round((hits / recent.length) * 100);
}

/** Bucket uptime to 10% steps so single misses don't trigger writes. */
function bucket(pct: number): number {
  return Math.round(pct / 10);
}

function latencyChanged(oldMs: number, newMs: number): boolean {
  if (oldMs <= 0) return true;
  return newMs < oldMs * 0.8 || newMs > oldMs * 1.25;
}

export function mergeLiveUpdate(
  row: ProxyRow,
  outcome: CheckOutcome,
  nowIso: string,
  staleTimestampMs: number,
): MergeResult | null {
  const changes: Record<string, unknown> = {};
  const recent = ((row.recent ?? '') + '1').slice(-20);
  const checksTotal = (row.checksTotal ?? 0) + 1;
  const checksSuccess = (row.checksSuccess ?? 0) + 1;
  const uptimePct = uptimeOf(recent);

  changes['recent'] = recent;
  changes['checksTotal'] = checksTotal;
  changes['checksSuccess'] = checksSuccess;

  if (bucket(uptimePct) !== bucket(row.uptimePct ?? 0)) changes['uptimePct'] = uptimePct;

  const latency = Math.round(outcome.latencyMs ?? row.latencyMs);
  if (latencyChanged(row.latencyMs ?? 0, latency)) changes['latencyMs'] = latency;

  const strFields: [keyof CheckOutcome, string][] = [
    ['country', 'country'],
    ['city', 'city'],
    ['asn', 'asn'],
    ['isp', 'isp'],
    ['exitIp', 'exitIp'],
  ];
  for (const [outKey, rowKey] of strFields) {
    const v = outcome[outKey];
    if (typeof v === 'string' && v !== '' && v !== (row as unknown as Record<string, unknown>)[rowKey]) {
      changes[rowKey] = v;
    }
  }

  if (typeof outcome.ssl === 'boolean' && outcome.ssl !== row.ssl) changes['ssl'] = outcome.ssl;

  if (outcome.anonymity && outcome.anonymity !== 'unknown' && outcome.anonymity !== row.anonymity) {
    changes['anonymity'] = outcome.anonymity;
  }

  if ((row.consecutiveFails ?? 0) > 0) changes['consecutiveFails'] = 0;

  let priority: Priority = P3;
  const stateChanged = Object.keys(changes).some(
    (k) => k !== 'recent' && k !== 'checksTotal' && k !== 'checksSuccess',
  );
  if (stateChanged) priority = P1;

  const last = Date.parse(row.lastChecked || '') || 0;
  const timestampStale = Date.now() - last > staleTimestampMs;
  if (stateChanged || timestampStale) changes['lastChecked'] = nowIso;
  else return null; // only the always-present counters changed — skip the write
  return { changes: { $id: row.$id, ...changes }, priority };
}

export interface DeathMerge {
  remove: boolean;
  changes?: Record<string, unknown>;
}

export function mergeProxyDeath(row: ProxyRow, nowIso: string, threshold = 3): DeathMerge {
  const fails = (row.consecutiveFails ?? 0) + 1;
  if (fails >= threshold) return { remove: true };
  const recent = ((row.recent ?? '') + '0').slice(-20);
  return {
    remove: false,
    changes: {
      $id: row.$id,
      recent,
      checksTotal: (row.checksTotal ?? 0) + 1,
      consecutiveFails: fails,
      uptimePct: uptimeOf(recent),
      lastChecked: nowIso,
    },
  };
}
