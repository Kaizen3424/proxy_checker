/**
 * Source registry + tolerant parsers.
 *
 * Registry matches SPEC.md §Sources. Every parser extracts (ip, port) plus any
 * metadata the source offers, normalises it, and never trusts it blindly:
 * octets must be 0-255, port 1-65535, protocol socks5 where applicable.
 */

import type { Anonymity, Candidate, CandidateMeta } from './types.ts';

export type SourceKind = 'txt' | 'geonode_json' | 'monosans_json';

export interface SourceDef {
  id: string;
  name: string;
  credit: string;
  url: string;
  license: string;
  kind: SourceKind;
  enabled: boolean;
}

/**
 * All SOCKS5 sources verified live 2026-12-08 (see RESEARCH.md), including the
 * user's own list from ../proxy/sources.py. Reserve entries are disabled by
 * default to protect the free-tier write budget; flip `enabled` to add them.
 */
export const SOURCES: SourceDef[] = [
  {
    id: 'proxifly', name: 'Proxifly free-proxy-list', credit: 'github.com/Proxifly/free-proxy-list',
    url: 'https://raw.githubusercontent.com/Proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt',
    license: 'GPL-3.0 (data attribution)', kind: 'txt', enabled: true,
  },
  {
    id: 'hookzof', name: 'hookzof SOCKS5 list', credit: 'github.com/hookzof/socks5_list',
    url: 'https://raw.githubusercontent.com/hookzof/socks5_list/master/proxy.txt',
    license: 'none', kind: 'txt', enabled: true,
  },
  {
    id: 'thespeedx', name: 'TheSpeedX proxy list', credit: 'github.com/TheSpeedX/PROXY-List',
    url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt',
    license: 'unverified', kind: 'txt', enabled: true,
  },
  {
    id: 'monosans', name: 'monosans proxy-list', credit: 'github.com/monosans/proxy-list',
    url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies.json',
    license: 'MIT', kind: 'monosans_json', enabled: true,
  },
  {
    id: 'databay', name: 'databay-labs free-proxy-list', credit: 'github.com/databay-labs/free-proxy-list',
    url: 'https://cdn.jsdelivr.net/gh/databay-labs/free-proxy-list/socks5.txt',
    license: 'unverified', kind: 'txt', enabled: true,
  },
  {
    id: 'proxyfree', name: 'proxy-free free-proxy-list', credit: 'github.com/proxy-free/free-proxy-list',
    url: 'https://raw.githubusercontent.com/proxy-free/free-proxy-list/main/socks5.txt',
    license: 'unverified', kind: 'txt', enabled: true,
  },
  {
    id: 'iplocate', name: 'iplocate free-proxy-list', credit: 'github.com/iplocate/free-proxy-list',
    url: 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/socks5.txt',
    license: 'unverified', kind: 'txt', enabled: true,
  },
  {
    id: 'vpslab', name: 'VPSLab free proxy list', credit: 'github.com/VPSLabCloud/VPSLab-Free-Proxy-List',
    url: 'https://raw.githubusercontent.com/VPSLabCloud/VPSLab-Free-Proxy-List/main/socks5_all.txt',
    license: 'unverified', kind: 'txt', enabled: true,
  },
  {
    id: 'proxyscrape', name: 'ProxyScrape free list mirror', credit: 'github.com/ProxyScrape/free-proxy-list',
    url: 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/protocols/socks5/data.txt',
    license: 'MIT', kind: 'txt', enabled: true,
  },
  {
    id: 'geonode', name: 'Geonode free proxy API', credit: 'geonode.com/free-proxy-list',
    url: 'https://proxylist.geonode.com/api/proxy-list?limit=500&page=1&sort_by=lastChecked&sort_type=desc&protocols=socks5',
    license: 'free API, no key', kind: 'geonode_json', enabled: true,
  },
  {
    id: 'openproxyhub', name: 'openproxyhub proxy exports', credit: 'github.com/openproxyhub/proxy-exports',
    url: 'https://raw.githubusercontent.com/openproxyhub/proxy-exports/main/socks5.txt',
    license: 'unverified', kind: 'txt', enabled: false,
  },
  // Reserve pool (off by default):
  {
    id: 'roosterkid', name: 'roosterkid openproxylist', credit: 'github.com/roosterkid/openproxylist',
    url: 'https://raw.githubusercontent.com/roosterkid/openproxylist/main/SOCKS5_RAW.txt',
    license: 'none', kind: 'txt', enabled: false,
  },
  {
    id: 'hideip', name: 'hideip.me', credit: 'github.com/zloi-user/hideip.me',
    url: 'https://raw.githubusercontent.com/zloi-user/hideip.me/main/socks5.txt',
    license: 'none', kind: 'txt', enabled: false,
  },
  {
    id: 'mmpx12', name: 'mmpx12 proxy-list', credit: 'github.com/mmpx12/proxy-list',
    url: 'https://raw.githubusercontent.com/mmpx12/proxy-list/master/socks5.txt',
    license: 'none', kind: 'txt', enabled: false,
  },
  {
    id: 'vakhov', name: 'vakhov fresh-proxy-list', credit: 'github.com/vakhov/fresh-proxy-list',
    url: 'https://raw.githubusercontent.com/vakhov/fresh-proxy-list/master/socks5.txt',
    license: 'MIT', kind: 'txt', enabled: false,
  },
];

