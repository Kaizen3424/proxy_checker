# SPEC: Free SOCKS5 Proxy Checker (Appwrite Cloud Free)

Status: **draft for review** · Research basis: `RESEARCH.md` (verified 2026-12-08)

## Objective

A free, keyless service that aggregates public **SOCKS5** proxy lists from actively-maintained GitHub repos and free APIs, **validates** each proxy with real handshakes, and publishes only the working ones via:

- a **website** (filterable list + API docs + source attribution), and
- a **keyless JSON/TXT API** with soft rate limits.

Success looks like: a live pool of 1–4 k verified SOCKS5 proxies, each re-checked at least every ~60 minutes, API p95 < 300 ms from cache, and a projected DB-write total that stays under the Appwrite Cloud Free 250 K writes/month quota.

**Explicitly out of scope (v1):** HTTP/HTTPS/SOCKS4 protocols, API keys/accounts, proxy authentication, user accounts, bulk SLAs.

## Decisions locked by you

| Decision | Choice |
|---|---|
| Hosting | Appwrite Cloud **Free** plan ($0), self-host later possible via same code |
| Protocols | **SOCKS5 only** |
| API access | **Fully open, keyless**, soft per-IP rate limit |
| Process | Spec review → build |

## Architecture

```
 cron (every 10–60 min; idempotent at any cadence)
┌─────────────────────────────────────────────┐
│ Function "worker"  (Node 22, ≤900 s)        │
│  collect   → fetch + parse + dedupe sources │
│  validate  → SOCKS5 handshake pool (250 cc) │
│  publish   → prune dead + write snapshot    │
└───────┬─────────────────────────────────────┘
        │ TablesDB (changed-only writes)              ┌ Site (Astro SSR, 1 of ∞ free sites)
        ▼                                             │  /            website + filters
[ DB: proxies (public read), candidates, meta ]       │  /api/v1/*    JSON/TXT API (cached)
        │ snapshot (~300 KB gzip) written on publish  │  /judge       header-echo endpoint
        ▼                                             │  /sources     attribution + health
[ Storage: pool.json.gz + stats.json ] ──────────────┤ (in-memory cache, TTL 10 min)
                                                      └─────────────
```

**Why this shape (free-tier math):**
- API and website read the **Storage snapshot**, never the DB hot path → DB reads ≈ 0, Storage fetches ~4 300/mo gzipped (~200 MB incl. gzip) ≪ 500 K reads / 5 GB.
- DB **writes only on state transitions** (alive↔dead, first-seen, geo filled) + staggered `lastChecked` persistence (each row at most 1×/day) → projected ≈ 150–200 K writes/mo for a 2 k live pool; a per-run **write-budget guard** aborts low-priority writes when the daily budget is at risk.
- Worker = 1 of the 2 allowed Functions; Site is unlimited and hosts judge + API + docs.

## Sources (v1 registry, all URLs verified live 2026-12-08)

Includes every SOCKS5 source from the user's existing checker (`../proxy/sources.py`) plus those found in research:

| id | origin | SOCKS5 URL (exact) | format | license |
|---|---|---|---|---|
| proxifly | Proxifly/free-proxy-list | `raw.githubusercontent.com/Proxifly/free-proxy-list/main/proxies/protocols/socks5/data.txt` (6 109) | `socks5://ip:port` + JSON metadata | GPL-3.0 (attribution) |
| hookzof | hookzof/socks5_list | `.../hookzof/socks5_list/master/proxy.txt` (6 109) | `ip:port` | none |
| thespeedx | TheSpeedX/PROXY-List | `.../TheSpeedX/PROXY-List/master/socks5.txt` (1 720) | `ip:port` | unverified |
| monosans | monosans/proxy-list | `.../monosans/proxy-list/main/proxies/socks5.txt` + `proxies.json` (exit IP, ASN, geo, rtt) | `ip:port` | MIT |
| databay | databay-labs/free-proxy-list | `cdn.jsdelivr.net/gh/databay-labs/free-proxy-list/socks5.txt` (719) | `ip:port` | unverified |
| proxyfree | proxy-free/free-proxy-list | `.../proxy-free/free-proxy-list/main/socks5.txt` (551) | `ip:port` | unverified |
| iplocate | iplocate/free-proxy-list | `.../iplocate/free-proxy-list/main/protocols/socks5.txt` (406) | `ip:port` | unverified |
| vpslab | VPSLabCloud/VPSLab-Free-Proxy-List | `.../VPSLabCloud/VPSLab-Free-Proxy-List/main/socks5_all.txt` (270, `#` comment headers) | `ip:port` | unverified |
| proxyscrape | ProxyScrape/free-proxy-list mirror | `cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/protocols/socks5/data.txt` (271) + full JSON metadata | `socks5://ip:port` | MIT |
| geonode | proxylist.geonode.com API | `?protocols=socks5` JSON (anonymity, uptime %, ASN, latency) | JSON | free API, no key |
| openproxyhub | openproxyhub/proxy-exports | `.../openproxyhub/proxy-exports/main/socks5.txt` (empty at research time) | `ip:port` | unverified |

