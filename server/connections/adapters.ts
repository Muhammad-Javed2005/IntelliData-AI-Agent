import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import pg from 'pg';
import mysql from 'mysql2/promise';
import type { DatabaseSync as AppDatabaseSync } from 'node:sqlite';
import { resolveSafeStoragePath } from '../adapters/storage.js';
import { AppError } from '../core/errors.js';
import { validateDatabaseDestination } from './destinationPolicy.js';
import { sanitizeDriverError } from './errorSanitizer.js';
import type { SchemaObject } from '../../src/types/api.js';

export interface ConnectionRuntimeTarget {
  id: string;
  ownerId: string;
  dbType: 'postgresql' | 'mysql' | 'mssql' | 'sqlite';
  host: string;
  port: number;
  databaseName: string;
  username: string;
  password: string;
  sqliteStorageKey?: string;
}

export interface AdapterCapabilities {
  serverTimeout: boolean;
  dryRunEstimate: boolean;
  transactionalDml: boolean;
  readOnlyEnforcement: boolean;
}

export interface QueryExecutionResult {
  columns: Array<{ name: string; type: string }>;
  rows: Record<string, unknown>[];
  rowCount: number;
  affectedRows: number;
  durationMs: number;
}

export interface DbAdapter {
  capabilities(): AdapterCapabilities;
  test(appDb: AppDatabaseSync, target: ConnectionRuntimeTarget, timeoutMs?: number): Promise<void>;
  discover(appDb: AppDatabaseSync, target: ConnectionRuntimeTarget, timeoutMs?: number): Promise<SchemaObject[]>;
  executeRead(
    appDb: AppDatabaseSync,
    target: ConnectionRuntimeTarget,
    sql: string,
    timeoutMs?: number
  ): Promise<QueryExecutionResult>;
  executeWrite(
    appDb: AppDatabaseSync,
    target: ConnectionRuntimeTarget,
    sql: string,
    timeoutMs?: number
  ): Promise<{ affectedRows: number; durationMs: number }>;
  estimateAffectedRows(
    appDb: AppDatabaseSync,
    target: ConnectionRuntimeTarget,
    countSql: string,
    timeoutMs?: number
  ): Promise<number | null>;
}

