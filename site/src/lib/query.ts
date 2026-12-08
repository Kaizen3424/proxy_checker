/**
 * Pure query layer: parse, filter, sort, paginate, format. No I/O so the
 * contract tests run against a frozen fixture.
 */

import type { Anonymity, Proxy, Snapshot } from './types';

export type Format = 'json' | 'txt' | 'csv';

export interface ProxyQuery {
  country: string[];
  anonymity: Anonymity[];
  minUptime: number;
  maxLatency: number;
  ssl: boolean | null;
  limit: number;
  cursor: string | null;
  format: Format;
}

export interface ParseResult {
  query?: ProxyQuery;
  error?: { code: string; message: string };
}

const ANONYMITY_VALUES: Anonymity[] = ['elite', 'anonymous', 'transparent', 'unknown'];

export function parseQuery(sp: URLSearchParams): ParseResult {
  const country: string[] = [];
  for (const raw of sp.getAll('country')) {
    const c = raw.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(c)) {
      return { error: { code: 'VALIDATION_ERROR', message: `invalid country code: ${raw}` } };
    }
    if (!country.includes(c)) country.push(c);
  }

  const anonymity: Anonymity[] = [];
  for (const raw of sp.getAll('anonymity')) {
    const a = raw.trim().toLowerCase() as Anonymity;
    if (!ANONYMITY_VALUES.includes(a)) {
      return { error: { code: 'VALIDATION_ERROR', message: `invalid anonymity: ${raw} (use ${ANONYMITY_VALUES.join('|')})` } };
    }
    if (!anonymity.includes(a)) anonymity.push(a);
  }

  const protocol = sp.get('protocol');
  if (protocol !== null && protocol !== 'socks5') {
    return { error: { code: 'VALIDATION_ERROR', message: "only 'socks5' is supported in v1" } };
  }

  const minUptime = intParam(sp, 'minUptime', 0, { min: 0, max: 100 });
  if (typeof minUptime === 'string') return err(minUptime);
  const maxLatency = intParam(sp, 'maxLatency', Number.MAX_SAFE_INTEGER, { min: 1, max: 60_000 });
  if (typeof maxLatency === 'string') return err(maxLatency);
  const limit = intParam(sp, 'limit', 50, { min: 1, max: 100 });
  if (typeof limit === 'string') return err(limit);

  const sslRaw = sp.get('ssl');
  let ssl: boolean | null = null;
  if (sslRaw !== null) {
    const s = sslRaw.toLowerCase();
    if (s === 'true' || s === '1') ssl = true;
    else if (s === 'false' || s === '0') ssl = false;
    else return err('ssl must be true|false|1|0');
  }

  const formatRaw = (sp.get('format') ?? 'json').toLowerCase();
  if (formatRaw !== 'json' && formatRaw !== 'txt' && formatRaw !== 'csv') {
    return { error: { code: 'VALIDATION_ERROR', message: "format must be json|txt|csv" } };
  }

  return {
    query: {
      country,
      anonymity,
      minUptime: minUptime as number,
      maxLatency: maxLatency as number,
      ssl,
      limit: limit as number,
      cursor: sp.get('cursor'),
      format: formatRaw,
    },
  };
}

function err(message: string): ParseResult {
  return { error: { code: 'VALIDATION_ERROR', message } };
}

function intParam(sp: URLSearchParams, key: string, dflt: number, range: { min: number; max: number }): number | string {
  const raw = sp.get(key);
  if (raw === null || raw === '') return dflt;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < range.min || n > range.max) {
    return `${key} must be an integer between ${range.min} and ${range.max}`;
  }
  return n;
}

export interface QueryResult {
  data: Proxy[];
  total: number;
  nextCursor: string | null;
}

/** Deterministic order: score desc, latency asc, id asc. */
export function sortProxies(proxies: Proxy[]): Proxy[] {
  return [...proxies].sort((a, b) => b.score - a.score || a.latencyMs - b.latencyMs || (a.id < b.id ? -1 : 1));
}

/** Thrown for an unusable cursor (client should refetch from the start). */
export class CursorError extends Error {
  code = 'VALIDATION_ERROR';
  constructor() {
    super('cursor expired or invalid — refetch without cursor');
    this.name = 'CursorError';
  }
}

export function applyQuery(snapshot: Snapshot, q: ProxyQuery): QueryResult {
  let filtered = snapshot.proxies;
  if (q.country.length > 0) filtered = filtered.filter((p) => q.country.includes(p.country));
  if (q.anonymity.length > 0) filtered = filtered.filter((p) => p.anonymity && q.anonymity.includes(p.anonymity));
  if (q.minUptime > 0) filtered = filtered.filter((p) => p.uptimePct >= q.minUptime);
  if (q.maxLatency < Number.MAX_SAFE_INTEGER) filtered = filtered.filter((p) => p.latencyMs <= q.maxLatency);
  if (q.ssl !== null) filtered = filtered.filter((p) => p.ssl === q.ssl);

  const sorted = sortProxies(filtered);

  let offset = 0;
  if (q.cursor) {
    const decoded = decodeCursor(q.cursor, snapshot.version);
    if (decoded === null) throw new CursorError();
    offset = decoded;
  }

  const data = sorted.slice(offset, offset + q.limit);
  const nextOffset = offset + q.limit;
  const nextCursor = nextOffset < sorted.length ? encodeCursor(snapshot.version, nextOffset) : null;
  return { data, total: sorted.length, nextCursor };
}

function encodeCursor(version: string, offset: number): string {
  return Buffer.from(JSON.stringify({ v: version, o: offset }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string, version: string): number | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { v?: string; o?: number };
    if (parsed.v !== version || typeof parsed.o !== 'number' || parsed.o < 0) return null;
    return parsed.o;
  } catch {
    return null;
  }
}

// ── formats ─────────────────────────────────────────────────────────────────

export function toTxt(proxies: Proxy[]): string {
  return proxies.map((p) => `${p.ip}:${p.port}`).join('\n') + (proxies.length > 0 ? '\n' : '');
}

const CSV_COLUMNS = [
  'id', 'ip', 'port', 'protocol', 'latencyMs', 'exitIp', 'country', 'city',
  'asn', 'isp', 'anonymity', 'uptimePct', 'ssl', 'lastChecked', 'firstSeen',
  'sources', 'score',
] as const;

export function toCsv(proxies: Proxy[]): string {
  const header = CSV_COLUMNS.join(',');
  const rows = proxies.map((p) => CSV_COLUMNS.map((c) => csvCell(p[c as keyof Proxy])).join(','));
  return [header, ...rows].join('\n') + '\n';
}

function csvCell(v: unknown): string {
  let s: string;
  if (Array.isArray(v)) s = v.join('|');
  else s = String(v ?? '');
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}
