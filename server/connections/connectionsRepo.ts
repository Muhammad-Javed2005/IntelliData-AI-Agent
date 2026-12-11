import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { OwnerScopedRepository } from '../repositories/base.ts';
import type { DbEngineType, ConnectionStatus, SchemaObject } from '../../src/types/api.ts';

export interface DbConnectionRow {
  id: string;
  owner_id: string;
  name: string;
  db_type: DbEngineType;
  host: string;
  port: number;
  database_name: string;
  username: string;
  secret_ref: string;
  sqlite_file_id: string | null;
  options_json: string;
  status: ConnectionStatus;
  last_error_code: string | null;
  last_tested_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConnectionSecretRow {
  id: string;
  connection_id: string;
  ciphertext: string;
  wrapped_dek: string;
  iv: string;
  auth_tag: string;
  dek_iv: string;
  dek_auth_tag: string;
  key_id: string;
  algorithm: string;
  created_at: string;
  updated_at: string;
}

export interface SchemaSnapshotRow {
  id: string;
  connection_id: string;
  version: number;
  captured_at: string;
  objects_json: string;
  object_count: number;
  checksum: string;
  is_latest: number;
}

export class ConnectionsRepository extends OwnerScopedRepository {
  constructor(db: DatabaseSync) {
    super(db);
  }

  listForOwner(ownerId: string): DbConnectionRow[] {
    this.requireOwnerId(ownerId);
    return this.db
      .prepare('SELECT * FROM db_connections WHERE owner_id = ? ORDER BY updated_at DESC')
      .all(ownerId) as unknown as DbConnectionRow[];
  }

  getForOwner(ownerId: string, connectionId: string): DbConnectionRow {
    this.requireOwnerId(ownerId);
    const row = this.db
      .prepare('SELECT * FROM db_connections WHERE id = ? AND owner_id = ?')
      .get(connectionId, ownerId) as unknown as DbConnectionRow | undefined;
    return this.assertFound(row, 'Database connection');
  }

  create(params: {
    id: string;
    ownerId: string;
    name: string;
    dbType: DbEngineType;
    host: string;
    port: number;
    databaseName: string;
    username: string;
    secretRef: string;
    sqliteFileId: string | null;
    status: ConnectionStatus;
    lastTestedAt: string | null;
  }): DbConnectionRow {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO db_connections
         (id, owner_id, name, db_type, host, port, database_name, username, secret_ref, sqlite_file_id, options_json, status, last_error_code, last_tested_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, NULL, ?, ?, ?)`
      )
      .run(
        params.id,
        params.ownerId,
        params.name,
        params.dbType,
        params.host,
        params.port,
        params.databaseName,
        params.username,
        params.secretRef,
        params.sqliteFileId,
        params.status,
        params.lastTestedAt,
        now,
        now
      );
    return this.getForOwner(params.ownerId, params.id);
  }

  upsertSecret(params: {
    connectionId: string;
    ciphertext: string;
    wrappedDek: string;
    iv: string;
    authTag: string;
    dekIv: string;
    dekAuthTag: string;
    keyId: string;
    algorithm: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO connection_secrets
         (id, connection_id, ciphertext, wrapped_dek, iv, auth_tag, dek_iv, dek_auth_tag, key_id, algorithm, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(connection_id) DO UPDATE SET
           ciphertext = excluded.ciphertext,
           wrapped_dek = excluded.wrapped_dek,
           iv = excluded.iv,
           auth_tag = excluded.auth_tag,
           dek_iv = excluded.dek_iv,
           dek_auth_tag = excluded.dek_auth_tag,
           key_id = excluded.key_id,
           updated_at = excluded.updated_at`
      )
      .run(
        crypto.randomUUID(),
        params.connectionId,
        params.ciphertext,
        params.wrappedDek,
        params.iv,
        params.authTag,
        params.dekIv,
        params.dekAuthTag,
        params.keyId,
        params.algorithm,
        now,
        now
      );
  }

  getSecretForConnection(ownerId: string, connectionId: string): ConnectionSecretRow | undefined {
    this.getForOwner(ownerId, connectionId);
    return this.db
      .prepare('SELECT * FROM connection_secrets WHERE connection_id = ?')
      .get(connectionId) as unknown as ConnectionSecretRow | undefined;
  }

  updateConnection(
    ownerId: string,
    connectionId: string,
    patch: Partial<{
      name: string;
      host: string;
      port: number;
      databaseName: string;
      username: string;
      status: ConnectionStatus;
      lastErrorCode: string | null;
      lastTestedAt: string | null;
    }>
  ): DbConnectionRow {
    const existing = this.getForOwner(ownerId, connectionId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE db_connections
         SET name = ?, host = ?, port = ?, database_name = ?, username = ?, status = ?, last_error_code = ?, last_tested_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ?`
      )
      .run(
        patch.name ?? existing.name,
        patch.host ?? existing.host,
        patch.port ?? existing.port,
        patch.databaseName ?? existing.database_name,
        patch.username ?? existing.username,
        patch.status ?? existing.status,
        patch.lastErrorCode !== undefined ? patch.lastErrorCode : existing.last_error_code,
        patch.lastTestedAt !== undefined ? patch.lastTestedAt : existing.last_tested_at,
        now,
        connectionId,
        ownerId
      );
    return this.getForOwner(ownerId, connectionId);
  }

  deleteForOwner(ownerId: string, connectionId: string): void {
    this.getForOwner(ownerId, connectionId);
    this.db.prepare('DELETE FROM db_connections WHERE id = ? AND owner_id = ?').run(connectionId, ownerId);
  }

  saveSchemaSnapshot(ownerId: string, connectionId: string, objects: SchemaObject[]): SchemaSnapshotRow {
    this.getForOwner(ownerId, connectionId);
    const latest = this.db
      .prepare('SELECT MAX(version) as max_ver FROM schema_snapshots WHERE connection_id = ?')
      .get(connectionId) as { max_ver: number | null };
    const nextVersion = (latest?.max_ver ?? 0) + 1;
    const objectsJson = JSON.stringify(objects);
    const checksum = crypto.createHash('sha256').update(objectsJson).digest('hex');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare('UPDATE schema_snapshots SET is_latest = 0 WHERE connection_id = ?')
        .run(connectionId);
      this.db
        .prepare(
          `INSERT INTO schema_snapshots (id, connection_id, version, captured_at, objects_json, object_count, checksum, is_latest)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(id, connectionId, nextVersion, now, objectsJson, objects.length, checksum);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.db
      .prepare('SELECT * FROM schema_snapshots WHERE id = ?')
      .get(id) as unknown as SchemaSnapshotRow;
  }

  getLatestSchemaSnapshot(ownerId: string, connectionId: string): SchemaSnapshotRow | null {
    this.getForOwner(ownerId, connectionId);
    const row = this.db
      .prepare(
        'SELECT * FROM schema_snapshots WHERE connection_id = ? AND is_latest = 1 ORDER BY version DESC LIMIT 1'
      )
      .get(connectionId) as unknown as SchemaSnapshotRow | undefined;
    return row ?? null;
  }
}
