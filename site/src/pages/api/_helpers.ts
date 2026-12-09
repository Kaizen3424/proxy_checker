/** Shared helpers for API routes: rate limiting, errors, headers. */

import type { APIContext } from 'astro';
import { createRateLimiter, type RateLimiter } from '../../lib/ratelimit';

const limiter: RateLimiter = createRateLimiter({ capacity: 60, refillPerMin: 30 });

export function checkRate(ctx: APIContext): { ok: true; remaining: number } | { ok: false; retryAfterSec: number } {
  const ip = clientIp(ctx);
  const d = limiter.check(ip);
  return d.ok ? { ok: true, remaining: d.remaining } : { ok: false, retryAfterSec: d.retryAfterSec };
}

export function clientIp(ctx: APIContext): string {
  try {
    if (ctx.clientAddress) return ctx.clientAddress;
  } catch {
    /* platform dependent */
  }
  const xff = ctx.request.headers.get('x-forwarded-for');
  return xff ? (xff.split(',')[0] ?? 'unknown').trim() : 'unknown';
}

/**
 * Appwrite Sites delivers the site's ephemeral API key on the `x-appwrite-key`
 * request header of every SSR request — there is no env var for it at runtime.
 * Server-side Appwrite calls (Storage snapshot reads) must forward it.
 */
export function requestApiKey(ctx: APIContext): string | undefined {
  return ctx.request.headers.get('x-appwrite-key') ?? undefined;
}

export const CACHE_HEADERS: Record<string, string> = {
  'cache-control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=300',
  'access-control-allow-origin': '*',
};

export interface ApiError {
  error: { code: string; message: string };
}

export function jsonError(code: string, message: string, status: number, extraHeaders: Record<string, string> = {}): Response {
  const body = JSON.stringify({ error: { code, message } } satisfies ApiError);
  return new Response(body, {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CACHE_HEADERS, ...extraHeaders },
  });
}

export function jsonResponse(data: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CACHE_HEADERS, ...extraHeaders },
  });
}