(Roosterkid, hideip, mmpx12, vakhov also publish SOCKS5 files; kept as **reserve** entries, disabled by default to protect the write budget — enable via registry flag.)

Registry-driven: each source = `{ id, urls, parser, credit, license, enabled }`; health (last fetch status/age, entries) tracked in `meta`; a source that 404s or returns empty repeatedly is auto-disabled and flagged on `/sources`. Parsers are format-tolerant: regex `ip:port` extraction with octet/port-range validation (as in the user's `sources.py`), skipping `#` comments, accepting optional `socks5://` prefix and `:Country` suffix. Optional `seed` phase ingests an `ip:port` list (e.g. the user's local `input/socks5.txt`) into `candidates` — one-off, via execution body.

## Data model (TablesDB, database `proxydb`)

**`candidates`** — every unique SOCKS5-candidate seen (private)
`$id = "{ip}:{port}"` · ip (varchar 45, indexed) · port (int) · firstSeen (datetime) · lastSeen (datetime) · consecutiveFails (int) · status (`new`|`testing`|`dead`|`quarantine`)

**`proxies`** — currently-alive pool (public read via `Role.any()`)
`$id = "{ip}:{port}"` · ip · port · latencyMs (int) · exitIp · country (varchar 2, indexed) · city · asn · isp · anonymity (`elite`|`anonymous`|`transparent`|`unknown`, indexed) · uptimePct (int 0–100) · checks {total, success} (ints) · ssl (bool: TLS via CONNECT ok) · googlePassed (bool) · lastChecked (datetime) · firstSeen · sources (varchar array)

**`meta`** — run journal + counters: lastRun per phase, write budget usage, source health, public stats doc.

Row size ≪ 64 KB; `$id` collision across sources is the dedupe mechanism.

## Validation pipeline

Per candidate, a **single dial economy** (SOCKS5 only):

