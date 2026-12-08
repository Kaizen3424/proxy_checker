/** Small network helpers: bounded fetches for source lists and JSON APIs. */

const MAX_BYTES = 5 * 1024 * 1024;

export class HttpError extends Error {
  status: number;

  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`);
    this.name = 'HttpError';
    this.status = status;
  }
}

export async function fetchText(
  url: string,
  opts: { timeoutMs: number; userAgent: string },
): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(opts.timeoutMs),
    headers: { 'user-agent': opts.userAgent, accept: 'text/plain,application/json,*/*' },
  });
  if (!res.ok) throw new HttpError(res.status, url);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) throw new Error(`response too large: ${url}`);
  return new TextDecoder().decode(buf);
}

export async function fetchJson<T = unknown>(
  url: string,
  opts: { timeoutMs: number; userAgent: string },
): Promise<T> {
  const text = await fetchText(url, opts);
  return JSON.parse(text) as T;
}

let egressIpCache: { ip: string; at: number } | null = null;

/** Our own outbound IP (used for transparency grading). Cached 1 h per process. */
export async function getEgressIp(
  ipApiUrl: string,
  opts: { timeoutMs: number; userAgent: string },
): Promise<string> {
  if (egressIpCache && Date.now() - egressIpCache.at < 3_600_000) return egressIpCache.ip;
  const json = await fetchJson<{ query?: string }>(ipApiUrl, opts);
  const ip = typeof json.query === 'string' ? json.query : '';
  egressIpCache = { ip, at: Date.now() };
  return ip;
}
