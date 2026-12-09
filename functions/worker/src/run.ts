/** Shared per-execution context: config, db, budget, in-memory run state. */

import type { Config } from './config.ts';
import { Db } from './db.ts';
import { P1, P2, P3, WriteBudget, type Priority } from './budget.ts';
import { judgeBaseline } from './checker.ts';
import { getEgressIp } from './net.ts';
import type { SourceHealth } from './types.ts';

export interface IndexEntry {
  /** 'pending' = collected but not yet inserted into DB (budget); else DB status. */
  status: 'pending' | 'new' | 'live' | 'dead' | 'retry';
  lastSeen: string;
}

export interface RunContext {
  cfg: Config;
  db: Db;
  budget: WriteBudget;
  runId: string;
  startedAt: number;
  egressIp: string;
  baselineKeys: Set<string>;
  sourceHealth: SourceHealth[];
  checked: number;
  candidateIndex: Map<string, IndexEntry>;
  log: (...args: unknown[]) => void;

  /** Budget-guarded bulk upsert. Returns the number of rows actually written;
   *  a tail that exceeds the remaining budget is deferred (not an error). */
  writeRows(
    tableId: string,
    rows: Record<string, unknown>[],
    priority: Priority,
  ): Promise<number>;

  deadlineReached(): boolean;
  remainingMs(): number;
}

export async function createRunContext(
  cfg: Config,
  budgetRaw: string | undefined,
  log: (...args: unknown[]) => void,
): Promise<RunContext> {
  const db = new Db(cfg);
  const budget = WriteBudget.fromSerialized(budgetRaw, cfg.writeCapPerDay);
  const [egressIp, baselineKeys] = await Promise.all([
    getEgressIp(cfg.ipApiUrl, { timeoutMs: 15_000, userAgent: cfg.userAgent }).catch(() => ''),
    judgeBaseline(cfg).catch(() => new Set<string>()),
  ]);
  const ctx: RunContext = {
    cfg,
    db,
    budget,
    runId: `r${Date.now().toString(36)}`,
    startedAt: Date.now(),
    egressIp,
    baselineKeys,
    sourceHealth: [],
    checked: 0,
    candidateIndex: new Map(),
    log,
    writeRows: async (tableId, rows, priority) => {
      if (rows.length === 0) return 0;
      // Admit the largest prefix that fits this priority's ceiling and defer
      // the tail (collect keeps deferred entries 'pending' for the next run).
      const take = Math.min(rows.length, Math.max(0, budget.remainingFor(priority)));
      if (take < rows.length) {
        log(`[budget] deferring ${rows.length - take} ${priority === P3 ? 'P3' : priority === P2 ? 'P2' : 'P1'} writes to ${tableId} (used ${budget.used}/${budget.cap})`);
      }
      if (take === 0) return 0;
      budget.consume(take);
      await db.upsertRows(tableId, rows.slice(0, take));
      return take;
    },
    deadlineReached: () => Date.now() - ctx.startedAt > cfg.runBudgetMs,
    remainingMs: () => cfg.runBudgetMs - (Date.now() - ctx.startedAt),
  };
  return ctx;
}

export { P1, P2, P3 };
