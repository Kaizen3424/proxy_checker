/**
 * Appwrite access layer: TablesDB CRUD via the SDK, schema bootstrap via REST
 * (idempotent), and Storage snapshot upload/download.
 */

import { Client, Storage, TablesDB, Query } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import type { Config } from './config.ts';
import { gzipSync, gunzipSync } from 'node:zlib';

type Row = Record<string, unknown>;

interface RowList {
  total?: number;
  rows?: Row[];
  documents?: Row[];
}

export class Db {
  private tdb: TablesDB;
  private storage: Storage;
  private cfg: Config;

  constructor(cfg: Config) {
    this.cfg = cfg;
    const client = new Client()
      .setEndpoint(cfg.endpoint)
      .setProject(cfg.projectId)
      .setKey(cfg.apiKey);
    this.tdb = new TablesDB(client);
    this.storage = new Storage(client);
  }

  /** List all rows matching queries (auto-paginated at 100/page). */
  async list(tableId: string, queries: string[] = [], select?: string[]): Promise<Row[]> {
    const out: Row[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page: string[] = [...queries, Query.limit(100)];
      if (cursor) page.push(Query.cursorAfter(cursor));
      if (select) page.push(Query.select(select));
      const res = (await this.tdb.listRows({
        databaseId: this.cfg.databaseId,
        tableId,
        queries: page,
      })) as unknown as RowList;
      const rows = res.rows ?? res.documents ?? [];
      out.push(...rows);
      if (rows.length < 100) break;
      const last = rows[rows.length - 1] as Row | undefined;
      cursor = last ? String(last['$id']) : undefined;
      if (!cursor) break;
    }
    return out;
  }

  async upsertRows(tableId: string, rows: Row[]): Promise<void> {
    for (let i = 0; i < rows.length; i += 100) {
      await this.tdb.upsertRows({
        databaseId: this.cfg.databaseId,
        tableId,
        rows: rows.slice(i, i + 100),
      });
    }
  }

  async deleteRow(tableId: string, rowId: string): Promise<void> {
    await this.tdb.deleteRow({ databaseId: this.cfg.databaseId, tableId, rowId });
  }

  async getMeta(key: string): Promise<Row | null> {
    try {
      const res = (await this.tdb.getRow({
        databaseId: this.cfg.databaseId,
        tableId: this.cfg.tableMeta,
        rowId: key,
      })) as unknown as Row;
      return res ?? null;
    } catch (e) {
      if (String((e as { code?: number }).code) === '404') return null;
      throw e;
    }
  }

  async setMeta(key: string, value: unknown, priorityCost = 1): Promise<boolean> {
    const row = { $id: key, value: JSON.stringify(value) };
    try {
      await this.tdb.upsertRows({
        databaseId: this.cfg.databaseId,
        tableId: this.cfg.tableMeta,
        rows: [row],
      });
      return true;
    } catch (e) {
      if (priorityCost) throw e;
      return false;
    }
  }

  // ── Storage snapshots ─────────────────────────────────────────────────────

  async uploadGzip(fileId: string, data: unknown): Promise<void> {
    const buf = gzipSync(Buffer.from(JSON.stringify(data), 'utf8'));
    try {
      await this.storage.deleteFile({ bucketId: this.cfg.bucketId, fileId });
    } catch {
      /* first upload */
    }
    await this.storage.createFile({
      bucketId: this.cfg.bucketId,
      fileId,
      file: InputFile.fromBuffer(buf, fileId),
    });
  }

