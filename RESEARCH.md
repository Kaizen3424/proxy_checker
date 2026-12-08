# Research: Free Proxy Checker Service on Appwrite

Date of research: **2026-12-08**. All repo activity / API responses below were verified live on this date.

## 1. Objective (draft)

A free service that aggregates public proxy lists from GitHub repos (and free proxy APIs), **validates** which ones actually work, and exposes the working set via a **website** and a **public API**. Hosting target under evaluation: **Appwrite** (Cloud free tier and/or self-hosted).

## 2. Source inventory (verified 2026-12-08)

### GitHub repos — active and recommended

| Repo | Stars | Last push | Cadence | Protocols | Format verified | License |
|---|---|---|---|---|---|---|
| proxifly/free-proxy-list | 7,184 | today | 5 min | HTTP, SOCKS4, SOCKS5 | `proxies/all/data.txt` = `protocol://ip:port` (11,808 lines); `data.json` with country + anonymity + protocol per entry | GPL-3.0 |
| monosans/proxy-list | 1,602 | today | hourly re-check | HTTP, SOCKS4, SOCKS5 | `proxies/{http,socks4,socks5}.txt` = `ip:port` sorted fastest-first (~600 live); `proxies.json` includes response time, exit IP, ASN, geolocation | MIT |
| hookzof/socks5_list | 1,081 | today | ~hourly | SOCKS5 (+Telegram proxies) | `proxy.txt` = `ip:port` (6,109 lines) | none |
| roosterkid/openproxylist | 965 | today | hourly | HTTPS, SOCKS4, SOCKS5, V2Ray | `HTTPS_RAW.txt` etc. = `ip:port` | none |
| zloi-user/hideip.me | 517 | today | 10 min | HTTP, HTTPS, SOCKS4, SOCKS5 | `http.txt` = `ip:port:Country` | none |
| mmpx12/proxy-list | 439 | today | hourly | HTTP, SOCKS4, SOCKS5 (+VPN/Tor exits) | `http.txt` = `ip:port` (530 lines) | none |
| vakhov/fresh-proxy-list | 389 | today | ~daily | HTTP, HTTPS, SOCKS4, SOCKS5 | pre-verified "fresh" lists, `ip:port` (528 lines) | MIT |
| sunny9577/proxy-scraper | 600 | today | every 3 h | HTTP, SOCKS4, SOCKS5 | generated lists | custom |
| ProxyScrape/free-proxy-list | new official mirror | active | 5 min (API: 1 min) | HTTP, HTTPS, SOCKS4, SOCKS5 | TXT/JSON/CSV shards per protocol × country (~200 shards) over jsDelivr CDN; per-proxy metadata: protocol, ip, port, country, city, **anonymity, ssl, uptime %, ASN, ISP, latency_ms, last_checked** | MIT |
| officialputuid/KangProxy | 16 | 2026-12-06 | regular | mixed | txt | none |

### Free APIs (no key, verified live)

| Source | Notes |
|---|---|
| Geonode `proxylist.geonode.com/api/proxy-list` | Richest free metadata: `anonymityLevel` (elite/anonymous/transparent), `upTime` %, `latency`, `speed`, `google` flag, `asn`, `isp`, `org`, `protocols[]`, `lastChecked`. Paginated JSON. |
| ProxyScrape `api.proxyscrape.com/v4/free-proxy-list/get` | JSON/CSV/TXT, updated every minute (params need verification at build time; the GitHub mirror is the reliable fallback). |

### Excluded

| Source | Reason |
|---|---|
| ~~TheSpeedX/PROXY-Lists~~ | **Correction:** the repo is alive as **TheSpeedX/PROXY-List** (singular) — `master/socks5.txt` verified live (1 720 lines, 2026-12-08). The 404 was a wrong repo name (plural). |
| jetkai/proxy-list | Stale since 2023. |
| ShiftyTR/Proxy-List | Stale since 2023. |
| clarketm/proxy-list | Stale since 2026-03 (kept as optional backup). |
| victorgeel/proxy-list-update | Active (30-min, geo info, built on monosans checker) but raw file path unverified (404 on `master/http.txt`) — verify branch/layout at build. |

### From the user's existing checker (`../proxy/sources.py`) — verified live 2026-12-08