const sqliteAdapter: DbAdapter = {
  capabilities: () => ({
    serverTimeout: false,
    dryRunEstimate: true,
    transactionalDml: true,
    readOnlyEnforcement: true,
  }),

  async test(_appDb, target) {
    if (!target.sqliteStorageKey) {
      throw new AppError({
        code: 'validation.invalid_field',
        field: 'sqlite_file_id',
        message: 'SQLite file reference is missing.',
        statusCode: 400,
      });
    }
    const filePath = resolveSafeStoragePath(target.sqliteStorageKey);
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(filePath, { readOnly: true });
      db.prepare('SELECT 1').get();
    } catch (err) {
      throw sanitizeDriverError(err);
    } finally {
      db?.close();
    }
  },

  async discover(_appDb, target) {
    if (!target.sqliteStorageKey) {
      throw new AppError({
        code: 'validation.invalid_field',
        message: 'SQLite file reference is missing.',
        statusCode: 400,
      });
    }
    const filePath = resolveSafeStoragePath(target.sqliteStorageKey);
    const db = new DatabaseSync(filePath, { readOnly: true });
    try {
      const items = db
        .prepare(
          "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all() as Array<{ name: string; type: 'table' | 'view' }>;

      const objects: SchemaObject[] = [];
      for (const item of items) {
        const safeName = item.name.replace(/"/g, '""');
        const colsRaw = db.prepare(`PRAGMA table_info("${safeName}")`).all() as Array<{
          name: string;
          type: string;
          notnull: number;
          pk: number;
        }>;
        const fkRaw = db.prepare(`PRAGMA foreign_key_list("${safeName}")`).all() as Array<{
          from: string;
          table: string;
        }>;
        const fkMap = new Map(fkRaw.map((f) => [f.from, f.table]));

        let rowEstimate: number | undefined;
        try {
          const countRow = db.prepare(`SELECT COUNT(*) as cnt FROM "${safeName}"`).get() as {
            cnt: number;
          };
          rowEstimate = countRow.cnt;
        } catch {
          rowEstimate = undefined;
        }

        objects.push({
          schema_name: 'main',
          name: item.name,
          object_type: item.type,
          row_estimate: rowEstimate,
          columns: colsRaw.map((c) => ({
            name: c.name,
            data_type: c.type || 'TEXT',
            nullable: c.notnull === 0,
            is_primary_key: c.pk > 0,
            is_foreign_key: fkMap.has(c.name),
            references_table: fkMap.get(c.name),
          })),
        });
      }
      return objects;
    } catch (err) {
      throw sanitizeDriverError(err);
    } finally {
      db.close();
    }
  },

  async executeRead(_appDb, target, sql) {
    if (!target.sqliteStorageKey) {
      throw new AppError({
        code: 'db.connection_failed',
        message: 'SQLite file is unavailable.',
        statusCode: 500,
      });
    }
    const filePath = resolveSafeStoragePath(target.sqliteStorageKey);
    const db = new DatabaseSync(filePath, { readOnly: true });
    const start = Date.now();
    try {
      const stmt = db.prepare(sql);
      const rows = stmt.all() as Record<string, unknown>[];
      const durationMs = Date.now() - start;
      const first = rows[0];
      const columns = first
        ? Object.keys(first).map((name) => ({
            name,
            type: typeof first[name],
          }))
        : [];
      return {
        columns,
        rows,
        rowCount: rows.length,
        affectedRows: 0,
        durationMs,
      };
    } catch (err) {
      throw sanitizeDriverError(err);
    } finally {
      db.close();
    }
  },

  async executeWrite(_appDb, target, sql) {
    if (!target.sqliteStorageKey) {
      throw new AppError({
        code: 'db.connection_failed',
        message: 'SQLite file is unavailable.',
        statusCode: 500,
      });
    }
    const filePath = resolveSafeStoragePath(target.sqliteStorageKey);
    const db = new DatabaseSync(filePath, { readOnly: false });
    const start = Date.now();
    try {
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec('BEGIN IMMEDIATE;');
      const res = db.prepare(sql).run();
      db.exec('COMMIT;');
      return {
        affectedRows: Number(res.changes ?? 0),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback error
      }
      throw sanitizeDriverError(err);
    } finally {
      db.close();
    }
  },

  async estimateAffectedRows(_appDb, target, countSql) {
    if (!target.sqliteStorageKey) return null;
    const filePath = resolveSafeStoragePath(target.sqliteStorageKey);
    const db = new DatabaseSync(filePath, { readOnly: true });
    try {
      const row = db.prepare(countSql).get() as Record<string, unknown> | undefined;
      if (!row) return null;
      const firstVal = Object.values(row)[0];
      return typeof firstVal === 'number' ? firstVal : Number(firstVal);
    } catch {
      return null;
    } finally {
      db.close();
    }
  },
};

const postgresAdapter: DbAdapter = {
  capabilities: () => ({
    serverTimeout: true,
    dryRunEstimate: true,
    transactionalDml: true,
    readOnlyEnforcement: true,
  }),

  async test(appDb, target, timeoutMs = 5000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'postgresql',
      host: target.host,
      port: target.port,
    });
    const client = new pg.Client({
      host: dest.pinnedAddress,
      port: dest.port,
      database: target.databaseName,
      user: target.username,
      password: target.password,
      connectionTimeoutMillis: timeoutMs,
      statement_timeout: timeoutMs,
    });
    try {
      await client.connect();
      await client.query('SELECT 1');
    } catch (err) {
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await client.end().catch(() => {});
    }
  },

  async discover(appDb, target, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'postgresql',
      host: target.host,
      port: target.port,
    });
    const client = new pg.Client({
      host: dest.pinnedAddress,
      port: dest.port,
      database: target.databaseName,
      user: target.username,
      password: target.password,
      connectionTimeoutMillis: timeoutMs,
      statement_timeout: timeoutMs,
    });
    try {
      await client.connect();
      const tablesRes = await client.query<{
        table_schema: string;
        table_name: string;
        table_type: string;
      }>(
        `SELECT table_schema, table_name, table_type
         FROM information_schema.tables
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
         ORDER BY table_schema, table_name`
      );
      const colsRes = await client.query<{
        table_schema: string;
        table_name: string;
        column_name: string;
        data_type: string;
        is_nullable: string;
      }>(
        `SELECT table_schema, table_name, column_name, data_type, is_nullable
         FROM information_schema.columns
         WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
         ORDER BY table_schema, table_name, ordinal_position`
      );

      return tablesRes.rows.map((t) => ({
        schema_name: t.table_schema,
        name: t.table_name,
        object_type: t.table_type === 'VIEW' ? 'view' : 'table',
        columns: colsRes.rows
          .filter((c) => c.table_schema === t.table_schema && c.table_name === t.table_name)
          .map((c) => ({
            name: c.column_name,
            data_type: c.data_type,
            nullable: c.is_nullable === 'YES',
            is_primary_key: false,
            is_foreign_key: false,
          })),
      }));
    } catch (err) {
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await client.end().catch(() => {});
    }
  },

  async executeRead(appDb, target, sql, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'postgresql',
      host: target.host,
      port: target.port,
    });
    const client = new pg.Client({
      host: dest.pinnedAddress,
      port: dest.port,
      database: target.databaseName,
      user: target.username,
      password: target.password,
      connectionTimeoutMillis: 5000,
      statement_timeout: timeoutMs,
    });
    const start = Date.now();
    try {
      await client.connect();
      await client.query('BEGIN READ ONLY');
      const res = await client.query(sql);
      await client.query('COMMIT');
      return {
        columns: res.fields.map((f) => ({ name: f.name, type: 'text' })),
        rows: res.rows,
        rowCount: res.rows.length,
        affectedRows: 0,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await client.end().catch(() => {});
    }
  },

  async executeWrite(appDb, target, sql, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'postgresql',
      host: target.host,
      port: target.port,
    });
    const client = new pg.Client({
      host: dest.pinnedAddress,
      port: dest.port,
      database: target.databaseName,
      user: target.username,
      password: target.password,
      connectionTimeoutMillis: 5000,
      statement_timeout: timeoutMs,
    });
    const start = Date.now();
    try {
      await client.connect();
      await client.query('BEGIN');
      const res = await client.query(sql);
      await client.query('COMMIT');
      return {
        affectedRows: res.rowCount ?? 0,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await client.end().catch(() => {});
    }
  },

  async estimateAffectedRows(appDb, target, countSql, timeoutMs = 5000) {
    try {
      const res = await this.executeRead(appDb, target, countSql, timeoutMs);
      const val = res.rows[0] ? Object.values(res.rows[0])[0] : null;
      return val !== null && val !== undefined ? Number(val) : null;
    } catch {
      return null;
    }
  },
};

