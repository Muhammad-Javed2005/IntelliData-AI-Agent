import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildOwnerFileKey, resolveSafeStoragePath } from '../adapters/storage.ts';
import { AuditRepository } from '../audit/auditRepo.ts';
import { AppError } from '../core/errors.ts';
import { withResourceLock } from '../core/locks.ts';
import type { AppDb } from '../db/database.ts';
import { ensureSampleSqliteDb } from '../fixtures/sampleDb.ts';
import type { DbEngineType, SchemaObject, SchemaSnapshot } from '../../src/types/api.ts';
import { getDbAdapter, type ConnectionRuntimeTarget } from './adapters.ts';
import { decryptSecretEnvelope, encryptSecretEnvelope } from './cryptoEnvelope.ts';
import { ConnectionsRepository, type DbConnectionRow, type SchemaSnapshotRow } from './connectionsRepo.ts';

function maskHost(host: string, dbType: DbEngineType): string {
  if (dbType === 'sqlite') return 'owner-isolated-storage';
  if (!host) return '';
  if (host.length <= 6) return '***';
  return `${host.slice(0, 3)}***${host.slice(host.lastIndexOf('.'))}`;
}

export function serializeConnection(row: DbConnectionRow) {
  return {
    id: row.id,
    name: row.name,
    db_type: row.db_type,
    host: maskHost(row.host, row.db_type),
    port: row.port,
    database_name: row.database_name,
    username: row.username,
    sqlite_file_id: row.sqlite_file_id,
    status: row.status,
    last_error_code: row.last_error_code,
    last_tested_at: row.last_tested_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function serializeSnapshot(row: SchemaSnapshotRow): SchemaSnapshot {
  return {
    id: row.id,
    connection_id: row.connection_id,
    version: row.version,
    captured_at: row.captured_at,
    object_count: row.object_count,
    checksum: row.checksum,
    objects: JSON.parse(row.objects_json) as SchemaObject[],
  };
}

export class ConnectionsService {
  private readonly db: AppDb;
  private readonly repo: ConnectionsRepository;
  private readonly audit: AuditRepository;

  constructor(db: AppDb) {
    this.db = db;
    this.repo = new ConnectionsRepository(db);
    this.audit = new AuditRepository(db);
  }

  private async resolveSqliteStorageKey(ownerId: string, fileId: string): Promise<string> {
    const file = await this.db.get<{ storage_key: string }>(
      "SELECT storage_key FROM uploaded_files WHERE id = ? AND owner_id = ? AND status = 'ready'",
      fileId,
      ownerId
    );
    if (!file) {
      throw new AppError({
        code: 'resource.not_found',
        field: 'sqlite_file_id',
        message: 'Referenced SQLite file was not found in your storage.',
        statusCode: 404,
      });
    }
    return file.storage_key;
  }

  async buildRuntimeTarget(ownerId: string, row: DbConnectionRow): Promise<ConnectionRuntimeTarget> {
    let password = '';
    if (row.db_type !== 'sqlite') {
      const secretRow = await this.repo.getSecretForConnection(ownerId, row.id);
      if (secretRow) {
        password = decryptSecretEnvelope({
          ciphertext: secretRow.ciphertext,
          wrappedDek: secretRow.wrapped_dek,
          iv: secretRow.iv,
          authTag: secretRow.auth_tag,
          dekIv: secretRow.dek_iv,
          dekAuthTag: secretRow.dek_auth_tag,
          keyId: secretRow.key_id,
          algorithm: secretRow.algorithm,
        });
      }
    }

    const sqliteStorageKey =
      row.db_type === 'sqlite' && row.sqlite_file_id
        ? await this.resolveSqliteStorageKey(ownerId, row.sqlite_file_id)
        : undefined;

    return {
      id: row.id,
      ownerId,
      dbType: row.db_type,
      host: row.host,
      port: row.port,
      databaseName: row.database_name,
      username: row.username,
      password,
      sqliteStorageKey,
    };
  }

  async listConnections(ownerId: string) {
    return (await this.repo.listForOwner(ownerId)).map(serializeConnection);
  }

  async getConnection(ownerId: string, connectionId: string) {
    const row = await this.repo.getForOwner(ownerId, connectionId);
    const snapshot = await this.repo.getLatestSchemaSnapshot(ownerId, connectionId);
    return {
      connection: serializeConnection(row),
      latest_snapshot: snapshot ? serializeSnapshot(snapshot) : null,
      capabilities: getDbAdapter(row.db_type).capabilities(),
    };
  }

  async testUnsaved(
    ownerId: string,
    input: {
      db_type: DbEngineType;
      host?: string;
      port?: number;
      database_name?: string;
      username?: string;
      password?: string;
      sqlite_file_id?: string;
    }
  ): Promise<{ ok: boolean; latency_ms: number }> {
    const start = Date.now();
    const sqliteStorageKey =
      input.db_type === 'sqlite' && input.sqlite_file_id
        ? await this.resolveSqliteStorageKey(ownerId, input.sqlite_file_id)
        : undefined;

    const adapter = getDbAdapter(input.db_type);
    await adapter.test(this.db, {
      id: 'unsaved',
      ownerId,
      dbType: input.db_type,
      host: input.host || '',
      port: input.port || 0,
      databaseName: input.database_name || '',
      username: input.username || '',
      password: input.password || '',
      sqliteStorageKey,
    });

    return { ok: true, latency_ms: Date.now() - start };
  }

  async createConnection(
    ownerId: string,
    input: {
      name: string;
      db_type: DbEngineType;
      host?: string;
      port?: number;
      database_name?: string;
      username?: string;
      password?: string;
      sqlite_file_id?: string;
    }
  ) {
    await this.testUnsaved(ownerId, input);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const secretRef = input.db_type === 'sqlite' ? '' : `enc:${id}`;

    const row = await this.repo.create({
      id,
      ownerId,
      name: input.name.trim(),
      dbType: input.db_type,
      host: input.host?.trim() || '',
      port: input.port || 0,
      databaseName: input.database_name?.trim() || (input.db_type === 'sqlite' ? 'main' : ''),
      username: input.username?.trim() || '',
      secretRef,
      sqliteFileId: input.sqlite_file_id || null,
      status: 'available',
      lastTestedAt: now,
    });

    if (input.db_type !== 'sqlite' && input.password !== undefined) {
      const env = encryptSecretEnvelope(input.password);
      await this.repo.upsertSecret({
        connectionId: id,
        ...env,
      });
    }

    await this.audit.record({
      actorId: ownerId,
      action: 'connection.create',
      resourceType: 'db_connection',
      resourceId: id,
      outcome: 'success',
      metadata: { db_type: input.db_type },
    });

    // Run initial discovery
    let snapshot: SchemaSnapshot | null = null;
    try {
      snapshot = await this.refreshSchema(ownerId, id);
    } catch {
      // Discovery failure does not prevent saving verified connection
    }

    return {
      connection: serializeConnection(row),
      latest_snapshot: snapshot,
    };
  }

  async provisionSampleSqliteConnection(ownerId: string) {
    const fileId = crypto.randomUUID();
    const storageKey = buildOwnerFileKey(ownerId, fileId, 'sample_retail.db');
    const fullPath = resolveSafeStoragePath(storageKey);
    ensureSampleSqliteDb(fullPath);

    const buf = fs.readFileSync(fullPath);
    const checksum = crypto.createHash('sha256').update(buf).digest('hex');
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

    await this.db.run(
      `INSERT INTO uploaded_files (id, owner_id, original_name, storage_key, size_bytes, content_type, file_ext, checksum, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
      fileId,
      ownerId,
      'sample_retail.db',
      storageKey,
      buf.length,
      'application/vnd.sqlite3',
      '.db',
      checksum,
      expiresAt,
      now
    );

    return this.createConnection(ownerId, {
      name: 'Sample Retail Analytics (SQLite)',
      db_type: 'sqlite',
      database_name: 'sample_retail',
      sqlite_file_id: fileId,
    });
  }

  async testExistingConnection(ownerId: string, connectionId: string) {
    const row = await this.repo.getForOwner(ownerId, connectionId);
    if (row.status === 'disabled') {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Connection is disabled. Enable it before testing.',
        statusCode: 403,
      });
    }
    const target = await this.buildRuntimeTarget(ownerId, row);
    const adapter = getDbAdapter(row.db_type);
    const start = Date.now();
    try {
      await adapter.test(this.db, target);
      const updated = await this.repo.updateConnection(ownerId, connectionId, {
        status: 'available',
        lastErrorCode: null,
        lastTestedAt: new Date().toISOString(),
      });
      return { ok: true, latency_ms: Date.now() - start, connection: serializeConnection(updated) };
    } catch (err) {
      const appErr =
        err instanceof AppError
          ? err
          : new AppError({
              code: 'db.connection_failed',
              message: 'Connection test failed.',
              statusCode: 502,
            });
      await this.repo.updateConnection(ownerId, connectionId, {
        status: 'error',
        lastErrorCode: appErr.code,
        lastTestedAt: new Date().toISOString(),
      });
      throw appErr;
    }
  }

  async updateConnection(
    ownerId: string,
    connectionId: string,
    input: {
      name?: string;
      host?: string;
      port?: number;
      database_name?: string;
      username?: string;
      password?: string;
      status?: 'available' | 'disabled';
    }
  ) {
    const existing = await this.repo.getForOwner(ownerId, connectionId);
    if (input.password !== undefined && existing.db_type !== 'sqlite') {
      const env = encryptSecretEnvelope(input.password);
      await this.repo.upsertSecret({ connectionId, ...env });
    }
    const updated = await this.repo.updateConnection(ownerId, connectionId, {
      name: input.name,
      host: input.host,
      port: input.port,
      databaseName: input.database_name,
      username: input.username,
      status: input.status,
    });
    await this.audit.record({
      actorId: ownerId,
      action: 'connection.update',
      resourceType: 'db_connection',
      resourceId: connectionId,
      outcome: 'success',
    });
    return { connection: serializeConnection(updated) };
  }

  async deleteConnection(ownerId: string, connectionId: string): Promise<void> {
    await this.repo.getForOwner(ownerId, connectionId);

    // Fail any in-flight tasks tied to chats using this connection (P3.5)
    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE tasks
       SET status = 'failed', error_code = 'db.connection_failed',
           error_message = 'Connection was deleted while task was in flight.',
           finished_at = ?, updated_at = ?
       WHERE owner_id = ?
         AND status IN ('queued', 'running', 'awaiting_clarification', 'awaiting_confirmation')
         AND chat_id IN (SELECT id FROM chat_sessions WHERE active_connection_id = ? AND owner_id = ?)`,
      now,
      now,
      ownerId,
      connectionId,
      ownerId
    );

    await this.repo.deleteForOwner(ownerId, connectionId);
    await this.audit.record({
      actorId: ownerId,
      action: 'connection.delete',
      resourceType: 'db_connection',
      resourceId: connectionId,
      outcome: 'success',
    });
  }

  async refreshSchema(ownerId: string, connectionId: string): Promise<SchemaSnapshot> {
    return withResourceLock(`connection:${connectionId}`, async () => {
      const row = await this.repo.getForOwner(ownerId, connectionId);
      if (row.status === 'disabled') {
        throw new AppError({
          code: 'auth.forbidden',
          message: 'Connection is disabled.',
          statusCode: 403,
        });
      }
      const target = await this.buildRuntimeTarget(ownerId, row);
      const adapter = getDbAdapter(row.db_type);
      const objects = await adapter.discover(this.db, target);
      const snapshot = await this.repo.saveSchemaSnapshot(ownerId, connectionId, objects);
      await this.repo.updateConnection(ownerId, connectionId, {
        status: 'available',
        lastErrorCode: null,
        lastTestedAt: new Date().toISOString(),
      });
      await this.audit.record({
        actorId: ownerId,
        action: 'connection.schema_refresh',
        resourceType: 'schema_snapshot',
        resourceId: snapshot.id,
        outcome: 'success',
        metadata: { version: snapshot.version, object_count: snapshot.object_count },
      });
      return serializeSnapshot(snapshot);
    });
  }

  async getLatestSchema(ownerId: string, connectionId: string): Promise<SchemaSnapshot | null> {
    const snap = await this.repo.getLatestSchemaSnapshot(ownerId, connectionId);
    return snap ? serializeSnapshot(snap) : null;
  }
}
