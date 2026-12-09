/**
 * Daily write budget for the Appwrite Cloud Free plan (250 K writes/month).
 *
 * Priority classes:
 *   1 = state transitions (alive/dead flips, proxy creation/deletion) — always allowed
 *   2 = discovery writes (new candidates), meta counters
 *   3 = freshness writes (lastChecked / lastSeen persistence) — dropped first
 *
 * Priority 1 is still stopped at a hard ceiling (1.25 × cap) so a pathological
 * run can never burst past the plan by more than a small margin.
 */

export const P1 = 1;
export const P2 = 2;
export const P3 = 3;
export type Priority = typeof P1 | typeof P2 | typeof P3;

export function dayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

interface Serialized {
  dateKey: string;
  used: number;
}

export class WriteBudget {
  used = 0;
  private dateKey: string;
  readonly cap: number;

  constructor(
    cap: number,
    now: Date = new Date(),
  ) {
    this.cap = cap;
    this.dateKey = dayKey(now);
  }

  static fromSerialized(raw: string | undefined, cap: number, now: Date = new Date()): WriteBudget {
    const b = new WriteBudget(cap, now);
    if (!raw) return b;
    try {
      const s = JSON.parse(raw) as Serialized;
      if (s && s.dateKey === dayKey(now) && Number.isFinite(s.used)) {
        b.used = Math.max(0, Math.floor(s.used));
      }
    } catch {
      /* start fresh */
    }
    return b;
  }

  /** True when the write should proceed. */
  tryConsume(cost: number, priority: Priority): boolean {
    if (cost <= 0) return true;
    if (priority !== P1 && this.used + cost > this.cap) return false;
    if (this.used + cost > this.cap * 1.25) return false; // hard ceiling incl. P1
    this.used += cost;
    return true;
  }

  /** How many unit-cost writes still fit under this priority's ceiling. */
  remainingFor(priority: Priority): number {
    const ceiling = priority === P1 ? this.cap * 1.25 : this.cap;
    return Math.floor(ceiling - this.used);
  }

  /** Consume without checking — caller must stay within remainingFor(). */
  consume(cost: number): void {
    this.used += cost;
  }

  serialize(): string {
    return JSON.stringify({ dateKey: this.dateKey, used: this.used } satisfies Serialized);
  }
}
