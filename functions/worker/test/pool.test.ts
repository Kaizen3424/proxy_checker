import { describe, expect, it } from 'vitest';
import { asyncPool } from '../src/pool.ts';

describe('asyncPool', () => {
  it('maps all items with results in order', async () => {
    const out = await asyncPool([1, 2, 3], 2, async (n) => n * 10);
    expect(out.map((r) => (r.ok ? r.value : -1))).toEqual([10, 20, 30]);
  });

  it('captures individual failures', async () => {
    const out = await asyncPool([1, 2, 3], 3, async (n) => {
      if (n === 2) throw new Error('boom');
      return n;
    });
    expect(out[0]).toEqual({ ok: true, value: 1 });
    expect(out[1]!.ok).toBe(false);
    expect(out[2]).toEqual({ ok: true, value: 3 });
  });

  it('stops launching new tasks when shouldStop fires', async () => {
    let launched = 0;
    const out = await asyncPool([1, 2, 3, 4, 5], 1, async (n) => {
      launched++;
      return n;
    }, () => launched >= 2);
    const okCount = out.filter((r) => r && r.ok).length;
    expect(launched).toBeLessThan(5);
    expect(okCount).toBe(launched);
  });

  it('respects the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    await asyncPool(Array.from({ length: 50 }, (_, i) => i), 5, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(peak).toBeLessThanOrEqual(5);
  });
});