| Source | SOCKS5 file | Lines verified |
|---|---|---|
| TheSpeedX/PROXY-List | `master/socks5.txt` | 1 720 |
| iplocate/free-proxy-list | `main/protocols/socks5.txt` | 406 (30-min revalidation per third-party review; 11.7 % live-rate measured by webscraping.ai) |
| databay-labs/free-proxy-list | jsDelivr `socks5.txt` | 719 |
| proxy-free/free-proxy-list | `main/socks5.txt` | 551 |
| VPSLabCloud/VPSLab-Free-Proxy-List | `main/socks5_all.txt` | 270 (has `#` comment headers) |
| openproxyhub/proxy-exports | `main/socks5.txt` | 0 (empty at check time) |

Also pinned exact per-protocol paths for Proxifly (`proxies/protocols/socks5/data.txt`, 6 109 lines) and the ProxyScrape jsDelivr shard (271 lines). User's checker params worth mirroring: 3 validation rounds, uptime ≥ 0.8, max latency 1 500 ms, score = `uptime × 1000/(avgLatency+100)`.

### Expected yield

Independent measurements (webscraping.ai, 2026) put the live rate of "fresh" free lists at **~5–12%** (ProxyScrape v4: 5.8%; iplocate: 11.7%). With ~15–30k unique candidates per crawl we should expect a published pool of roughly **1,500–4,000 working proxies**. Design target: 5k live, 30k candidate pool.

## 3. Appwrite facts (verified via official docs, 2026-12-08)

### Functions
- System-wide max execution time: **900 s** (scheduled executions get the full timeout).
- **Synchronous** HTTP executions (for request/response APIs) are capped: **30 s** via create-execution endpoint, **60 s** via custom domain → *don't* build the API on Functions; build it on Sites.
- Free-plan **interval** schedules start at **60 minutes**; official docs state cron *expressions* can still run every minute on Free ("Both run as often as every minute, except intervals on the Appwrite Cloud Free and Education plans, which start at 60 minutes"), though the pricing page table says schedules ≥ 60 min on Free. → Verify in console at setup; design the worker to be idempotent at any cadence (10 min … 60 min).
- Cron runs on Free may start up to 5 minutes late.
- Node 22 runtime available.

### Sites (free plan: unlimited)
- SSR supported: Astro (`@astrojs/node`), Next.js, SvelteKit, Nuxt, Remix, TanStack Start, Angular. Static also fine.
- Request timeout **30 s** on Cloud. Runtime spec `s-1vcpu-512mb` is the small tier. Custom domains supported.
- Perfect host for: website + REST API endpoints (reading cached data) + the **proxy judge** endpoint.

### TablesDB
- Bulk ops exist: `createRows`, `upsertRows` (multiple rows per call). Row size limit 64 KB. List queries: max `limit(100)` per page, cursor pagination (`cursorAfter`).
- Public read via `Permission.read(Role.any())` on table → consumers can also query Appwrite's REST API directly with just the project ID.

### Cloud Free plan quotas (pricing page + trackers, Nov 2026 — re-verify in console)
| Quota | Free |
|---|---|
| Function executions | 750 K / mo |
| DB reads | 500 K / mo |
| DB writes | **250 K / mo** |
| Storage | 2 GB |
| API bandwidth | **5 GB / mo** |
| Functions per project | **2** |
| Databases / buckets | 1 / 1 |
| Sites | unlimited |
| Members | 1 |

**Budget math (the decisive constraint):** 250 K writes/mo ≈ 8.3 K/day. Re-checking a 4 K live pool twice a day ≈ 240 K writes — feasible only with "skip write if nothing changed" batching. Full-pool hourly doc updates (14 M writes/mo) are impossible on Free → the free-tier design must (a) update only changed rows, (b) keep the live pool curated (top-N by score), or (c) hold the hot pool in Storage/JSON and keep DB small. On **self-hosted Appwrite** none of these quotas exist.

## 4. Validation design

- **Normalization:** every source parsed to `{ip, port, claimedProtocols[]}`; strict IPv4 validation; dedupe key `ip:port` across sources (merge `sources[]`).
- **Checks per proxy:**
  1. **HTTP check** — GET `http://<judge>/` through the proxy (plain HTTP): measures latency, captures judge-visible headers, judge sees the proxy's **exit IP** as the connecting peer.
  2. **HTTPS check** — CONNECT tunnel to the judge over TLS → sets `ssl: true`. (Headers inside the tunnel are encrypted, so anonymity is graded from the HTTP check only.)
  3. **SOCKS** — try SOCKS5 handshake first (`socks-proxy-agent` / raw `socks` lib), fall back to SOCKS4; classify which worked.
  4. Optional: `google: passed` flag via `https://www.google.com/generate_204` through the proxy.
