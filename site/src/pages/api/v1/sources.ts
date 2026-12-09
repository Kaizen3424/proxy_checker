/** GET /api/v1/sources — source registry with health from the last run. */

import type { APIRoute } from 'astro';
import { getSnapshot } from '../../../lib/pool';
import { NoSnapshotError } from '../../../lib/env';
import { STATIC_SOURCES } from '../../../lib/sources-static';
import { checkRate, jsonError, jsonResponse, requestApiKey } from '../_helpers';

export const GET: APIRoute = async (ctx) => {
  const rate = checkRate(ctx);
  if (!rate.ok) {
    return jsonError('RATE_LIMITED', 'too many requests — slow down', 429, {
      'retry-after': String(rate.retryAfterSec),
      'x-ratelimit-remaining': '0',
    });
  }
  let health = new Map<string, { lastFetchAt: string | null; lastStatus: string; entries: number }>();
  try {
    const snapshot = await getSnapshot(undefined, requestApiKey(ctx));
    for (const s of snapshot.sources) {
      health.set(s.id, { lastFetchAt: s.lastFetchAt, lastStatus: s.lastStatus, entries: s.entries });
    }
  } catch (e) {
    if (!(e instanceof NoSnapshotError)) {
      console.error('[sources] snapshot load failed:', e);
      return jsonError('SERVER_ERROR', `failed to load snapshot: ${e instanceof Error ? e.message : String(e)}`, 500);
    }
    // No snapshot yet: serve the static registry with unknown health.
  }

  const data = STATIC_SOURCES.map((s) => ({
    ...s,
    ...(health.get(s.id) ?? { lastFetchAt: null, lastStatus: 'unknown', entries: 0 }),
  }));
  return jsonResponse(
    { data, meta: { total: data.length, enabled: data.filter((s) => s.enabled).length } },
    { 'x-ratelimit-remaining': String(rate.remaining) },
  );
};
