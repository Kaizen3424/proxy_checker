# proxy_checker

Free service that scrapes public SOCKS5 proxy lists from GitHub repos + free APIs,
**validates** them with real handshakes, and publishes the working ones via a
website and a keyless JSON/TXT/CSV API. Runs entirely on the Appwrite Cloud
**Free** plan ($0).

- `RESEARCH.md` — verified source inventory (2026-12-08), Appwrite limits, validation techniques
- `SPEC.md` — the build contract (architecture, data model, API v1, budgets, success criteria)
- `DEPLOY.md` — step-by-step deployment to Appwrite Cloud + operations runbook

```
┌ cron (every 10–60 min) ──────────────┐
│ functions/worker (Appwrite Function) │
│   collect → validate → publish       │  250-socket SOCKS5 check pool,
└──────┬───────────────────────────────┘  change-only writes, daily budget guard
       │                                   │
       ▼                                   ▼
  TablesDB (public read)            Storage: pool.json.gz (gzipped snapshot)
       ▲                                   │
       │            ┌──────────────────────┘
       └── meta ────┤
                    ▼
          site/ (Astro SSR, Appwrite Site)
            /            filterable proxy table
            /api/v1/*    keyless API (json | txt | csv)
            /judge       header-echo endpoint (anonymity grading)
            /docs /sources
```

## Layout

```
shared/types.ts        canonical API contract (duplicated into each package)
functions/worker/      Appwrite Function (TypeScript, Node 22)
  src/sources.ts       15-source registry + tolerant parsers
  src/checker.ts       SOCKS5 dial → ip-api (alive+latency+geo), TLS probe, judge grading
  src/merge.ts         change-only write rules (uptime buckets, latency bands)
  src/budget.ts        daily write budget (250K/mo free-plan guard)
  src/db.ts            TablesDB CRUD + idempotent schema bootstrap + snapshot I/O
  src/phases/          collect / validate / publish
site/                  Astro SSR site (website, API, judge, docs, sources)
  src/lib/query.ts     pure query layer (filters, cursor paging, formats)
  src/lib/pool.ts      snapshot loader (Storage, gzip, 10-min cache)
  src/lib/ratelimit.ts per-IP token bucket (soft limit)
```

## Development

```bash
npm install            # in functions/worker and site
npm test               # 32 worker tests + site contract tests
npm run typecheck      # strict TS in both packages

# live smoke against real sources (network required):
cd functions/worker && RUN_LIVE=1 npx vitest run test/live.smoke.test.ts
```

## Deploy

See `DEPLOY.md`. Short version: `appwrite push functions` → run `/setup` once →
`appwrite push sites` → set env vars → the cron does the rest.
