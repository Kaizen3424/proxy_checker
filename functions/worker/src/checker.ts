/**
 * Proxy validation: SOCKS5 dial → ip-api (alive + latency + exit IP + geo),
 * optional TLS-capability check, optional judge-based anonymity grading.
 */

import * as http from 'node:http';
import * as https from 'node:https';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { Config } from './config.js';
import type { Anonymity } from './types.js';

export interface CheckOutcome {
  alive: boolean;
  error?: string;
  latencyMs?: number;
  exitIp?: string;
  country?: string;
  city?: string;
  isp?: string;
  asn?: string;
  ssl?: boolean;
  anonymity?: Anonymity;
}

export interface CheckOptions {
  /** Run the TLS-over-SOCKS check and set `ssl`. */
  needSsl?: boolean;
  /** Run the judge check and set `anonymity` (falls back to 'unknown'). */
  needJudge?: boolean;
  /** Header keys a direct (non-proxy) request to the judge produced. */
  baselineKeys?: Set<string>;
  /** Our own egress IP for transparency grading. */
  egressIp?: string;
}

type Headers = Record<string, string>;

const UA = 'proxy-checker-worker/0.1';

function requestVia(
  agent: http.Agent,
  urlStr: string,
  opts: { totalMs: number; maxBytes: number },
): Promise<{ status: number; body: string; ms: number }> {
  const url = new URL(urlStr);
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const req = mod.get(
      url,
      {
        agent,
        headers: { 'user-agent': UA, accept: '*/*', connection: 'close' },
        timeout: opts.totalMs,
        signal: AbortSignal.timeout(opts.totalMs),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            req.destroy(new Error('response too large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            ms: Date.now() - start,
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('socket timeout')));
    req.on('error', reject);
  });
}

function normAsn(v: unknown): string {
  if (typeof v !== 'string' || v === '') return '';
  const first = v.trim().split(/\s+/)[0] ?? '';
  return /^AS\d+$/i.test(first) ? first.toUpperCase() : '';
}

const TLS_PROBE = 'https://www.cloudflare.com/cdn-cgi/trace';

/** One full validation of a candidate ip:port. Never throws. */
export async function checkProxy(
  ip: string,
  port: number,
  cfg: Config,
  opts: CheckOptions = {},
): Promise<CheckOutcome> {
  // socks5h: resolve the destination hostname at the proxy (remote DNS).
  // Plain socks5:// resolves locally and can hand the proxy an address it
  // cannot reach (e.g. IPv6), which proxies reject as NetworkUnreachable.
  const agent = new SocksProxyAgent(`socks5h://${ip}:${port}`, { timeout: cfg.connectTimeoutMs });
  try {
    const r = await requestVia(agent, cfg.ipApiUrl, { totalMs: cfg.totalTimeoutMs, maxBytes: 65_536 });
    if (r.status !== 200) return { alive: false, error: `status ${r.status}` };
    let api: Record<string, unknown>;
    try {
      api = JSON.parse(r.body) as Record<string, unknown>;
    } catch {
      return { alive: false, error: 'bad json from ip-api' };
    }
    if (api['status'] !== 'success' || typeof api['query'] !== 'string') {
      return { alive: false, error: 'ip-api reported failure' };
    }
    const out: CheckOutcome = {
      alive: true,
      latencyMs: r.ms,
      exitIp: api['query'],
      country: typeof api['countryCode'] === 'string' ? api['countryCode'] : '',
      city: typeof api['city'] === 'string' ? api['city'].slice(0, 120) : '',
      isp: typeof api['isp'] === 'string' ? api['isp'].slice(0, 190) : '',
      asn: normAsn(api['as']),
    };
    if (opts.needSsl) out.ssl = await probeTls(agent, cfg);
    if (opts.needJudge) {
      out.anonymity = await judgeAnonymity(agent, cfg, opts);
    }
    return out;
  } catch (e) {
    return { alive: false, error: errMsg(e) };
  } finally {
    try {
      agent.destroy();
    } catch {
      /* ignore */
    }
  }
}

async function probeTls(agent: http.Agent, cfg: Config): Promise<boolean> {
  try {
    const r = await requestVia(agent, TLS_PROBE, { totalMs: cfg.totalTimeoutMs, maxBytes: 8192 });
    return r.status === 200;
  } catch {
    return false;
  }
}

async function judgeAnonymity(agent: http.Agent, cfg: Config, opts: CheckOptions): Promise<Anonymity> {
  for (const url of cfg.judgeUrls) {
    try {
      const r = await requestVia(agent, url, { totalMs: cfg.totalTimeoutMs, maxBytes: 32_768 });
      if (r.status !== 200) continue;
      const headers = parseJudgeBody(r.body);
      if (!headers) continue;
      const grade = gradeAnonymity(headers, opts.egressIp ?? '', opts.baselineKeys ?? new Set());
      if (grade) return grade;
    } catch {
      /* try next judge */
    }
  }
  return 'unknown';
}

/** Detect the judge format: our JSON {ip, headers} or azenv-style `KEY = value` text. */
export function parseJudgeBody(body: string): Headers | null {
  const trimmed = body.trim();
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as { headers?: Record<string, string> };
      if (json.headers && typeof json.headers === 'object') {
        const out: Headers = {};
        for (const [k, v] of Object.entries(json.headers)) {
          out[k.toLowerCase()] = String(v);
        }
        return out;
      }
      return null;
    } catch {
      return null;
    }
  }
  // azenv-style plain text: "HTTP_X_FORWARDED_FOR = 1.2.3.4"
  const out: Headers = {};
  for (const line of trimmed.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9\-_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase().replace(/^http_/, '');
    out[key] = m[2]!.trim();
  }
  return Object.keys(out).length > 0 ? out : null;
}

const PROXY_HEADER_KEYS = [
  'via',
  'forwarded',
  'proxy-connection',
  'proxy_connection',
  'x-forwarded-for',
  'x_forwarded_for',
  'x-real-ip',
  'x_real_ip',
  'client-ip',
  'client_ip',
];

/**
 * ProxyBroker-style grading (pure, unit-tested):
 *  - our egress IP visible in any header  → transparent
 *  - proxy-introduced hop headers present → anonymous
 *  - nothing added                        → elite
 * `baselineKeys` excludes headers our own edge adds to every request.
 */
export function gradeAnonymity(
  headers: Headers,
  egressIp: string,
  baselineKeys: Set<string>,
): Anonymity | null {
  const values = Object.values(headers);
  if (egressIp && values.some((v) => v.includes(egressIp))) return 'transparent';
  const added = Object.keys(headers).filter(
    (k) => PROXY_HEADER_KEYS.includes(k) && !baselineKeys.has(k),
  );
  if (added.length > 0) return 'anonymous';
  return 'elite';
}

/** Fetch the judge directly (no proxy) once per run to learn edge-added headers. */
export async function judgeBaseline(cfg: Config): Promise<Set<string>> {
  for (const url of cfg.judgeUrls) {
    try {
      const r = await requestVia(new http.Agent({ timeout: cfg.totalTimeoutMs }), url, {
        totalMs: cfg.totalTimeoutMs,
        maxBytes: 32_768,
      });
      if (r.status !== 200) continue;
      const headers = parseJudgeBody(r.body);
      if (headers) return new Set(Object.keys(headers));
    } catch {
      /* try next */
    }
  }
  return new Set();
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
