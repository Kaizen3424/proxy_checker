/**
 * Canonical API contract types. This file is the single source of truth for the
 * public API shapes (see SPEC.md §API v1).
 *
 * The worker (functions/worker/src/types.ts) and the site (site/src/lib/types.ts)
 * each carry a copy because Appwrite deploys those packages as standalone units.
 * They MUST stay structurally identical to this file; the contract tests in both
 * packages verify the JSON API against these shapes via fixtures.
 */

export type Anonymity = 'elite' | 'anonymous' | 'transparent' | 'unknown';

/** One working (live) proxy as exposed by the public API. */
export interface Proxy {
  /** "ip:port" */
  id: string;
  ip: string;
  port: number;
  /** fixed "socks5" in v1 (future-proofing) */
  protocol: 'socks5';
  /** Best recent latency in ms, measured through the proxy. */
  latencyMs: number;
  /** IP the proxy egresses from, when known. */
  exitIp: string | null;
  /** ISO-3166 alpha-2 of the exit IP, "" when unknown. */
  country: string;
  city: string;
  /** e.g. "AS9009" */
  asn: string;
  isp: string;
  anonymity: Anonymity;
  /** Rolling success rate over the last 20 checks, 0-100. */
  uptimePct: number;
  /** TLS reachable through the proxy (CONNECT to :443 succeeded). */
  ssl: boolean;
  lastChecked: string;
  firstSeen: string;
  /** Source ids that reported this proxy. */
  sources: string[];
  /** Ranking score: uptime × 1000 / (latency + 100), higher is better. */
  score: number;
}

export interface Pagination {
  total: number;
  nextCursor: string | null;
}

export interface Stats {
  totals: {
    live: number;
    countries: number;
    sources: number;
  };
  byAnonymity: Record<string, number>;
  byCountry: { country: string; count: number }[];
  checksLast24h: number;
  lastUpdatedAt: string;
  version: string;
}

export interface SourceHealth {
  id: string;
  name: string;
  credit: string;
  url: string;
  license: string;
  enabled: boolean;
  lastFetchAt: string | null;
  lastStatus: string;
  entries: number;
}

/** Written by the worker to Storage as pool.json.gz (gzipped JSON). */
export interface Snapshot {
  version: string;
  updatedAt: string;
  proxies: Proxy[];
  stats: Stats;
  sources: SourceHealth[];
}
