/** Site runtime configuration (Appwrite Storage snapshot access). */

export interface SiteEnv {
  endpoint: string;
  projectId: string;
  apiKey: string;
  bucketId: string;
  poolFileId: string;
  cacheTtlMs: number;
}

function pick(keys: string[], dflt: string): string {
  for (const k of keys) {
    const v = process.env[k];
    if (v !== undefined && v !== '') return v;
  }
  return dflt;
}

function num(keys: string[], dflt: number): number {
  const raw = pick(keys, '');
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) && n > 0 ? n : dflt;
}

export function siteEnv(): SiteEnv {
  return {
    // On Appwrite Sites, APPWRITE_SITE_API_ENDPOINT / APPWRITE_SITE_PROJECT_ID
    // are injected automatically at run time; APPWRITE_ENDPOINT/PROJECT_ID cover
    // self-hosted or function-embedded deployments.
    endpoint: pick(['SITE_APPWRITE_ENDPOINT', 'APPWRITE_SITE_API_ENDPOINT', 'APPWRITE_ENDPOINT'], 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, ''),
    projectId: pick(['SITE_APPWRITE_PROJECT_ID', 'APPWRITE_SITE_PROJECT_ID', 'APPWRITE_PROJECT_ID'], ''),
    apiKey: pick(['SITE_APPWRITE_API_KEY', 'APPWRITE_API_KEY'], ''),
    bucketId: pick(['SITE_APPWRITE_BUCKET_ID', 'APPWRITE_SITE_BUCKET_ID'], 'snapshots'),
    poolFileId: pick(['SITE_APPWRITE_POOL_FILE_ID', 'APPWRITE_SITE_POOL_FILE_ID'], 'pool.json.gz'),
    cacheTtlMs: num(['SITE_POOL_CACHE_TTL_MS'], 600_000),
  };
}

/** Thrown when the worker has not published a snapshot yet. */
export class NoSnapshotError extends Error {
  constructor() {
    super('no snapshot published yet');
    this.name = 'NoSnapshotError';
  }
}
