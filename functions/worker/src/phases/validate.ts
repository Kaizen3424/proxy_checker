/**
 * validate phase: check new candidates, a rotating slice of the live pool, and
 * retry candidates whose sources re-reported them. Writes are change-only and
 * budget-guarded (see budget.ts).
 */

import { Query } from 'node-appwrite';
import { asyncPool } from '../pool.ts';
import { checkProxy } from '../checker.ts';
import { P1, P3, type Priority } from '../budget.ts';
import { proxyId } from '../config.ts';
import type { RunContext } from '../run.ts';
import type { Anonymity, CandidateRow, ProxyRow } from '../types.ts';
import type { CheckOptions, CheckOutcome } from '../checker.ts';
import { mergeLiveUpdate, mergeProxyDeath } from '../merge.ts';

export interface ValidateSummary {
  checked: number;
  alive: number;
  dead: number;
  created: number;
  removed: number;
  writes: number;
}

type Target =
  | { kind: 'candidate'; row: CandidateRow }
  | { kind: 'proxy'; row: ProxyRow };

const STALE_TIMESTAMP_MS = 20 * 3600_000;
const JUDGE_REFRESH_MS = 48 * 3600_000;

export async function validate(ctx: RunContext): Promise<ValidateSummary> {
  const { cfg, db } = ctx;

  const [newRows, retryRows, proxyRows] = await Promise.all([
    db.list(cfg.tableCandidates, [
      Query.equal('status', 'new'),
      Query.orderAsc('firstSeen'),
      Query.limit(cfg.newSliceCap),
    ]),
    db.list(cfg.tableCandidates, [
      Query.equal('status', 'retry'),
      Query.orderAsc('lastSeen'),
      Query.limit(cfg.retryCap),
    ]),
    db.list(cfg.tableProxies, [
      Query.orderAsc('lastChecked'),
      Query.limit(cfg.rotationCap),
    ]),
  ]);

  const targets: Target[] = [
    ...newRows.map((row) => ({ kind: 'candidate' as const, row: row as unknown as CandidateRow })),
    ...retryRows.map((row) => ({ kind: 'candidate' as const, row: row as unknown as CandidateRow })),
    ...proxyRows.map((row) => ({ kind: 'proxy' as const, row: row as unknown as ProxyRow })),
  ];

  const summary: ValidateSummary = {
    checked: 0, alive: 0, dead: 0, created: 0, removed: 0, writes: 0,
  };

  await asyncPool(
    targets,
    cfg.concurrency,
    async (t) => {
      if (ctx.deadlineReached()) return;
      const outcome = await checkProxy(t.row.ip, t.row.port, cfg, checkOpts(t, ctx));
      ctx.checked++;
      summary.checked++;
      const writes = await applyOutcome(ctx, t, outcome);
      summary.writes += writes;
      if (outcome.alive) summary.alive++;
      else summary.dead++;
    },
    () => ctx.deadlineReached(),
  );

  ctx.log(
    `[validate] checked=${summary.checked} alive=${summary.alive} dead=${summary.dead} ` +
      `created=${summary.created} removed=${summary.removed} writes=${summary.writes} ` +
      `budgetUsed=${ctx.budget.used}/${ctx.budget.cap}`,
  );
  return summary;
}

function checkOpts(t: Target, ctx: RunContext): CheckOptions {
  if (t.kind === 'candidate') {
    return { needSsl: true, needJudge: true, egressIp: ctx.egressIp, baselineKeys: ctx.baselineKeys };
  }
  const row = t.row;
  const last = Date.parse(row.lastChecked || '') || 0;
  return {
    needSsl: !row.ssl,
    needJudge: row.anonymity === 'unknown' || Date.now() - last > JUDGE_REFRESH_MS,
    egressIp: ctx.egressIp,
    baselineKeys: ctx.baselineKeys,
  };
}

