/**
 * GET /judge — proxy judge endpoint.
 *
 * The worker dials this endpoint THROUGH candidate proxies; the response
 * headers reveal what the proxy injected, which grades anonymity:
 *   transparent | anonymous | elite (see worker/src/checker.ts).
 */

import type { APIRoute } from 'astro';

export const GET: APIRoute = async (ctx) => {
  let ip = 'unknown';
  try {
    ip = ctx.clientAddress || 'unknown';
  } catch {
    const xff = ctx.request.headers.get('x-forwarded-for');
    ip = xff ? (xff.split(',')[0] ?? 'unknown').trim() : 'unknown';
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of ctx.request.headers.entries()) {
    headers[k] = v;
  }
  return new Response(JSON.stringify({ ip, headers, ts: new Date().toISOString() }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    },
  });
};
