/** publish phase: build the public snapshot, upload to Storage, persist meta. */

import { P2, type RunContext } from '../run.ts';
import type { Anonymity, Proxy, Snapshot, SourceHealth, Stats } from '../types.ts';

export interface PublishSummary {
  published: number;
  poolSize: number;
  countries: number;
}

const SELECT_FIELDS = [
  'ip', 'port', 'latencyMs', 'exitIp', 'country', 'city', 'asn', 'isp',
  'anonymity', 'uptimePct', 'ssl', 'lastChecked', 'firstSeen', 'sources',
  'checksTotal', 'recent',
];

interface ProxyDbRow {
  $id: string;
  ip: string;
  port: number;
  latencyMs: number;
  exitIp: string | null;
  country: string | null;
  city: string | null;
  asn: string | null;
  isp: string | null;
  anonymity: Anonymity;
  uptimePct: number;
  ssl: boolean;
  lastChecked: string;
  firstSeen: string;
  sources: string[] | null;
  checksTotal: number;
  recent: string;
}

export function score(uptimePct: number, latencyMs: number): number {
  return Math.round(((uptimePct / 100) * 1000) / (latencyMs + 100));
}

export async function publish(ctx: RunContext): Promise<PublishSummary> {
  const { cfg, db } = ctx;

  const rows = (await db.list(cfg.tableProxies, [], SELECT_FIELDS)) as unknown as ProxyDbRow[];

  const eligible = rows.filter(
    (r) =>
      (r.uptimePct >= cfg.minUptimePct || r.checksTotal < 5) &&
      r.latencyMs <= cfg.maxLatencyMs,
  );
  const ranked = eligible
    .map((r) => ({ r, s: score(r.uptimePct, r.latencyMs) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, cfg.poolCap);

  const proxies: Proxy[] = ranked.map(({ r, s }) => ({
    id: `${r.ip}:${r.port}`,
    ip: r.ip,
    port: r.port,
    protocol: 'socks5',
    latencyMs: r.latencyMs,
    exitIp: r.exitIp || null,
    country: r.country ?? '',
    city: r.city ?? '',
    asn: r.asn ?? '',
    isp: r.isp ?? '',
    anonymity: r.anonymity,
    uptimePct: r.uptimePct,
    ssl: !!r.ssl,
    lastChecked: r.lastChecked,
    firstSeen: r.firstSeen,
    sources: r.sources ?? [],
    score: s,
  }));

  const byAnonymity: Record<string, number> = {};
  const countryCounts = new Map<string, number>();
  for (const p of proxies) {
    byAnonymity[p.anonymity] = (byAnonymity[p.anonymity] ?? 0) + 1;
    if (p.country) countryCounts.set(p.country, (countryCounts.get(p.country) ?? 0) + 1);
  }
  const byCountry = [...countryCounts.entries()]
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  let sources: SourceHealth[] = ctx.sourceHealth;
  if (sources.length === 0) {
    const meta = await db.getMeta('sources');
    if (meta && typeof meta['value'] === 'string') {
      try {
        sources = JSON.parse(meta['value']) as SourceHealth[];
      } catch {
        sources = [];
      }
    }
  }

  const stats: Stats = {
    totals: {
      live: proxies.length,
      countries: countryCounts.size,
      sources: sources.filter((s) => s.enabled && s.lastStatus === 'ok').length,
    },
    byAnonymity,
    byCountry,
    checksLast24h: await incrementChecksCounter(ctx),
    lastUpdatedAt: new Date().toISOString(),
    version: ctx.runId,
  };

  const snapshot: Snapshot = {
    version: ctx.runId,
    updatedAt: stats.lastUpdatedAt,
    proxies,
    stats,
    sources,
  };

  await ctx.db.uploadGzip(cfg.poolFileId, snapshot);

  const index = {
    version: ctx.runId,
    at: stats.lastUpdatedAt,
    candidates: Object.fromEntries(ctx.candidateIndex),
  };
  await ctx.db.uploadGzip(cfg.indexFileId, index);

  ctx.log(`[publish] published=${proxies.length}/${rows.length} countries=${countryCounts.size}`);
  return { published: proxies.length, poolSize: rows.length, countries: countryCounts.size };
}

async function incrementChecksCounter(ctx: RunContext): Promise<number> {
  const dayKey = new Date().toISOString().slice(0, 10);
  const meta = await ctx.db.getMeta('checks');
  let count = ctx.checked;
  if (meta && typeof meta['value'] === 'string') {
    try {
      const prev = JSON.parse(meta['value']) as { dateKey: string; count: number };
      if (prev.dateKey === dayKey) count += prev.count;
    } catch {
      /* start fresh */
    }
  }
  const written = await ctx.writeRows(
    ctx.cfg.tableMeta,
    [{ $id: 'checks', value: JSON.stringify({ dateKey: dayKey, count }) }],
    P2,
  );
  if (written === 0) return count - ctx.checked; // report last known value when budget refused
  return count;
}
