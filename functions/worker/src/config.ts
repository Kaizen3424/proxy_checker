/** Environment-driven configuration. All knobs have safe defaults (see .env.example). */

export interface Config {
  endpoint: string;
  projectId: string;
  apiKey: string;
  databaseId: string;
  tableCandidates: string;
  tableProxies: string;
  tableMeta: string;
  bucketId: string;
  poolFileId: string;
  indexFileId: string;

  concurrency: number;
  connectTimeoutMs: number;
  totalTimeoutMs: number;
  /** Milliseconds one execution may spend before wrapping up (Cloud max 900 s). */
  runBudgetMs: number;
  writeCapPerDay: number;
  newSliceCap: number;
  rotationCap: number;
  retryCap: number;
  poolCap: number;
  maxLatencyMs: number;
  minUptimePct: number;
  judgeUrls: string[];
  ipApiUrl: string;
  userAgent: string;
}

function num(env: NodeJS.ProcessEnv, key: string, dflt: number): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return dflt;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

function str(env: NodeJS.ProcessEnv, key: string, dflt: string): string {
  const v = env[key];
  return v === undefined || v === '' ? dflt : v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const endpoint = str(env, 'APPWRITE_ENDPOINT', 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '');
  const projectId = str(env, 'APPWRITE_PROJECT_ID', '');
  // Appwrite injects APPWRITE_FUNCTION_API_KEY automatically when the function
  // is created with scopes, so on Cloud no manual key management is needed.
  const apiKey = str(env, 'APPWRITE_API_KEY', '') || str(env, 'APPWRITE_FUNCTION_API_KEY', '');
  if (!projectId || !apiKey) {
    throw new Error('APPWRITE_PROJECT_ID and APPWRITE_API_KEY (or APPWRITE_FUNCTION_API_KEY) must be set');
  }
  return {
    endpoint,
    projectId,
    apiKey,
    databaseId: str(env, 'APPWRITE_DATABASE_ID', 'proxydb'),
    tableCandidates: str(env, 'APPWRITE_TABLE_CANDIDATES', 'candidates'),
    tableProxies: str(env, 'APPWRITE_TABLE_PROXIES', 'proxies'),
    tableMeta: str(env, 'APPWRITE_TABLE_META', 'meta'),
    bucketId: str(env, 'APPWRITE_BUCKET_ID', 'snapshots'),
    poolFileId: str(env, 'APPWRITE_POOL_FILE_ID', 'pool.json.gz'),
    indexFileId: str(env, 'APPWRITE_INDEX_FILE_ID', 'index.json.gz'),

    concurrency: num(env, 'WORKER_CONCURRENCY', 250),
    connectTimeoutMs: num(env, 'WORKER_CONNECT_TIMEOUT_MS', 5000),
    totalTimeoutMs: num(env, 'WORKER_TOTAL_TIMEOUT_MS', 10000),
    runBudgetMs: num(env, 'WORKER_RUN_BUDGET_MS', 780_000),
    writeCapPerDay: num(env, 'WORKER_WRITE_CAP_PER_DAY', 7500),
    newSliceCap: num(env, 'WORKER_NEW_SLICE_CAP', 2000),
    rotationCap: num(env, 'WORKER_ROTATION_CAP', 3000),
    retryCap: num(env, 'WORKER_RETRY_CAP', 300),
    poolCap: num(env, 'WORKER_POOL_CAP', 5000),
    maxLatencyMs: num(env, 'WORKER_MAX_LATENCY_MS', 1500),
    minUptimePct: num(env, 'WORKER_MIN_UPTIME_PCT', 80),
    judgeUrls: str(env, 'WORKER_JUDGE_URLS', 'http://azenv.net/')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    ipApiUrl:
      'http://ip-api.com/json/?fields=status,country,countryCode,city,isp,as,query',
    userAgent: 'proxy-checker-worker/0.1 (public service; contact via repo)',
  };
}

/** Appwrite row id for an ip:port pair (colon is not allowed in $id). */
export function proxyId(ip: string, port: number | string): string {
  return `${ip}_${port}`;
}
