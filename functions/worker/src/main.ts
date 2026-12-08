/**
 * Appwrite Function entrypoint.
 *
 * Phases (via execution `path`, default `all`):
 *   GET /setup    — idempotent schema bootstrap (database, tables, columns, bucket)
 *   GET /         — full cycle: collect → validate → publish (lock-guarded)
 *   GET /collect  — single phase
 *   GET /validate — single phase
 *   GET /publish  — single phase
 *   POST /seed    — body {"list": "ip:port\n..."} to ingest external candidates
 */

import { loadConfig } from './config.ts';
import { createRunContext, P2, type RunContext } from './run.ts';
import { Db, setupSchema } from './db.ts';
import { collect } from './phases/collect.ts';
import { validate } from './phases/validate.ts';
import { publish } from './phases/publish.ts';
import { parseSeed } from './sources.ts';

interface Req {
  path?: string;
  bodyJson?: unknown;
}
interface Res {
  json: (data: unknown, status?: number) => unknown;
}

const LOCK_FRESH_MS = 12 * 60_000;

export default async ({ req, res, log, error }: {
  req: Req;
  res: Res;
  log: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}) => {
  const path = (req.path ?? '').replace(/^\/+|\/+$/g, '') || 'all';
  const started = Date.now();

  try {
    if (path === 'debug-env') {
      // Temporary: list env var NAMES only (no values) to debug injection.
      const keys = Object.keys(process.env).filter((k) => /appwrite|worker|judge/i.test(k)).sort();
      log(`[debug-env] keys=${JSON.stringify(keys)}`);
      return res.json({ keys });
    }

    const cfg = loadConfig();

    if (path === 'setup') {
      const result = await setupSchema(cfg);
      log(`[setup] created=${JSON.stringify(result.created)} existing=${result.existing.length}`);
      return res.json({ ok: true, ...result });
    }

    if (path === 'seed') {
      const body = (req.bodyJson ?? {}) as { list?: unknown };
      if (typeof body.list !== 'string' || body.list.trim() === '') {
        return res.json({ error: { code: 'VALIDATION_ERROR', message: 'body must be {"list": "ip:port\\n..."}' } }, 400);
      }
      const ctx = await makeCtx(cfg, log);
      const candidates = parseSeed(body.list);
      const ok = await ctx.writeRows(cfg.tableCandidates, candidates.map((c) => ({
        $id: c.id,
        ip: c.ip,
        port: c.port,
        firstSeen: new Date().toISOString(),
        lastSeen: new Date().toISOString(),
        consecutiveFails: 0,
        status: 'new',
        sources: c.sources,
      })), P2);
      await flushBudget(ctx);
      return res.json({ ok, candidates: candidates.length, budgetUsed: ctx.budget.used });
    }

    if (path !== 'all' && path !== 'collect' && path !== 'validate' && path !== 'publish') {
      return res.json({ error: { code: 'NOT_FOUND', message: `unknown path /${path}` } }, 404);
    }

    // Re-entrancy lock for the expensive paths.
    const preCtx = await makeCtx(cfg, log);
    const lock = await preCtx.db.getMeta('lock');
    if (lock && typeof lock['value'] === 'string') {
      try {
        const prev = JSON.parse(lock['value']) as { runId: string; at: string };
        if (prev.runId !== preCtx.runId && Date.now() - Date.parse(prev.at) < LOCK_FRESH_MS) {
          log(`[lock] run ${prev.runId} still fresh, skipping`);
          return res.json({ ok: true, skipped: true, reason: 'another run is active' });
        }
      } catch {
        /* corrupted lock: proceed */
      }
    }
    const ctx = preCtx;
    await ctx.db.setMeta('lock', { runId: ctx.runId, at: new Date().toISOString() });

    const summary: Record<string, unknown> = { runId: ctx.runId, path };

    if (path === 'all' || path === 'collect') {
      const idx = await loadCandidateIndex(ctx);
      ctx.candidateIndex.clear();
      for (const [k, v] of idx) ctx.candidateIndex.set(k, v);
      summary['collect'] = await collect(ctx);
      await ctx.db.setMeta('sources', ctx.sourceHealth);
    }
    if (path === 'all' || path === 'validate') {
      summary['validate'] = await validate(ctx);
    }
    if (path === 'all' || path === 'publish') {
      summary['publish'] = await publish(ctx);
    }

    summary['checked'] = ctx.checked;
    summary['budgetUsed'] = `${ctx.budget.used}/${ctx.budget.cap}`;
    summary['elapsedMs'] = Date.now() - started;
    await flushBudget(ctx);
    log(`[done] ${JSON.stringify(summary)}`);
    return res.json(summary);
  } catch (e) {
    error(`[fatal] ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    return res.json({ error: { code: 'SERVER_ERROR', message: e instanceof Error ? e.message : String(e) } }, 500);
  }
};

async function makeCtx(cfg: ReturnType<typeof loadConfig>, log: (...a: unknown[]) => void): Promise<RunContext> {
  const raw = await new Db(cfg).getMeta('budget');
  const rawValue = raw && typeof raw['value'] === 'string' ? raw['value'] : undefined;
  return createRunContext(cfg, rawValue, log);
}

async function flushBudget(ctx: RunContext): Promise<void> {
  await ctx.db.setMeta('budget', JSON.parse(ctx.budget.serialize()));
}

async function loadCandidateIndex(
  ctx: RunContext,
): Promise<Map<string, { status: 'pending' | 'new' | 'live' | 'dead' | 'retry'; lastSeen: string }>> {
  const out = new Map<string, { status: 'pending' | 'new' | 'live' | 'dead' | 'retry'; lastSeen: string }>();
  try {
    const data = await ctx.db.downloadGzip<{ candidates?: Record<string, { status: 'pending' | 'new' | 'live' | 'dead' | 'retry'; lastSeen: string }> }>(ctx.cfg.indexFileId);
    if (data?.candidates) {
      for (const [k, v] of Object.entries(data.candidates)) {
        if (v && typeof v.status === 'string' && typeof v.lastSeen === 'string') {
          out.set(k, { status: v.status, lastSeen: v.lastSeen });
        }
      }
    }
  } catch (e) {
    ctx.log(`[index] load failed (${e instanceof Error ? e.message : String(e)}), starting fresh`);
  }
  return out;
}
