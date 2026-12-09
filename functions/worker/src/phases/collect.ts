/** collect phase: fetch every enabled source, dedupe, upsert new candidates. */

import { SOURCES, parseByKind } from '../sources.ts';
import { fetchText } from '../net.ts';
import { P1, P2 } from '../budget.ts';
import type { RunContext } from '../run.ts';
import type { Candidate, SourceResult } from '../types.ts';

export interface CollectSummary {
  sources: SourceResult[];
  unique: number;
  inserted: number;
  reactivated: number;
}

export async function collect(ctx: RunContext): Promise<CollectSummary> {
  const { cfg } = ctx;
  const results: SourceResult[] = [];
  const byId = new Map<string, Candidate>();

  for (const src of SOURCES.filter((s) => s.enabled)) {
    try {
      const text = await fetchText(src.url, { timeoutMs: 25_000, userAgent: cfg.userAgent });
      const entries = parseByKind(src.kind, text);
      for (const c of entries) {
        const existing = byId.get(c.id);
        if (existing) {
          for (const s of c.sources) {
            if (!existing.sources.includes(s)) existing.sources.push(s);
          }
          // first non-empty metadata wins
          if (!existing.meta && c.meta) existing.meta = c.meta;
          continue;
        }
        byId.set(c.id, c);
      }
      results.push({ id: src.id, ok: true, status: 'ok', entries: entries.length });
    } catch (e) {
      results.push({
        id: src.id,
        ok: false,
        status: `error: ${String((e as Error).message ?? e).slice(0, 80)}`,
        entries: 0,
      });
    }
  }

  // Merge into the candidate index carried from the previous publish.
  const now = new Date().toISOString();
  let inserted = 0;
  let reactivated = 0;
  const freshRows: Record<string, unknown>[] = [];
  const reactivateRows: Record<string, unknown>[] = [];

  for (const c of byId.values()) {
    const known = ctx.candidateIndex.get(c.id);
    if (!known || known.status === 'pending') {
      ctx.candidateIndex.set(c.id, { status: 'pending', lastSeen: now });
      freshRows.push(candidateRow(c, now, 'new'));
    } else {
      known.lastSeen = now;
      if (known.status === 'dead') {
        // A source re-reports a previously dead proxy → schedule a retry.
        known.status = 'retry';
        reactivateRows.push({
          $id: c.id,
          status: 'retry',
          lastSeen: now,
          consecutiveFails: 0,
        });
        reactivated++;
      }
    }
  }

  const writtenNew = await ctx.writeRows(cfg.tableCandidates, freshRows, P2);
  // Mark only what actually landed; the deferred tail stays 'pending' and is
  // retried next run.
  for (const r of freshRows.slice(0, writtenNew)) ctx.candidateIndex.set(String(r['$id']), { status: 'new', lastSeen: now });
  inserted = writtenNew;
  if (reactivateRows.length > 0) {
    const writtenRe = await ctx.writeRows(cfg.tableCandidates, reactivateRows, P1);
    if (writtenRe < reactivateRows.length) {
      // Roll back the in-memory transition for the deferred tail.
      for (const r of reactivateRows.slice(writtenRe)) {
        const entry = ctx.candidateIndex.get(String(r['$id']));
        if (entry) entry.status = 'dead';
      }
      reactivated = writtenRe;
    }
  }

  ctx.sourceHealth = SOURCES.map((src) => {
    const r = results.find((x) => x.id === src.id);
    return {
      id: src.id,
      name: src.name,
      credit: src.credit,
      url: src.url,
      license: src.license,
      enabled: src.enabled,
      lastFetchAt: now,
      lastStatus: r ? r.status : 'skipped',
      entries: r ? r.entries : 0,
    };
  });

  ctx.log(`[collect] sources ok=${results.filter((r) => r.ok).length}/${results.length} unique=${byId.size} new=${inserted} reactivated=${reactivated}`);
  return { sources: results, unique: byId.size, inserted, reactivated };
}

function candidateRow(c: Candidate, now: string, status: 'new'): Record<string, unknown> {
  return {
    $id: c.id,
    ip: c.ip,
    port: c.port,
    firstSeen: now,
    lastSeen: now,
    consecutiveFails: 0,
    status,
    sources: c.sources,
    metaCountry: c.meta?.country ?? null,
    metaAnonymity: c.meta?.anonymity ?? null,
    metaUptimePct: c.meta?.uptimePct ?? null,
  };
}

/** First-run helper: without a persisted index every candidate is new; make
 *  sure the very first run can insert the whole discovery set. */
export function firstRunBudgetHint(ctx: RunContext): string | null {
  if (ctx.candidateIndex.size > 0) return null;
  return `first run: set WORKER_WRITE_CAP_PER_DAY>=${ctx.cfg.writeCapPerDay} or re-run until all candidates are inserted`;
}
