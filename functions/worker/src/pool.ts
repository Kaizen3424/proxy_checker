/** Fixed-size concurrency pool with cooperative cancellation. */

export type PoolResult<R> = { ok: true; value: R } | { ok: false; error: unknown };

/**
 * Run `worker` over `items` with at most `limit` concurrent tasks.
 * Individual failures are captured (allSettled semantics). `shouldStop` is
 * checked between task launches so runs can respect their time budget.
 */
export async function asyncPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  shouldStop: () => boolean = () => false,
): Promise<PoolResult<R>[]> {
  const results: PoolResult<R>[] = new Array(items.length);
  let next = 0;
  const n = Math.max(1, Math.min(limit, items.length || 1));

  const runOne = async (): Promise<void> => {
    for (;;) {
      if (shouldStop()) return;
      const i = next++;
      if (i >= items.length) return;
      try {
        results[i] = { ok: true, value: await worker(items[i]!, i) };
      } catch (e) {
        results[i] = { ok: false, error: e };
      }
    }
  };

  await Promise.all(Array.from({ length: n }, () => runOne()));
  return results;
}
