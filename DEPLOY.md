# Deploying the proxy checker to Appwrite Cloud (Free)

> **As actually deployed (Dec 2026), project `6b18499700235bcc51f0` (sgp).**
> Free-plan realities that differ from the generic steps below:
>
> - **Cron expressions are not allowed** on Free (`billing_feature_unsupported`) —
>   the worker uses **interval 60 min** instead (Functions → worker → Schedule).
> - **Allowed specs** are `s-0.5vcpu-512mb` (runtime) and `s-2vcpu-2gb` (build) —
>   set for both the function and the site; `appwrite.json` matches.
> - Deployment goes through the **GitHub App connection** (repo `Kaizen3424/proxy_checker`,
>   function root `functions/worker`, site root `site`): every push to `main`
>   redeploys both. No CLI `appwrite push` needed.
> - `APPWRITE_FUNCTION_API_KEY` is **not** auto-injected on this runtime — the
>   worker uses an explicit `APPWRITE_API_KEY` variable (Databases + Storage
>   read/write scopes) instead. The site needs none (it reads Storage snapshots
>   via its own scopes).
> - TablesDB columns build **asynchronously** (~20–30 s each) and `POST /columns/*`
>   answers **202 processing**, not 201 — `/setup` already waits for
>   `available` (up to 10 min/table) and is idempotent, so just re-run it if a
>   run is interrupted.
> - `/setup` must be executed **asynchronously** (`xasync: true`); synchronous
>   executions are hard-capped at 30 s.
> - **Scopes are `tables.*`/`columns.*`/`rows.*`** (TablesDB) — older
>   `attributes.*` names don't exist in the TablesDB API.

The stack is two deployables inside one Appwrite project:

| Deployable | What it is | Free-plan usage |
|---|---|---|
| `functions/worker` | Appwrite Function (Node 22), cron-triggered, does collect → validate → publish | 1 of 2 allowed functions |
| `site` | Appwrite Site (Astro SSR): website, `/api/v1/*`, `/judge` | 1 of unlimited sites |

Total cost: **$0**. Quota math and trade-offs are in `SPEC.md` and `RESEARCH.md`.

---

## 1. Prerequisites

- Node ≥ 22 and the Appwrite CLI: `npm install -g appwrite`
- An Appwrite account → create an **organization** and a **project** (pick the region
  closest to you; it barely matters for this workload).
- Note the **project ID** (console URL) and your **region endpoint**, e.g. `https://fra.cloud.appwrite.io/v1`.

## 2. Create an API key

Console → project → **Overview → Integrations → API Keys → Create**. Scopes needed:

- `tables.*` (or at minimum: `tables.read`, `tables.write`, `attributes.*`, `indexes.*`)
- `buckets.read`, `buckets.write`, `files.read`, `files.write`
- `functions.write` (only if you deploy via CLI with this key; CLI can also use your console session)

Copy the secret — it is shown once. Put it in `site/.env` and `functions/worker/.env`
(see `.env.example` for the full variable list).

## 3. Bootstrap the schema

Deploy the function first (step 4), then execute the `setup` phase once — it
idempotently creates the database `proxydb`, the tables `candidates` / `proxies`
/ `meta` (with all columns), the public-read permission on `proxies`, and the
`snapshots` bucket:

```bash
appwrite push functions          # once the appwrite.json below is configured
appwrite functions createExecution --functionId worker --path /setup --async false
```

Alternatively, run the function with path `/setup` from the console
(Functions → worker → Execute, set path `/setup`, sync).

## 4. Deploy the worker function

`appwrite.json` (repo root) is preconfigured:

- function `worker`: runtime `node-22`, entry `src/main.ts`, path `functions/worker`,
  schedule `*/10 * * * *`, timeout `900`.

```bash
appwrite push functions
```

Then in the console (Functions → worker → Settings):

- **Env vars**: add everything from `.env.example` (APPWRITE_ENDPOINT / PROJECT_ID /
  API_KEY / database+table+bucket ids / WORKER_* knobs). APPWRITE_API_KEY is
  auto-injected at runtime, but setting an explicit key is also fine.
- **Schedule**: try `*/10 * * * *`. If the console rejects cron expressions that
  frequent on Free, use `0 * * * *` (hourly) — the worker is cadence-agnostic; at
  hourly cadence the whole live pool is checked every run.