const mysqlAdapter: DbAdapter = {
  capabilities: () => ({
    serverTimeout: true,
    dryRunEstimate: true,
    transactionalDml: true,
    readOnlyEnforcement: true,
  }),

  async test(appDb, target, timeoutMs = 5000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'mysql',
      host: target.host,
      port: target.port,
    });
    let conn: mysql.Connection | null = null;
    try {
      conn = await mysql.createConnection({
        host: dest.pinnedAddress,
        port: dest.port,
        database: target.databaseName,
        user: target.username,
        password: target.password,
        connectTimeout: timeoutMs,
      });
      await conn.query('SELECT 1');
    } catch (err) {
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await conn?.end().catch(() => {});
    }
  },

  async discover(appDb, target, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'mysql',
      host: target.host,
      port: target.port,
    });
    let conn: mysql.Connection | null = null;
    try {
      conn = await mysql.createConnection({
        host: dest.pinnedAddress,
        port: dest.port,
        database: target.databaseName,
        user: target.username,
        password: target.password,
        connectTimeout: timeoutMs,
      });
      const [tables] = await conn.query(
        'SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
        [target.databaseName]
      );
      const [cols] = await conn.query(
        'SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION',
        [target.databaseName]
      );
      const tableRows = tables as Array<{ TABLE_SCHEMA: string; TABLE_NAME: string; TABLE_TYPE: string }>;
      const colRows = cols as Array<{
        TABLE_NAME: string;
        COLUMN_NAME: string;
        DATA_TYPE: string;
        IS_NULLABLE: string;
        COLUMN_KEY: string;
      }>;
      return tableRows.map((t) => ({
        schema_name: t.TABLE_SCHEMA,
        name: t.TABLE_NAME,
        object_type: t.TABLE_TYPE === 'VIEW' ? 'view' : 'table',
        columns: colRows
          .filter((c) => c.TABLE_NAME === t.TABLE_NAME)
          .map((c) => ({
            name: c.COLUMN_NAME,
            data_type: c.DATA_TYPE,
            nullable: c.IS_NULLABLE === 'YES',
            is_primary_key: c.COLUMN_KEY === 'PRI',
            is_foreign_key: c.COLUMN_KEY === 'MUL',
          })),
      }));
    } catch (err) {
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await conn?.end().catch(() => {});
    }
  },

  async executeRead(appDb, target, sql, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'mysql',
      host: target.host,
      port: target.port,
    });
    let conn: mysql.Connection | null = null;
    const start = Date.now();
    try {
      conn = await mysql.createConnection({
        host: dest.pinnedAddress,
        port: dest.port,
        database: target.databaseName,
        user: target.username,
        password: target.password,
        connectTimeout: timeoutMs,
      });
      await conn.query('SET SESSION TRANSACTION READ ONLY');
      const [rows, fields] = await conn.query(sql);
      const arr = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
      return {
        columns: Array.isArray(fields) ? fields.map((f) => ({ name: f.name, type: 'text' })) : [],
        rows: arr,
        rowCount: arr.length,
        affectedRows: 0,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await conn?.end().catch(() => {});
    }
  },

  async executeWrite(appDb, target, sql, timeoutMs = 15000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'mysql',
      host: target.host,
      port: target.port,
    });
    let conn: mysql.Connection | null = null;
    const start = Date.now();
    try {
      conn = await mysql.createConnection({
        host: dest.pinnedAddress,
        port: dest.port,
        database: target.databaseName,
        user: target.username,
        password: target.password,
        connectTimeout: timeoutMs,
      });
      await conn.beginTransaction();
      const [result] = await conn.query(sql);
      await conn.commit();
      const affected = (result as { affectedRows?: number }).affectedRows ?? 0;
      return { affectedRows: affected, durationMs: Date.now() - start };
    } catch (err) {
      await conn?.rollback().catch(() => {});
      throw sanitizeDriverError(err, [target.password, target.username]);
    } finally {
      await conn?.end().catch(() => {});
    }
  },

  async estimateAffectedRows(appDb, target, countSql, timeoutMs = 5000) {
    try {
      const res = await this.executeRead(appDb, target, countSql, timeoutMs);
      const val = res.rows[0] ? Object.values(res.rows[0])[0] : null;
      return val !== null && val !== undefined ? Number(val) : null;
    } catch {
      return null;
    }
  },
};

