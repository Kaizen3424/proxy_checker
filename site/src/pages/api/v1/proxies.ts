/**
 * GET /api/v1/proxies
 * Params: country (repeatable ISO-2), anonymity (repeatable), minUptime,
 *         maxLatency, limit (1-100), cursor, format (json|txt|csv), protocol.
 * Contract: SPEC.md §API v1 — covered by test/query.test.ts.
 */

import type { APIRoute } from 'astro';
import { getSnapshot } from '../../../lib/pool';
import { NoSnapshotError } from '../../../lib/env';
import { applyQuery, parseQuery, toCsv, toTxt, CursorError } from '../../../lib/query';
import { CACHE_HEADERS, checkRate, jsonError, jsonResponse, requestApiKey } from '../_helpers';

export const GET: APIRoute = async (ctx) => {
  const rate = checkRate(ctx);
  if (!rate.ok) {
    return jsonError('RATE_LIMITED', 'too many requests — slow down', 429, {
      'retry-after': String(rate.retryAfterSec),
      'x-ratelimit-remaining': '0',
    });
  }

  const url = new URL(ctx.request.url);
  const parsed = parseQuery(url.searchParams);
  if (parsed.error || !parsed.query) {
    return jsonError(parsed.error?.code ?? 'VALIDATION_ERROR', parsed.error?.message ?? 'invalid query', 400);
  }

  let snapshot;
  try {
    snapshot = await getSnapshot(undefined, requestApiKey(ctx));
  } catch (e) {
    if (e instanceof NoSnapshotError) {
      return jsonError('NOT_READY', 'the checker has not published a snapshot yet — try again in a few minutes', 503);
    }
    console.error(`[${f}] snapshot load failed:`, e);
    return jsonError('SERVER_ERROR', `failed to load snapshot: ${e instanceof Error ? e.message : String(e)}`, 500);
  }

  try {
    const { data, total, nextCursor } = applyQuery(snapshot, parsed.query);
    const headers = { 'x-ratelimit-remaining': String(rate.remaining) };

    if (parsed.query.format === 'txt') {
      return new Response(toTxt(data), {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', ...CACHE_HEADERS, ...headers },
      });
    }
    if (parsed.query.format === 'csv') {
      return new Response(toCsv(data), {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8', ...CACHE_HEADERS, ...headers },
      });
    }

    return jsonResponse(
      {
        data,
        pagination: { total, nextCursor },
        meta: { lastUpdatedAt: snapshot.updatedAt, version: snapshot.version },
      },
      headers,
    );
  } catch (e) {
    if (e instanceof CursorError) {
      return jsonError(e.code, e.message, 400);
    }
    return jsonError('SERVER_ERROR', 'query failed', 500);
  }
};
