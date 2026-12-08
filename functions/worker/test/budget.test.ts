import { describe, expect, it } from 'vitest';
import { WriteBudget, P1, P2, P3, dayKey } from '../src/budget.js';

describe('WriteBudget', () => {
  it('allows P1 always until the hard ceiling', () => {
    const b = new WriteBudget(100);
    expect(b.tryConsume(60, P2)).toBe(true);
    expect(b.tryConsume(50, P2)).toBe(false); // over cap, not P1
    expect(b.tryConsume(50, P1)).toBe(true); // 110 <= 125
    expect(b.tryConsume(20, P1)).toBe(false); // 130 > 125 hard stop
  });

  it('refuses P3 first conceptually: same cap for P2/P3', () => {
    const b = new WriteBudget(10);
    expect(b.tryConsume(9, P3)).toBe(true);
    expect(b.tryConsume(2, P3)).toBe(false);
    expect(b.tryConsume(1, P1)).toBe(true);
  });

  it('survives serialization round-trip on the same day', () => {
    const now = new Date();
    const a = new WriteBudget(100, now);
    a.tryConsume(40, P2);
    const b = WriteBudget.fromSerialized(a.serialize(), 100, now);
    expect(b.used).toBe(40);
  });

  it('resets on a new day', () => {
    const yesterday = new Date(Date.now() - 86_400_000);
    const a = new WriteBudget(100, yesterday);
    a.tryConsume(90, P2);
    const b = WriteBudget.fromSerialized(a.serialize(), 100, new Date());
    expect(b.used).toBe(0);
    expect(dayKey(new Date())).not.toBe(dayKey(yesterday));
  });
});