async function applyOutcome(
  ctx: RunContext,
  t: Target,
  outcome: CheckOutcome,
): Promise<number> {
  return t.kind === 'candidate'
    ? applyCandidateOutcome(ctx, t.row, outcome)
    : applyProxyOutcome(ctx, t.row, outcome);
}

// ── candidates (discovery) ──────────────────────────────────────────────────

async function applyCandidateOutcome(
  ctx: RunContext,
  row: CandidateRow,
  outcome: CheckOutcome,
): Promise<number> {
  const { cfg } = ctx;
  const now = new Date().toISOString();

  if (outcome.alive) {
    const anonymity: Anonymity =
      outcome.anonymity && outcome.anonymity !== 'unknown'
        ? outcome.anonymity
        : ((row as unknown as Record<string, unknown>)['metaAnonymity'] as Anonymity | undefined) ?? 'unknown';
    const proxyRow = {
      $id: proxyId(row.ip, row.port),
      ip: row.ip,
      port: row.port,
      latencyMs: Math.round(outcome.latencyMs ?? 9999),
      exitIp: outcome.exitIp ?? null,
      country: outcome.country ?? '',
      city: outcome.city ?? '',
      asn: outcome.asn ?? '',
      isp: outcome.isp ?? '',
      anonymity,
      uptimePct: 100,
      ssl: outcome.ssl ?? false,
      lastChecked: now,
      firstSeen: now,
      sources: ((row as unknown as Record<string, unknown>)['sources'] as string[] | undefined) ?? [],
      checksTotal: 1,
      checksSuccess: 1,
      recent: '1',
      consecutiveFails: 0,
    };
    const nProxy = await ctx.writeRows(cfg.tableProxies, [proxyRow], P1);
    const nCand = await ctx.writeRows(
      cfg.tableCandidates,
      [{ $id: row.$id, status: 'live', consecutiveFails: 0, lastSeen: now }],
      P1,
    );
    if (nProxy > 0) {
      ctx.candidateIndex.set(row.$id, { status: 'live', lastSeen: now });
      return nCand > 0 ? 2 : 1;
    }
    return 0;
  }

  const fails = (row.consecutiveFails ?? 0) + 1;
  const status = fails >= 3 ? 'dead' : row.status === 'retry' ? 'retry' : 'new';
  const n = await ctx.writeRows(
    cfg.tableCandidates,
    [{ $id: row.$id, consecutiveFails: fails, status, lastSeen: now }],
    P1,
  );
  if (n > 0) ctx.candidateIndex.set(row.$id, { status, lastSeen: now });
  return n > 0 ? 1 : 0;
}

// ── proxies (live pool) ─────────────────────────────────────────────────────

async function applyProxyOutcome(
  ctx: RunContext,
  row: ProxyRow,
  outcome: CheckOutcome,
): Promise<number> {
  const { cfg } = ctx;
  const now = new Date().toISOString();

  if (!outcome.alive) {
    const death = mergeProxyDeath(row, now);
    if (death.remove) {
      let writes = 0;
      try {
        await ctx.db.deleteRow(cfg.tableProxies, row.$id);
        if (ctx.budget.tryConsume(1, P1)) writes++;
      } catch {
        /* already gone */
      }
      const n = await ctx.writeRows(
        cfg.tableCandidates,
        [{ $id: row.$id, status: 'dead', consecutiveFails: 3, lastSeen: now }],
        P1,
      );
      if (n > 0) {
        ctx.candidateIndex.set(row.$id, { status: 'dead', lastSeen: now });
        writes++;
      }
      return writes;
    }
    if (!death.changes) return 0;
    const nDeath = await ctx.writeRows(cfg.tableProxies, [death.changes], P1);
    return nDeath > 0 ? 1 : 0;
  }

  const merge = mergeLiveUpdate(row, outcome, now, STALE_TIMESTAMP_MS);
  if (!merge) return 0;
  const priority: Priority = merge.priority === P1 ? P1 : P3;
  const nMerge = await ctx.writeRows(cfg.tableProxies, [merge.changes], priority);
  return nMerge > 0 ? 1 : 0;
}
