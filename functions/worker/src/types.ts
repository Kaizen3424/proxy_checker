/**
 * Worker-side types. The public-API shapes mirror shared/types.ts
 * (worker and site deploy as standalone packages, so the file is duplicated;
 * contract tests keep them honest).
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

// ── Worker-internal shapes ──────────────────────────────────────────────────

export type CandidateStatus = 'new' | 'live' | 'dead' | 'retry';

/** Row in the `candidates` table. */
export interface CandidateRow {
  $id: string;
  ip: string;
  port: number;
  firstSeen: string;
  lastSeen: string;
  consecutiveFails: number;
  status: CandidateStatus;
}

/** Row in the `proxies` table (the live pool). */
export interface ProxyRow {
  $id: string;
  ip: string;
  port: number;
  latencyMs: number;
  exitIp: string;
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
  checksTotal: number;
  checksSuccess: number;
  /** Rolling outcomes, '1' alive / '0' dead, newest last, max 20 chars. */
  recent: string;
  /** Consecutive dead checks (reset on success). */
  consecutiveFails: number;
}

/** Metadata a source may attach to a candidate. */
export interface CandidateMeta {
  country?: string;
  city?: string;
  asn?: string;
  isp?: string;
  anonymity?: Anonymity;
  latencyMs?: number;
  exitIp?: string;
  uptimePct?: number;
}

export interface Candidate {
  id: string;
  ip: string;
  port: number;
  sources: string[];
  meta?: CandidateMeta;
}

export interface SourceResult {
  id: string;
  ok: boolean;
  status: string;
  entries: number;
}