- **Judge endpoint:** our own Sites SSR route `/judge` returning JSON of received headers + peer IP. Anonymity graded ProxyBroker-style:
  - our egress IP appears in `X-Forwarded-For` / `Client-IP` → **transparent**;
  - `Via` / `Forwarded` / `Proxy-Connection` / `X-Real-IP` added → **anonymous**;
  - nothing added → **elite**.
  Public judges (e.g. azenv.net) as fallback. Context: audits show ~42% of free proxies are transparent, ~24% anonymous.
- **Geo/ASN enrichment:** inherit from sources (Geonode, ProxyScrape, monosans, proxifly all ship it); fill gaps with `ip-api.com/batch` — POST, up to **100 IPs per request, 15 req/min**, free for non-commercial use, rate-limited per *our* egress IP (check `X-Rl`/`X-Ttl` headers). Cache per exit IP.
- **Concurrency:** async pool of 200–300 sockets; connect timeout 5 s, total 10 s; retries skipped (dead is dead). A 900 s execution at 250 concurrency / 10 s timeout ≈ **up to ~20 K checks per run**.
- **Lifecycle:** `candidate → live → stale (misses N checks) → quarantined → purged`. Rolling uptime % over last N checks. Published pool capped (e.g. top 5 k per protocol by uptime/latency).
- **Safety:** SSRF guard (reject private/reserved ranges from parsed sources), global timeouts on every fetch, source responses treated as untrusted input.
- **Attribution & legality:** all sources are public repos/APIs published for redistribution; keep a `/sources` page crediting each repo + license (GPL-3.0 proxifly data is a *data* attribution obligation, fine to credit). ip-api free tier requires non-commercial use — consistent with a free service.

## 5. Proposed architecture (Appwrite Cloud, $0 start)

```
┌ cron (every 10–60 min, idempotent) ─┐
│ Function "worker" (1 of 2 slots)    │
│  collect → validate → publish       │  (phases by req.path; 900 s budget)
└──────┬──────────────────────────────┘
       │ upsert rows (changed-only)          ┌ Sites (unlimited, Astro SSR)
       ▼                                     │  /            → website (filters, docs)
[ TablesDB ]  proxies (public read)          │  /api/v1/*    → JSON API (cached 60 s)
              meta (stats, rate-limit)       │  /judge       → header echo for anonymity
       ▲                                     │  /download/*  → TXT/CSV (Cache-Control)
       │ read + in-memory cache (60–120 s)   └──────────────
       └──────────────────────────────────────┘
[ Storage ]  pre-rendered http.txt / socks5.txt / all.json … (optional bulk path)
```

- **API v1 (draft contract):**
  - `GET /api/v1/proxies?protocol=http&country=US&anonymity=elite&minUptime=50&maxLatency=500&format=json|txt|csv&limit=100&cursor=…` → `{ data: [...], pagination: { nextCursor, total } }`
  - `GET /api/v1/stats` → counts by protocol / country / anonymity, `lastUpdatedAt`
  - `GET /api/v1/sources` → source registry + health
  - Consistent errors: `{ "error": { "code", "message" } }`; camelCase; cursor pagination.
- **Rate limiting:** soft IP-based limit in Sites middleware (in-memory + meta-table counters). Keyless by default; Appwrite API keys only if we later gate bulk.

## 6. Risks / open items

1. Free-plan cron granularity: docs vs pricing page conflict → verify in console; worker must be cadence-agnostic.
2. 5 GB bandwidth: mitigate with edge caching (`Cache-Control: s-maxage`), compact payloads, pre-rendered downloads.
3. 250 K writes/mo: changed-only writes + curated live pool; if too tight → self-host.
4. Sources disappear (TheSpeedX!) → registry-driven sources with health tracking and graceful removal.
5. Judge reachability from Appwrite's egress (some proxies can't reach our domain over HTTP) → fallback judges.
6. Appwrite Cloud region choice affects latency to checked targets (checker performance varies by region).

## 7. Self-hosted alternative

Same codebase, Docker Compose Appwrite on a ~$5/mo VPS: no execution/write/bandwidth quotas, 10-min full-pool cycles, no function-count limit. Recommended as the scale path if Free-tier quotas bite.
