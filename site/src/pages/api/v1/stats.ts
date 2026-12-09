/** GET /api/v1/stats — aggregate stats from the current snapshot. */

import type { APIRoute } from 'astro';
import { getSnapshot } from '../../../lib/pool';
import { NoSnapshotError } from '../../../lib/env';
import { checkRate, jsonError, jsonResponse, requestApiKey } from '../_helpers';

export const GET: APIRoute = async (ctx) => {
  const rate = checkRate(ctx);
  if (!rate.ok) {
    return jsonError('RATE_LIMITED', 'too many requests — slow down', 429, {
      'retry-after': String(rate.retryAfterSec),
      'x-ratelimit-remaining': '0',
    });
  }
  try {
    const snapshot = await getSnapshot(undefined, requestApiKey(ctx));
    return jsonResponse({ ...snapshot.stats }, { 'x-ratelimit-remaining': String(rate.remaining) });
  } catch (e) {
    if (e instanceof NoSnapshotError) {
      return jsonError('NOT_READY', 'the checker has not published a snapshot yet — try again in a few minutes', 503);
    }
    console.error(`[${f}] snapshot load failed:`, e);
    return jsonError('SERVER_ERROR', `failed to load snapshot: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
};
