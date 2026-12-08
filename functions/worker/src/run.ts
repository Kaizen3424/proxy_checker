/** Shared per-execution context: config, db, budget, in-memory run state. */

import type { Config } from './config.js';
import { Db } from './db.js';
import { P1, P2, P3, WriteBudget, type Priority } from './budget.js';
import { judgeBaseline } from './checker.js';
import { getEgressIp } from './net.js';
import type { SourceHealth } from './types.js';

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

  /** Budget-guarded bulk upsert. Returns false when the budget refused. */
  writeRows(
    tableId: string,
    rows: Record<string, unknown>[],
    priority: Priority,
  ): Promise<boolean>;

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
      if (rows.length === 0) return true;
      if (!budget.tryConsume(rows.length, priority)) {
        log(`[budget] refused ${rows.length} ${priority === P3 ? 'P3' : priority === P2 ? 'P2' : 'P1'} writes to ${tableId} (used ${budget.used}/${budget.cap})`);
        return false;
      }
      await db.upsertRows(tableId, rows);
      return true;
    },
    deadlineReached: () => Date.now() - ctx.startedAt > cfg.runBudgetMs,
    remainingMs: () => cfg.runBudgetMs - (Date.now() - ctx.startedAt),
  };
  return ctx;
}

export { P1, P2, P3 };