1. **Alive + latency + exit-IP + geo in one request:** SOCKS5 CONNECT → `http://ip-api.com/json/?fields=status,country,countryCode,city,isp,org,as,query` (plain HTTP; 45 rpm applies to the *proxy's* exit IP, not ours). Timeout: connect 5 s, total 10 s. Fail ⇒ mark fail (`consecutiveFails++`; ≥3 ⇒ `dead`; purge after 7 d absent).
2. **TLS capability (for live proxies, cheap add):** CONNECT via the same SOCKS5 to `https://www.cloudflare.com/cdn-cgi/trace` → sets `ssl`.
3. **Anonymity (newly-live or stale only):** GET our Site `/judge` over plain HTTP through the proxy; grade ProxyBroker-style — our egress IP in `X-Forwarded-For`/`Client-IP` ⇒ `transparent`; `Via`/`Forwarded`/`Proxy-Connection` present ⇒ `anonymous`; clean ⇒ `elite`. Fallbacks if judge unreachable: public judges (azenv.net), else source-claimed anonymity (Geonode/proxifly ship it), else `unknown`.
4. **Scoring (adopted from the user's checker.py):** `score = uptime × 1000 / (avgLatency + 100)`; `uptimePct` = success/total over rolling last 20 checks; pool cap 5 000 sorted by score desc.

Concurrency 250 (configurable), global run budget 12 min (hard cap 15); crawl ~8–15 k unique candidates ⇒ full pool re-checked roughly every 1–2 runs.

**Client stack (worker):** `socks-proxy-agent` + `undici`/native `http` with `agent`; no axios; `p-limit`-style pool hand-rolled (zero-dep preference). Node 22.

## API v1 (keyless; the contract)

Base: `https://<site-domain>/api/v1` · JSON camelCase · errors always `{ "error": { "code": "VALIDATION_ERROR" | "RATE_LIMITED" | "NOT_FOUND" | "SERVER_ERROR", "message": string } }` with matching HTTP status.

- `GET /api/v1/proxies` — query: `protocol` (fixed `socks5`, reserved), `country` (ISO-2, repeatable), `anonymity`, `minUptime` (0–100), `maxLatency` (ms), `format` (`json` default | `txt` | `csv`), `limit` (1–100, default 50), `cursor` (opaque). Sorting fixed: `uptime desc, latency asc` (v1). Response:
  `{ data: Proxy[], pagination: { total, nextCursor } , meta: { lastUpdatedAt, cached: true } }`
  `txt` → `ip:port\n` (no headers, `Content-Type: text/plain`); `csv` → header row + columns.
- `GET /api/v1/stats` → `{ totals: { live, countries, sources }, byAnonymity: {...}, byCountry: top-20, lastUpdatedAt, checksLast24h }`
- `GET /api/v1/sources` → registry with health (name, url, credit, license, lastFetchAt, lastStatus, proxiesContributed)
- `GET /api/v1/proxies/{id}` (id = `ip:port`) → single proxy or 404.

**Rate limit (soft):** per-IP token bucket in the SSR instance, 30 req/min burst 60; `429` + `Retry-After`; responses carry `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` so the edge absorbs most repeats. Documented as best-effort on the free plan.

**Website pages:** `/` (live table: filter country/anonymity/uptime/latency, client-side over the API, copy & download buttons), `/docs` (API reference + curl examples), `/sources` (attribution table), `/judge` (JSON header echo, also used by workers).

## Tech stack

| Piece | Choice |
|---|---|
| Worker | TypeScript, Node 22 Appwrite Function, `node-appwrite`, `socks-proxy-agent`, `socks` |
| Site | Astro + `@astrojs/node` (SSR), TypeScript, no CSS framework (hand-rolled, dark UI) |
| DB/Storage | TablesDB (`upsertRows` batching) + 1 Storage bucket `snapshots` |
| Tests | Vitest (parsers against committed fixtures; checker classifier with mocked sockets; API contract tests) |
| Tooling | `appwrite CLI` for deploy; `.env.example` for project/function/site vars |

## Commands

```
npm install            # in functions/worker and site
npm run dev            # site dev server (mocked pool snapshot)
npm test               # vitest, both packages
npm run build          # site production build
appwrite push functions / appwrite push sites   # deploy (documented in DEPLOY.md)
```

## Project structure

```
proxy_checker/
├── RESEARCH.md · SPEC.md · DEPLOY.md · .env.example
├── functions/worker/
│   ├── src/main.ts          # phase router (collect|validate|publish)
│   ├── src/sources.ts       # registry + parsers (one per source shape)
│   ├── src/checker.ts       # socks5 dial, ip-api, judge, classifier
│   ├── src/pool.ts          # concurrency pool
│   ├── src/db.ts            # changed-only upserts + write budget guard
│   └── test/                # fixtures + vitest
├── site/
│   ├── src/lib/pool.ts      # snapshot loader (Storage, gzip, 10-min cache)
│   ├── src/lib/ratelimit.ts
│   ├── src/pages/index.astro · docs.astro · sources.astro
│   ├── src/pages/api/v1/{proxies,stats,sources}.ts
│   ├── src/pages/judge.ts
│   └── test/                # API contract tests
└── shared/types.ts          # Proxy, Stats, Source types (imported by both)
```

## Code style (example of expected shape)

```ts
// parsers return normalized candidates; untrusted input never touches DB directly
export function parseMonosansTxt(body: string): Candidate[] {
  return body.split('\n').flatMap((line) => {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})\s*$/.exec(line.trim());
    return m ? [{ ip: m[1], port: Number(m[2]), sources: ['monosans'] }] : [];
  });
}
```

- Strict TS (`strict: true`), no `any`; named exports; small pure functions; every external fetch has `AbortSignal.timeout`; no secrets in logs (proxy IPs fine — they're public data).

## Testing strategy

- **Unit (vitest):** every parser vs committed fixture files (real snapshots from today's sources); classifier (alive/dead/anonymity grading) vs mocked judge responses; write-budget guard; rate-limiter buckets.
- **Contract:** API endpoints vs a frozen snapshot fixture — asserts response shapes, filters, cursor behavior, TXT/CSV formats (these tests are the API contract).
- **Manual smoke (documented in DEPLOY.md):** one live `validate` run against ~200 candidates; spot-check 20 API-listed proxies with `curl --socks5` expect ≥17 alive.

## Boundaries

- **Always:** treat every source/ response as untrusted; validate + dedupe before DB; timeouts on all I/O; attribute sources with license; keep worker idempotent (any run may be killed at 900 s).
- **Ask first:** adding non-GitHub sources or HTML scraping; changing the `/api/v1` contract; enabling `googlePassed` checks; changing cadence/write strategy.
- **Never:** commit API keys; support authenticated proxies; dial private/reserved IP ranges from parsed input (SSRF guard); fetch more than the write budget allows.

## Success criteria (testable)

1. One full worker cycle ≤ 15 min; collects ≥ 8 000 unique SOCKS5 candidates from the 11 sources.
2. `/api/v1/proxies` returns only proxies checked within the last 2 h; spot-check alive-rate ≥ 85 %.
3. Projected monthly writes ≤ 250 K (guard logs per-run projection; stays green over a 3-day soak).
4. All contract tests pass; docs page examples match responses byte-for-byte on shape.
5. Site + API + judge respond from a fresh cold start < 3 s.

## Open items (non-blocking, resolved at build time)

1. Cloud Free cron: try `*/10 * * * *`; if console rejects, fall back to hourly (worker is cadence-agnostic; budget guard adapts).
2. `/judge` over plain HTTP behind Appwrite's HTTPS redirect — verified at build; fallback judges already specified.
3. Cloud region — default Frankfurt; note in DEPLOY.md that region affects nothing critical here.
4. Service name/domain for the Site (placeholder: `sockspo.de`-style name decided by you later; all config externalized).