const mssqlAdapter: DbAdapter = {
  capabilities: () => ({
    serverTimeout: true,
    dryRunEstimate: true,
    transactionalDml: true,
    readOnlyEnforcement: true,
  }),

  async test(appDb, target, timeoutMs = 5000) {
    const dest = await validateDatabaseDestination(appDb, {
      dbType: 'mssql',
      host: target.host,
      port: target.port,
    });
    // Validate TCP reachability against pinned address (OTD-02)
    await new Promise<void>((resolve, reject) => {
      const socket = net.createConnection({
        host: dest.pinnedAddress,
        port: dest.port,
        timeout: timeoutMs,
      });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('timeout', () => {
        socket.destroy();
        reject(new Error('timeout'));
      });
      socket.once('error', (err) => {
        socket.destroy();
        reject(err);
      });
    }).catch((err) => {
      throw sanitizeDriverError(err, [target.password, target.username]);
    });
  },

  async discover() {
    throw new AppError({
      code: 'db.connection_failed',
      message: 'SQL Server metadata introspection driver is not installed in this runtime (OTD-02).',
      statusCode: 501,
    });
  },

  async executeRead() {
    throw new AppError({
      code: 'db.connection_failed',
      message: 'SQL Server query driver is not installed in this runtime (OTD-02).',
      statusCode: 501,
    });
  },

  async executeWrite() {
    throw new AppError({
      code: 'db.connection_failed',
      message: 'SQL Server write driver is not installed in this runtime (OTD-02).',
      statusCode: 501,
    });
  },

  async estimateAffectedRows() {
    return null;
  },
};

export function getDbAdapter(dbType: 'postgresql' | 'mysql' | 'mssql' | 'sqlite'): DbAdapter {
  switch (dbType) {
    case 'sqlite':
      return sqliteAdapter;
    case 'postgresql':
      return postgresAdapter;
    case 'mysql':
      return mysqlAdapter;
    case 'mssql':
      return mssqlAdapter;
  }
}
