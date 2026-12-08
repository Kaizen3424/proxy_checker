/** Best-effort in-memory per-IP token bucket (keyless soft rate limit). */

export interface RateDecision {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string): RateDecision;
  size(): number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export function createRateLimiter(opts: { capacity: number; refillPerMin: number }): RateLimiter {
  const capacity = Math.max(1, opts.capacity);
  const refillPerSec = opts.refillPerMin / 60;
  const buckets = new Map<string, Bucket>();
  const PRUNE_AT = 10_000;
  const MAX_IDLE_MS = 3_600_000;

  return {
    check(key: string): RateDecision {
      const now = Date.now();
      if (buckets.size > PRUNE_AT) prune(now);
      const b = buckets.get(key) ?? { tokens: capacity, updatedAt: now };
      const elapsedSec = Math.max(0, (now - b.updatedAt) / 1000);
      b.tokens = Math.min(capacity, b.tokens + elapsedSec * refillPerSec);
      b.updatedAt = now;
      if (b.tokens >= 1) {
        b.tokens -= 1;
        buckets.set(key, b);
        return { ok: true, remaining: Math.floor(b.tokens), retryAfterSec: 0 };
      }
      buckets.set(key, b);
      return { ok: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((1 - b.tokens) / refillPerSec)) };
    },
    size() {
      return buckets.size;
    },
  };

  function prune(now: number): void {
    for (const [k, b] of buckets) {
      if (now - b.updatedAt > MAX_IDLE_MS) buckets.delete(k);
    }
  }
}
