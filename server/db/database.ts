import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { createPool } from '../../src/db/index.ts';
import { getSettings } from '../core/config.ts';
import { logger } from '../core/logger.ts';
import { getSeedDefaultsData, runMigrations } from './migrations.ts';

export interface AppDbRunResult {
  changes: number;
}

export interface AppDbExecutor {
  readonly driver: 'postgres' | 'sqlite';
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<AppDbRunResult>;
}

export interface AppDb extends AppDbExecutor {
  transaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T>;
  ensureReady(): Promise<void>;
  close(): Promise<void>;
}

export function isCloudSqlConfigured(): boolean {
  if (process.env['VITEST'] && !process.env['TEST_USE_CLOUDSQL']) {
    return false;
  }
  return Boolean(
    process.env['SQL_HOST'] &&
      process.env['SQL_USER'] &&
      process.env['SQL_PASSWORD'] &&
      process.env['SQL_DB_NAME']
  );
}

/**
 * Translates SQLite-style `?` positional parameters to PostgreSQL `$1, $2, ...`
 * while skipping single-quoted literals, double-quoted identifiers, and SQL comments.
 */
export function translatePlaceholders(sql: string): string {
  let out = '';
  let idx = 1;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Single-quoted string literal
    if (ch === "'") {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === '"' && sql[i + 1] === '"') {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        if (sql[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Line comment
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        out += sql[i];
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      out += '/*';
      i += 2;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === '*' && sql[i + 1] === '/') {
          out += '/';
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }

    if (ch === '?') {
      out += `$${idx}`;
      idx += 1;
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function normalizeParams(params: unknown[]): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

function normalizeSqliteParams(params: unknown[]): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SQLInputValue;
  });
}

class PostgresAppDbExecutor implements AppDbExecutor {
  readonly driver = 'postgres' as const;
  private readonly queryable: Pool | PoolClient;
  private readonly ensureReadyFn: () => Promise<void>;

  constructor(queryable: Pool | PoolClient, ensureReadyFn: () => Promise<void>) {
    this.queryable = queryable;
    this.ensureReadyFn = ensureReadyFn;
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    await this.ensureReadyFn();
    const res = await this.queryable.query(translatePlaceholders(sql), normalizeParams(params));
    return (res.rows[0] as T | undefined) ?? undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    await this.ensureReadyFn();
    const res = await this.queryable.query(translatePlaceholders(sql), normalizeParams(params));
    return res.rows as T[];
  }

  async run(sql: string, ...params: unknown[]): Promise<AppDbRunResult> {
    await this.ensureReadyFn();
    const res = await this.queryable.query(translatePlaceholders(sql), normalizeParams(params));
    return { changes: res.rowCount ?? 0 };
  }
}

class PostgresAppDb implements AppDb {
  readonly driver = 'postgres' as const;
  private readonly pool: Pool;
  private seedPromise: Promise<void> | null = null;
  private seeded = false;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async ensureReady(): Promise<void> {
    if (this.seeded) return;
    if (!this.seedPromise) {
      this.seedPromise = this.seedOnce().catch((err) => {
        this.seedPromise = null;
        throw err;
      });
    }
    await this.seedPromise;
  }

  private async seedOnce(): Promise<void> {
    const client = await this.pool.connect();
    try {
      const now = new Date().toISOString();
      const data = getSeedDefaultsData();

      for (const [k, v] of data.settings) {
        await client.query(
          `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (key) DO NOTHING`,
          [k, JSON.stringify(v), 'system', now]
        );
      }

      await client.query(
        `INSERT INTO llm_providers (id, name, kind, base_url_ref, data_class, enabled, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          data.provider.id,
          data.provider.name,
          data.provider.kind,
          data.provider.base_url_ref,
          data.provider.data_class,
          data.provider.enabled,
          now,
        ]
      );

      for (const m of data.models) {
        await client.query(
          `INSERT INTO llm_models
           (id, provider_id, model_name, task_classes_json, capabilities_json, timeout_ms, max_retries, cost_tier, enabled, is_default)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING`,
          [
            m.id,
            m.provider_id,
            m.model_name,
            m.task_classes_json,
            m.capabilities_json,
            m.timeout_ms,
            m.max_retries,
            m.cost_tier,
            m.enabled,
            m.is_default,
          ]
        );
      }

      this.seeded = true;
    } finally {
      client.release();
    }
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    await this.ensureReady();
    const res = await this.pool.query(translatePlaceholders(sql), normalizeParams(params));
    return (res.rows[0] as T | undefined) ?? undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    await this.ensureReady();
    const res = await this.pool.query(translatePlaceholders(sql), normalizeParams(params));
    return res.rows as T[];
  }

  async run(sql: string, ...params: unknown[]): Promise<AppDbRunResult> {
    await this.ensureReady();
    const res = await this.pool.query(translatePlaceholders(sql), normalizeParams(params));
    return { changes: res.rowCount ?? 0 };
  }

  async transaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
    await this.ensureReady();
    const client = await this.pool.connect();
    const txExecutor = new PostgresAppDbExecutor(client, async () => {});
    try {
      await client.query('BEGIN');
      const result = await fn(txExecutor);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        logger.warn('postgres_tx_rollback_failed', {
          reason: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
        });
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    // Pool lifecycle is managed globally by Node / Cloud Run process termination
    this.seeded = false;
    this.seedPromise = null;
  }
}

class SqliteAppDb implements AppDb {
  readonly driver = 'sqlite' as const;
  private readonly rawDb: DatabaseSync;

  constructor(rawDb: DatabaseSync) {
    this.rawDb = rawDb;
  }

  async ensureReady(): Promise<void> {
    // Migrations & seeds already executed on SQLite open
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const row = this.rawDb.prepare(sql).get(...normalizeSqliteParams(params)) as T | undefined;
    return row ?? undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.rawDb.prepare(sql).all(...normalizeSqliteParams(params)) as T[];
  }

  async run(sql: string, ...params: unknown[]): Promise<AppDbRunResult> {
    const res = this.rawDb.prepare(sql).run(...normalizeSqliteParams(params));
    return { changes: Number(res.changes ?? 0) };
  }

  async transaction<T>(fn: (tx: AppDbExecutor) => Promise<T>): Promise<T> {
    this.rawDb.exec('BEGIN;');
    try {
      const result = await fn(this);
      this.rawDb.exec('COMMIT;');
      return result;
    } catch (err) {
      this.rawDb.exec('ROLLBACK;');
      throw err;
    }
  }

  async close(): Promise<void> {
    this.rawDb.close();
  }
}

let appDb: AppDb | null = null;
let rawSqliteDb: DatabaseSync | null = null;
let currentDbKey: string | null = null;

function openAndMigrateSqliteDb(targetPath: string): DatabaseSync {
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db);
  return db;
}

export function getAppDb(customPath?: string): AppDb {
  if (!customPath && isCloudSqlConfigured()) {
    const pgKey = `pg:${process.env['SQL_HOST']}:${process.env['SQL_DB_NAME']}`;
    if (appDb && currentDbKey === pgKey) {
      return appDb;
    }
    if (rawSqliteDb) {
      rawSqliteDb.close();
      rawSqliteDb = null;
    }
    const pool = createPool();
    appDb = new PostgresAppDb(pool);
    currentDbKey = pgKey;
    return appDb;
  }

  const settings = getSettings();
  const primaryPath = customPath ?? path.join(settings.dataDir, 'intellidata.db');

  if (appDb && currentDbKey === primaryPath) {
    return appDb;
  }

  if (rawSqliteDb) {
    rawSqliteDb.close();
    rawSqliteDb = null;
    appDb = null;
    currentDbKey = null;
  }

  let db: DatabaseSync;
  let resolvedPath = primaryPath;

  try {
    db = openAndMigrateSqliteDb(primaryPath);
  } catch (err) {
    if (customPath) {
      throw err;
    }
    const fallbackDir = path.join(os.tmpdir(), 'intellidata-data');
    const fallbackPath = path.join(fallbackDir, 'intellidata.db');
    logger.warn('primary_data_dir_unwritable_using_tmp', {
      primaryDir: settings.dataDir,
      fallbackDir,
      reason: err instanceof Error ? err.message : String(err),
    });
    settings.dataDir = fallbackDir;
    resolvedPath = fallbackPath;
    db = openAndMigrateSqliteDb(fallbackPath);
  }

  rawSqliteDb = db;
  appDb = new SqliteAppDb(db);
  currentDbKey = resolvedPath;
  return appDb;
}

export function closeAppDb(): void {
  if (rawSqliteDb) {
    rawSqliteDb.close();
    rawSqliteDb = null;
  }
  appDb = null;
  currentDbKey = null;
}