  async downloadGzip<T>(fileId: string): Promise<T | null> {
    const url = `${this.cfg.endpoint}/storage/buckets/${this.cfg.bucketId}/files/${fileId}/download?project=${this.cfg.projectId}`;
    const res = await fetch(url, {
      headers: {
        'x-appwrite-project': this.cfg.projectId,
        'x-appwrite-key': this.cfg.apiKey,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`storage download failed: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return JSON.parse(gunzipSync(buf).toString('utf8')) as T;
  }
}

// ── Schema bootstrap (REST, idempotent) ──────────────────────────────────────

interface ColumnDef {
  key: string;
  type: 'varchar' | 'integer' | 'boolean' | 'datetime';
  size?: number;
  required?: boolean;
  array?: boolean;
}

const CANDIDATE_COLUMNS: ColumnDef[] = [
  { key: 'ip', type: 'varchar', size: 45, required: true },
  { key: 'port', type: 'integer', required: true },
  { key: 'firstSeen', type: 'datetime', required: true },
  { key: 'lastSeen', type: 'datetime', required: true },
  { key: 'consecutiveFails', type: 'integer', required: true },
  { key: 'status', type: 'varchar', size: 12, required: true },
  { key: 'sources', type: 'varchar', size: 255, required: true, array: true },
  { key: 'metaCountry', type: 'varchar', size: 2, required: false },
  { key: 'metaAnonymity', type: 'varchar', size: 12, required: false },
  { key: 'metaUptimePct', type: 'integer', required: false },
];

const PROXY_COLUMNS: ColumnDef[] = [
  { key: 'ip', type: 'varchar', size: 45, required: true },
  { key: 'port', type: 'integer', required: true },
  { key: 'latencyMs', type: 'integer', required: true },
  { key: 'exitIp', type: 'varchar', size: 45, required: false },
  { key: 'country', type: 'varchar', size: 2, required: false },
  { key: 'city', type: 'varchar', size: 120, required: false },
  { key: 'asn', type: 'varchar', size: 32, required: false },
  { key: 'isp', type: 'varchar', size: 190, required: false },
  { key: 'anonymity', type: 'varchar', size: 12, required: true },
  { key: 'uptimePct', type: 'integer', required: true },
  { key: 'ssl', type: 'boolean', required: true },
  { key: 'lastChecked', type: 'datetime', required: true },
  { key: 'firstSeen', type: 'datetime', required: true },
  { key: 'sources', type: 'varchar', size: 255, required: true, array: true },
  { key: 'checksTotal', type: 'integer', required: true },
  { key: 'checksSuccess', type: 'integer', required: true },
  { key: 'recent', type: 'varchar', size: 24, required: true },
  { key: 'consecutiveFails', type: 'integer', required: true },
];

const META_COLUMNS: ColumnDef[] = [{ key: 'value', type: 'varchar', size: 16_000, required: false }];

async function rest(
  cfg: Config,
  method: 'POST' | 'GET',
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${cfg.endpoint}${path}`, {
    method,
    headers: {
      'x-appwrite-project': cfg.projectId,
      'x-appwrite-key': cfg.apiKey,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    /* empty body */
  }
  return { status: res.status, json };
}

/**
 * Idempotently create database, tables, columns and the public-read permission
 * on `proxies`. Safe to run repeatedly (409s are ignored).
 */
export async function setupSchema(cfg: Config): Promise<{ created: string[]; existing: string[] }> {
  const created: string[] = [];
  const existing: string[] = [];
  const note = (what: string, status: number): void => {
    (status === 201 ? created : existing).push(what);
  };

  const exists = async (path: string): Promise<boolean> => (await rest(cfg, 'GET', path)).status === 200;
  let r: Awaited<ReturnType<typeof rest>>;

  // Column creation on TablesDB is asynchronous: the API answers 201/202 with
  // status "processing" and the column becomes usable only once it reports
  // "available". Poll until every column of the table is available (or fails).
  const waitColumnsAvailable = async (tableId: string, keys: string[], timeoutMs = 600_000): Promise<void> => {
    const pending = new Set(keys);
    const deadline = Date.now() + timeoutMs;
    let listFailures = 0;
    while (pending.size > 0) {
      // NOTE: no query params — the raw `queries[0]=...` form 400s and the
      // default page limit (25) already covers our largest table (18 columns).
      r = await rest(cfg, 'GET', `/tablesdb/${cfg.databaseId}/tables/${tableId}/columns`);
      if (r.status === 200) {
        listFailures = 0;
        const cols = ((r.json as { columns?: unknown } | null)?.columns ?? []) as Array<{ key?: string; status?: string }>;
        for (const c of cols) {
          if (typeof c.key !== 'string' || !pending.has(c.key)) continue;
          if (c.status === 'available') pending.delete(c.key);
          else if (c.status === 'failed') throw new Error(`column ${tableId}.${c.key} failed to build`);
        }
      } else if (++listFailures > 20) {
        throw new Error(`column list for ${tableId} kept failing: last status ${r.status}`);
      }
      if (pending.size === 0) break;
      if (Date.now() > deadline) throw new Error(`columns not available in time: ${tableId} [${[...pending].join(', ')}]`);
      await new Promise<void>((resolve) => setTimeout(resolve, 1_500));
    }
  };

  if (!(await exists(`/tablesdb/${cfg.databaseId}`))) {
    r = await rest(cfg, 'POST', '/tablesdb', { databaseId: cfg.databaseId, name: 'proxydb' });
    if (r.status === 201) note(`database:${cfg.databaseId}`, 201);
    else if (r.status !== 409) throw new Error(`database create failed: ${r.status} ${JSON.stringify(r.json)}`);
  } else existing.push(`database:${cfg.databaseId}`);

  const tables: [string, string, ColumnDef[], string[]][] = [
    [cfg.tableCandidates, 'candidates', CANDIDATE_COLUMNS, []],
    [
      cfg.tableProxies,
      'proxies (public read)',
      PROXY_COLUMNS,
      ['read("any")'],
    ],
    [cfg.tableMeta, 'meta', META_COLUMNS, []],
  ];

  for (const [tableId, name, columns, permissions] of tables) {
    if (!(await exists(`/tablesdb/${cfg.databaseId}/tables/${tableId}`))) {
      r = await rest(cfg, 'POST', `/tablesdb/${cfg.databaseId}/tables`, {
        tableId,
        name,
        permissions,
      });
      if (r.status === 201) note(`table:${tableId}`, 201);
      else if (r.status !== 409) throw new Error(`table ${tableId} create failed: ${r.status} ${JSON.stringify(r.json)}`);
    } else existing.push(`table:${tableId}`);

    for (const col of columns) {
      // TablesDB columns are created via typed sub-resources (/columns/string, ...).
      // 201 = created synchronously, 202 = created and still processing, 409 = already exists.
      const kind = col.type === 'varchar' ? 'string' : col.type;
      const body: Record<string, unknown> = { key: col.key, required: col.required ?? false };
      if (col.type === 'varchar') body['size'] = col.size;
      if (col.array) body['array'] = true;
      r = await rest(cfg, 'POST', `/tablesdb/${cfg.databaseId}/tables/${tableId}/columns/${kind}`, body);
      if (r.status === 201 || r.status === 202) note(`column:${tableId}.${col.key}`, 201);
      else if (r.status !== 409) throw new Error(`column ${tableId}.${col.key} failed: ${r.status} ${JSON.stringify(r.json)}`);
    }

    await waitColumnsAvailable(tableId, columns.map((c) => c.key));
  }

  if (!(await exists(`/storage/buckets/${cfg.bucketId}`))) {
    r = await rest(cfg, 'POST', '/storage/buckets', {
      bucketId: cfg.bucketId,
      name: 'snapshots',
      fileSecurity: false,
      enabled: true,
      maximumFileSize: 5_000_000,
      allowedExtensions: ['gz', 'json'],
    });
    if (r.status === 201) note(`bucket:${cfg.bucketId}`, 201);
    else if (r.status !== 409) throw new Error(`bucket create failed: ${r.status} ${JSON.stringify(r.json)}`);
  } else existing.push(`bucket:${cfg.bucketId}`);

  return { created, existing };
}
