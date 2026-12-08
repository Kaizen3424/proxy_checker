import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../src/lib/ratelimit';

describe('rate limiter', () => {
  it('allows a burst then 429s with retry-after', () => {
    const rl = createRateLimiter({ capacity: 5, refillPerMin: 60 }); // 1/s
    for (let i = 0; i < 5; i++) {
      expect(rl.check('1.1.1.1').ok).toBe(true);
    }
    const denied = rl.check('1.1.1.1');
    expect(denied.ok).toBe(false);
    expect(denied.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(denied.retryAfterSec).toBeLessThanOrEqual(1);
  });

  it('refills over time', () => {
    const rl = createRateLimiter({ capacity: 1, refillPerMin: 60 });
    expect(rl.check('2.2.2.2').ok).toBe(true);
    expect(rl.check('2.2.2.2').ok).toBe(false);
    // fake ~2s passing
    const orig = Date.now;
    const base = orig();
    Date.now = () => base + 2000;
    try {
      expect(rl.check('2.2.2.2').ok).toBe(true);
    } finally {
      Date.now = orig;
    }
  });

  it('tracks keys independently', () => {
    const rl = createRateLimiter({ capacity: 1, refillPerMin: 0 });
    expect(rl.check('a').ok).toBe(true);
    expect(rl.check('b').ok).toBe(true);
    expect(rl.check('a').ok).toBe(false);
    expect(rl.size()).toBe(2);
  });
});
