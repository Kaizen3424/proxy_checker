/** Snapshot loader: Storage gzipped pool.json.gz with a small in-memory cache. */

import { gunzipSync } from 'node:zlib';
import { siteEnv, NoSnapshotError, type SiteEnv } from './env';
import type { Snapshot } from './types';

interface Cache {
  snapshot: Snapshot;
  fetchedAt: number;
}

let cache: Cache | null = null;
let inflight: Promise<Snapshot> | null = null;

export function clearCacheForTests(): void {
  cache = null;
  inflight = null;
}

/** Age-resolver for tests. */
let nowFn: () => number = () => Date.now();
export function setNowForTests(fn: () => number): void {
  nowFn = fn;
}

export async function getSnapshot(env: SiteEnv = siteEnv(), headerKey?: string): Promise<Snapshot> {
  if (cache && nowFn() - cache.fetchedAt < env.cacheTtlMs) return cache.snapshot;
  if (inflight) return inflight;
  inflight = load(env, headerKey);
  try {
    const snapshot = await inflight;
    cache = { snapshot, fetchedAt: nowFn() };
    return snapshot;
  } catch (e) {
    // Serve stale data rather than failing when we have any.
    if (cache) {
      // Retry sooner than the full TTL.
      cache = { ...cache, fetchedAt: nowFn() - env.cacheTtlMs + 30_000 };
      return cache.snapshot;
    }
    throw e;
  } finally {
    inflight = null;
  }
}

/**
 * Key candidates in priority order: an explicitly configured env key first
 * (SITE_APPWRITE_API_KEY — fully under our control), then the ephemeral key
 * Appwrite injects as the x-appwrite-key request header (usable only when the
 * site's granted scopes include Storage read).
 */
function keyCandidates(env: SiteEnv, headerKey?: string): string[] {
  const keys: string[] = [];
  if (env.apiKey) keys.push(env.apiKey);
  if (headerKey && !keys.includes(headerKey)) keys.push(headerKey);
  return keys;
}

async function load(env: SiteEnv, headerKey?: string): Promise<Snapshot> {
  const keys = keyCandidates(env, headerKey);
  if (!env.projectId || keys.length === 0) throw new NoSnapshotError();
  let lastErr: unknown = null;
  for (const key of keys) {
    try {
      return await fetchSnapshot(env, key);
    } catch (e) {
      if (e instanceof NoSnapshotError) throw e; // 404: no point retrying with another key
      lastErr = e;
    }
  }
  throw lastErr ?? new NoSnapshotError();
}

async function fetchSnapshot(env: SiteEnv, apiKey: string): Promise<Snapshot> {
  const url = `${env.endpoint}/storage/buckets/${env.bucketId}/files/${env.poolFileId}/download?project=${env.projectId}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'x-appwrite-project': env.projectId, 'x-appwrite-key': apiKey },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    // Network/DNS/TLS failure reaching the Appwrite API from the SSR runtime.
    throw new Error(`snapshot fetch network error: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (res.status === 404) throw new NoSnapshotError();
  if (!res.ok) throw new Error(`snapshot fetch failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  let parsed: unknown;
  try {
    parsed = JSON.parse(gunzipSync(buf).toString('utf8'));
  } catch {
    throw new Error('snapshot is not valid gzipped JSON');
  }
  const snap = parsed as Snapshot;
  if (!snap || !Array.isArray(snap.proxies) || typeof snap.version !== 'string') {
    throw new Error('snapshot shape invalid');
  }
  return snap;
}
