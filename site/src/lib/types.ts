/**
 * Site-side copy of the API contract types. MUST stay structurally identical to
 * ../shared/types.ts (see the note there). The contract tests verify the
 * JSON API responses against this shape via fixtures.
 */

export type Anonymity = 'elite' | 'anonymous' | 'transparent' | 'unknown';

export interface Proxy {
  id: string;
  ip: string;
  port: number;
  protocol: 'socks5';
  latencyMs: number;
  exitIp: string | null;
  country: string;
  city: string;
  asn: string;
  isp: string;
  anonymity: Anonymity;
  uptimePct: number;
  ssl: boolean;
  lastChecked: string;
  firstSeen: string;
  sources: string[];
  score: number;
}

export interface Pagination {
  total: number;
  nextCursor: string | null;
}

export interface Stats {
  totals: { live: number; countries: number; sources: number };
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

export interface Snapshot {
  version: string;
  updatedAt: string;
  proxies: Proxy[];
  stats: Stats;
  sources: SourceHealth[];
}
