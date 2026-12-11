import type { DatabaseSync } from 'node:sqlite';
import { OwnerScopedRepository } from '../repositories/base.ts';

export interface UploadedFileRow {
  id: string;
  owner_id: string;
  original_name: string;
  storage_key: string;
  size_bytes: number;
  content_type: string;
  file_ext: string;
  checksum: string;
  status: 'ready' | 'expired' | 'deleted';
  expires_at: string;
  created_at: string;
}

export interface UploadSessionRow {
  id: string;
  owner_id: string;
  target_name: string;
  declared_size: number;
  content_type: string;
  chunk_size: number;
  total_parts: number;
  parts_json: string;
  status: 'open' | 'completed' | 'failed' | 'expired';
  expires_at: string;
  created_at: string;
}

export interface DatasetRow {
  id: string;
  owner_id: string;
  file_id: string;
  name: string;
  worksheet: string;
  available_worksheets_json: string;
  row_count: number;
  column_count: number;
  profile_json: string;
  warnings_json: string;
  created_at: string;
}

export class FilesRepository extends OwnerScopedRepository {
  constructor(db: DatabaseSync) {
    super(db);
  }

  createUploadSession(params: {
    id: string;
    ownerId: string;
    targetName: string;
    declaredSize: number;
    contentType: string;
    chunkSize: number;
    totalParts: number;
    expiresAt: string;
  }): UploadSessionRow {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO upload_sessions
         (id, owner_id, target_name, declared_size, content_type, chunk_size, total_parts, parts_json, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'open', ?, ?)`
      )
      .run(
        params.id,
        params.ownerId,
        params.targetName,
        params.declaredSize,
        params.contentType,
        params.chunkSize,
        params.totalParts,
        params.expiresAt,
        now
      );
    return this.getUploadSessionForOwner(params.ownerId, params.id);
  }

  getUploadSessionForOwner(ownerId: string, sessionId: string): UploadSessionRow {
    this.requireOwnerId(ownerId);
    const row = this.db
      .prepare('SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ?')
      .get(sessionId, ownerId) as unknown as UploadSessionRow | undefined;
    return this.assertFound(row, 'Upload session');
  }

  updateSessionParts(ownerId: string, sessionId: string, parts: number[]): void {
    this.getUploadSessionForOwner(ownerId, sessionId);
    this.db
      .prepare('UPDATE upload_sessions SET parts_json = ? WHERE id = ? AND owner_id = ?')
      .run(JSON.stringify(parts), sessionId, ownerId);
  }

  updateSessionStatus(
    ownerId: string,
    sessionId: string,
    status: 'open' | 'completed' | 'failed' | 'expired'
  ): void {
    this.getUploadSessionForOwner(ownerId, sessionId);
    this.db
      .prepare('UPDATE upload_sessions SET status = ? WHERE id = ? AND owner_id = ?')
      .run(status, sessionId, ownerId);
  }

  createUploadedFile(params: {
    id: string;
    ownerId: string;
    originalName: string;
    storageKey: string;
    sizeBytes: number;
    contentType: string;
    fileExt: string;
    checksum: string;
    expiresAt: string;
  }): UploadedFileRow {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO uploaded_files
         (id, owner_id, original_name, storage_key, size_bytes, content_type, file_ext, checksum, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`
      )
      .run(
        params.id,
        params.ownerId,
        params.originalName,
        params.storageKey,
        params.sizeBytes,
        params.contentType,
        params.fileExt,
        params.checksum,
        params.expiresAt,
        now
      );
    return this.getFileForOwner(params.ownerId, params.id);
  }

  listFilesForOwner(ownerId: string): UploadedFileRow[] {
    this.requireOwnerId(ownerId);
    return this.db
      .prepare("SELECT * FROM uploaded_files WHERE owner_id = ? AND status = 'ready' ORDER BY created_at DESC")
      .all(ownerId) as unknown as UploadedFileRow[];
  }

  getFileForOwner(ownerId: string, fileId: string): UploadedFileRow {
    this.requireOwnerId(ownerId);
    const row = this.db
      .prepare("SELECT * FROM uploaded_files WHERE id = ? AND owner_id = ? AND status = 'ready'")
      .get(fileId, ownerId) as unknown as UploadedFileRow | undefined;
    return this.assertFound(row, 'File');
  }

  markFileDeleted(ownerId: string, fileId: string): void {
    this.getFileForOwner(ownerId, fileId);
    this.db
      .prepare("UPDATE uploaded_files SET status = 'deleted' WHERE id = ? AND owner_id = ?")
      .run(fileId, ownerId);
  }

  createDataset(params: {
    id: string;
    ownerId: string;
    fileId: string;
    name: string;
    worksheet: string;
    availableWorksheets: string[];
    rowCount: number;
    columnCount: number;
    profileJson: string;
    warningsJson: string;
  }): DatasetRow {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO datasets
         (id, owner_id, file_id, name, worksheet, available_worksheets_json, row_count, column_count, profile_json, warnings_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.ownerId,
        params.fileId,
        params.name,
        params.worksheet,
        JSON.stringify(params.availableWorksheets),
        params.rowCount,
        params.columnCount,
        params.profileJson,
        params.warningsJson,
        now
      );
    return this.getDatasetForOwner(params.ownerId, params.id);
  }

  listDatasetsForOwner(ownerId: string): Array<DatasetRow & { file_ext: string; size_bytes: number; expires_at: string }> {
    this.requireOwnerId(ownerId);
    return this.db
      .prepare(
        `SELECT d.*, f.file_ext, f.size_bytes, f.expires_at
         FROM datasets d
         JOIN uploaded_files f ON f.id = d.file_id
         WHERE d.owner_id = ? AND f.status = 'ready'
         ORDER BY d.created_at DESC`
      )
      .all(ownerId) as unknown as Array<DatasetRow & { file_ext: string; size_bytes: number; expires_at: string }>;
  }

  getDatasetForOwner(
    ownerId: string,
    datasetId: string
  ): DatasetRow & { file_ext: string; size_bytes: number; expires_at: string; storage_key: string; original_name: string } {
    this.requireOwnerId(ownerId);
    const row = this.db
      .prepare(
        `SELECT d.*, f.file_ext, f.size_bytes, f.expires_at, f.storage_key, f.original_name
         FROM datasets d
         JOIN uploaded_files f ON f.id = d.file_id
         WHERE d.id = ? AND d.owner_id = ? AND f.status = 'ready'`
      )
      .get(datasetId, ownerId) as unknown as
      | (DatasetRow & {
          file_ext: string;
          size_bytes: number;
          expires_at: string;
          storage_key: string;
          original_name: string;
        })
      | undefined;
    return this.assertFound(row, 'Dataset');
  }

  updateDatasetProfile(
    ownerId: string,
    datasetId: string,
    params: {
      worksheet: string;
      availableWorksheets: string[];
      rowCount: number;
      columnCount: number;
      profileJson: string;
      warningsJson: string;
    }
  ): void {
    this.getDatasetForOwner(ownerId, datasetId);
    this.db
      .prepare(
        `UPDATE datasets
         SET worksheet = ?, available_worksheets_json = ?, row_count = ?, column_count = ?, profile_json = ?, warnings_json = ?
         WHERE id = ? AND owner_id = ?`
      )
      .run(
        params.worksheet,
        JSON.stringify(params.availableWorksheets),
        params.rowCount,
        params.columnCount,
        params.profileJson,
        params.warningsJson,
        datasetId,
        ownerId
      );
  }
}