- **Timeout**: `900` if the plan allows; otherwise the largest value shown.
  `WORKER_RUN_BUDGET_MS` (default 780 000) must be **below** the function timeout.

> First run writes a lot (inserting every discovered candidate). If the write
> budget truncates it, just let the next runs continue — uninserted candidates
> stay `pending` in the index and are retried. Or temporarily raise
> `WORKER_WRITE_CAP_PER_DAY`.

**Smoke test:** execute with path `/` (sync). Expect a JSON summary with
`collect`, `validate`, `publish` sections and `budgetUsed`. After the first full
run, `GET <site>/api/v1/stats` should show `live > 0`.

## 5. Deploy the site

```bash
cd site
npm install
npm run build        # verifies locally first
cd ..
appwrite push sites  # framework: astro, adapter: ssr (preconfigured in appwrite.json)
```

In the console (Sites → site → Settings):

- **Env vars**: `SITE_APPWRITE_ENDPOINT`, `SITE_APPWRITE_PROJECT_ID`,
  `SITE_APPWRITE_API_KEY`, `SITE_APPWRITE_BUCKET_ID=snapshots`,
  `SITE_APPWRITE_POOL_FILE_ID=pool.json.gz`.
- Optional: connect a custom domain (Domains tab).

**Verify:**

```bash
curl -s "https://<site-domain>/api/v1/stats" | head -c 400
curl -s "https://<site-domain>/api/v1/proxies?limit=3" | head -c 600
curl -s  "https://<site-domain>/judge"          # header echo (used by the checker)
```

`NOT_READY` (503) simply means the worker hasn't published its first snapshot yet.

## 6. Free-plan verification checklist

After ~24 h, check the console **Usage** tab against the budgets in SPEC.md:

| Metric | Free quota | Expected |
|---|---|---|
| DB writes | 250 K / mo | ≤ ~200 K (budget guard caps at `WORKER_WRITE_CAP_PER_DAY` × 30) |
| DB reads | 500 K / mo | near zero (site reads the Storage snapshot) |
| Executions | 750 K / mo | ~4 500 (10-min schedule) or 720 (hourly) |
| Storage | 2 GB | < 50 MB (trim old deployments: Settings → Deployments retention) |
| Bandwidth | 5 GB / mo | depends on API traffic; edge caching absorbs most |

If writes or bandwidth are the binding constraint: keep the schedule hourly,
lower `WORKER_POOL_CAP`, or move to a self-hosted Appwrite (Docker) on a small
VPS — the code is unchanged (see SPEC.md §7).

## 7. Operations

- **Logs**: Functions → worker → Executions → any run (`[collect]`, `[validate]`,
  `[publish]`, `[budget]` lines tell the story).
- **Manual full cycle**: execute path `/` (async).
- **Single phases**: path `/collect`, `/validate`, `/publish` (useful after config changes).
- **Seed your own list**: execute path `/seed` (POST body) with
  `{"list": "1.2.3.4:1080\n5.6.7.8:5678"}` — e.g. your `../proxy/input/socks5.txt`.
- **Enable reserve sources**: edit `SOURCES` in `functions/worker/src/sources.ts`
  (flip `enabled: true`) and redeploy; health shows on `/sources`.
- **Judge**: the worker uses `WORKER_JUDGE_URLS` (default `http://azenv.net/`).
  Once your site domain is live, add `http://<site-domain>/judge` as the first
  entry for the best grading (JSON format supported natively).
- **Rate limiting** on the API is per-SSR-instance and best-effort — documented on
  the site. Do not rely on it as a security boundary.

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `setup` fails 401 | API key missing scopes (`tables.*`, `buckets.*`, `files.*`) |
| `validate` checked=0 | no candidates yet — check `collect` in the same run (`/`) |
| `publish` published=0 | all candidates failing — test one manually with `curl --socks5 ip:port http://ip-api.com/json` |
| API always 503 | worker never published — check function logs, confirm `APPWRITE_BUCKET_ID` matches |
| Snapshot stale | worker lock held by a crashed run — it self-expires after 12 min; or execute `/publish` |
| Writes hit the cap every day | lower cadence to hourly, or reduce `WORKER_NEW_SLICE_CAP` |
