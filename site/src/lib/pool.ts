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

export async function getSnapshot(env: SiteEnv = siteEnv(), apiKey?: string): Promise<Snapshot> {
  if (cache && nowFn() - cache.fetchedAt < env.cacheTtlMs) return cache.snapshot;
  if (inflight) return inflight;
  inflight = load(env, apiKey ?? env.apiKey);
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

async function load(env: SiteEnv, apiKey: string): Promise<Snapshot> {
  if (!env.projectId || !apiKey) throw new NoSnapshotError();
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