const IP_PORT_RE = /(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})/g;
const PROTO_RE = /^\s*(?:socks5h?|socks):\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})/i;

function validIp(ip: string): boolean {
  const parts = ip.split('.');
  return parts.length === 4 && parts.every((p) => Number(p) <= 255);
}

function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/** Format-tolerant ip:port extraction (handles `socks5://`, `:Country` suffixes, comments). */
export function parseTxt(text: string): Candidate[] {
  const out = new Map<string, Candidate>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const prefixed = PROTO_RE.exec(line);
    if (prefixed) {
      addCandidate(out, prefixed[1] ?? '', Number(prefixed[2]), 'txt');
      continue;
    }
    IP_PORT_RE.lastIndex = 0;
    const m = IP_PORT_RE.exec(line);
    if (m) addCandidate(out, m[1] ?? '', Number(m[2]), 'txt');
  }
  return [...out.values()];
}

function addCandidate(
  out: Map<string, Candidate>,
  ip: string,
  port: number,
  source: string,
  meta?: CandidateMeta,
): void {
  if (!validIp(ip) || !validPort(port)) return;
  const id = `${ip}_${port}`;
  const existing = out.get(id);
  if (existing) {
    if (!existing.sources.includes(source)) existing.sources.push(source);
    return;
  }
  out.set(id, { id, ip, port, sources: [source], meta });
}

interface GeonodeEntry {
  ip?: string;
  port?: string | number;
  protocols?: string[];
  anonymityLevel?: string;
  asn?: string;
  isp?: string;
  org?: string;
  city?: string;
  country?: string;
  upTime?: number;
  latency?: number;
}

/** Geonode API: filter to socks5-capable entries and map metadata. */
export function parseGeonode(json: unknown): Candidate[] {
  const out = new Map<string, Candidate>();
  const data = (json as { data?: GeonodeEntry[] } | null | undefined)?.data;
  if (!Array.isArray(data)) return [];
  for (const e of data) {
    if (!e || typeof e.ip !== 'string') continue;
    const protos = Array.isArray(e.protocols) ? e.protocols : [];
    if (!protos.some((p) => p === 'socks5' || p === 'socks4')) continue;
    const port = Number(e.port);
    const meta: CandidateMeta = {
      country: normCountry(e.country),
      city: normStr(e.city, 120),
      asn: normStr(e.asn, 32),
      isp: normStr(e.isp ?? e.org, 190),
      anonymity: normAnonymity(e.anonymityLevel),
      uptimePct: typeof e.upTime === 'number' ? clampPct(e.upTime) : undefined,
      latencyMs: typeof e.latency === 'number' ? Math.round(e.latency) : undefined,
    };
    addCandidate(out, e.ip, port, 'geonode', meta);
  }
  return [...out.values()];
}

interface MonosansEntry {
  protocol?: string;
  host?: string;
  port?: number | string;
  /** Seconds to first byte, as reported by monosans. */
  timeout?: number;
  exit_ip?: string;
  asn?: { autonomous_system_number?: number | string; autonomous_system_organization?: string };
  geolocation?: { country?: { iso_code?: string } };
}

/** monosans proxies.json: top-level array of {protocol, host, port, timeout(s), exit_ip,
 *  asn:{autonomous_system_number, autonomous_system_organization}, geolocation:{country:{iso_code}}}. */
export function parseMonosans(json: unknown): Candidate[] {
  const out = new Map<string, Candidate>();
  if (!Array.isArray(json)) return [];
  for (const e of json as MonosansEntry[]) {
    if (!e || e.protocol !== 'socks5' || typeof e.host !== 'string') continue;
    const port = Number(e.port);
    const meta: CandidateMeta = {
      country: normCountry(e.geolocation?.country?.iso_code),
      asn:
        e.asn?.autonomous_system_number !== undefined
          ? `AS${String(e.asn.autonomous_system_number).replace(/^AS/, '')}`
          : undefined,
      isp: normStr(e.asn?.autonomous_system_organization, 190),
      latencyMs: typeof e.timeout === 'number' && e.timeout > 0 ? Math.round(e.timeout * 1000) : undefined,
      exitIp: typeof e.exit_ip === 'string' ? e.exit_ip : undefined,
    };
    addCandidate(out, e.host, port, 'monosans', meta);
  }
  return [...out.values()];
}

export function parseByKind(kind: SourceKind, text: string): Candidate[] {
  if (kind === 'txt') return parseTxt(text);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  return kind === 'geonode_json' ? parseGeonode(json) : parseMonosans(json);
}

// ── normalisation helpers ───────────────────────────────────────────────────

function normStr(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, max);
  return s === '' ? undefined : s;
}

function normCountry(v: unknown): string | undefined {
  const s = normStr(v, 2);
  return s && /^[A-Za-z]{2}$/.test(s) ? s.toUpperCase() : undefined;
}

function normAnonymity(v: unknown): Anonymity | undefined {
  const s = normStr(v, 12)?.toLowerCase();
  if (s === 'elite' || s === 'anonymous' || s === 'transparent') return s;
  return undefined;
}

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** Validate + dedupe an arbitrary `ip:port` list (seed phase). */
export function parseSeed(text: string): Candidate[] {
  return parseTxt(text).map((c) => ({ ...c, sources: ['seed'] }));
}
