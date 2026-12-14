import type { AppDbExecutor } from '../db/database.ts';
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

function normalizeFileRow(row: UploadedFileRow): UploadedFileRow {
  return { ...row, size_bytes: Number(row.size_bytes) };
}

function normalizeSessionRow(row: UploadSessionRow): UploadSessionRow {
  return { ...row, declared_size: Number(row.declared_size) };
}

export class FilesRepository extends OwnerScopedRepository {
  constructor(db: AppDbExecutor) {
    super(db);
  }

  async createUploadSession(params: {
    id: string;
    ownerId: string;
    targetName: string;
    declaredSize: number;
    contentType: string;
    chunkSize: number;
    totalParts: number;
    expiresAt: string;
  }): Promise<UploadSessionRow> {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO upload_sessions
       (id, owner_id, target_name, declared_size, content_type, chunk_size, total_parts, parts_json, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'open', ?, ?)`,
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

  async getUploadSessionForOwner(ownerId: string, sessionId: string): Promise<UploadSessionRow> {
    this.requireOwnerId(ownerId);
    const row = await this.db.get<UploadSessionRow>(
      'SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ?',
      sessionId,
      ownerId
    );
    return normalizeSessionRow(this.assertFound(row, 'Upload session'));
  }

  async updateSessionParts(ownerId: string, sessionId: string, parts: number[]): Promise<void> {
    await this.getUploadSessionForOwner(ownerId, sessionId);
    await this.db.run(
      'UPDATE upload_sessions SET parts_json = ? WHERE id = ? AND owner_id = ?',
      JSON.stringify(parts),
      sessionId,
      ownerId
    );
  }

  async updateSessionStatus(
    ownerId: string,
    sessionId: string,
    status: 'open' | 'completed' | 'failed' | 'expired'
  ): Promise<void> {
    await this.getUploadSessionForOwner(ownerId, sessionId);
    await this.db.run(
      'UPDATE upload_sessions SET status = ? WHERE id = ? AND owner_id = ?',
      status,
      sessionId,
      ownerId
    );
  }

  async createUploadedFile(params: {
    id: string;
    ownerId: string;
    originalName: string;
    storageKey: string;
    sizeBytes: number;
    contentType: string;
    fileExt: string;
    checksum: string;
    expiresAt: string;
  }): Promise<UploadedFileRow> {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO uploaded_files
       (id, owner_id, original_name, storage_key, size_bytes, content_type, file_ext, checksum, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`,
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

  async listFilesForOwner(ownerId: string): Promise<UploadedFileRow[]> {
    this.requireOwnerId(ownerId);
    const rows = await this.db.all<UploadedFileRow>(
      "SELECT * FROM uploaded_files WHERE owner_id = ? AND status = 'ready' ORDER BY created_at DESC",
      ownerId
    );
    return rows.map(normalizeFileRow);
  }

  async getFileForOwner(ownerId: string, fileId: string): Promise<UploadedFileRow> {
    this.requireOwnerId(ownerId);
    const row = await this.db.get<UploadedFileRow>(
      "SELECT * FROM uploaded_files WHERE id = ? AND owner_id = ? AND status = 'ready'",
      fileId,
      ownerId
    );
    return normalizeFileRow(this.assertFound(row, 'File'));
  }

  async markFileDeleted(ownerId: string, fileId: string): Promise<void> {
    await this.getFileForOwner(ownerId, fileId);
    await this.db.run(
      "UPDATE uploaded_files SET status = 'deleted' WHERE id = ? AND owner_id = ?",
      fileId,
      ownerId
    );
  }

  async createDataset(params: {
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
  }): Promise<DatasetRow> {
    this.requireOwnerId(params.ownerId);
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO datasets
       (id, owner_id, file_id, name, worksheet, available_worksheets_json, row_count, column_count, profile_json, warnings_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

  async listDatasetsForOwner(
    ownerId: string
  ): Promise<Array<DatasetRow & { file_ext: string; size_bytes: number; expires_at: string }>> {
    this.requireOwnerId(ownerId);
    const rows = await this.db.all<
      DatasetRow & { file_ext: string; size_bytes: number; expires_at: string }
    >(
      `SELECT d.*, f.file_ext, f.size_bytes, f.expires_at
       FROM datasets d
       JOIN uploaded_files f ON f.id = d.file_id
       WHERE d.owner_id = ? AND f.status = 'ready'
       ORDER BY d.created_at DESC`,
      ownerId
    );
    return rows.map((r) => ({ ...r, size_bytes: Number(r.size_bytes) }));
  }

  async getDatasetForOwner(
    ownerId: string,
    datasetId: string
  ): Promise<
    DatasetRow & {
      file_ext: string;
      size_bytes: number;
      expires_at: string;
      storage_key: string;
      original_name: string;
    }
  > {
    this.requireOwnerId(ownerId);
    const row = await this.db.get<
      DatasetRow & {
        file_ext: string;
        size_bytes: number;
        expires_at: string;
        storage_key: string;
        original_name: string;
      }
    >(
      `SELECT d.*, f.file_ext, f.size_bytes, f.expires_at, f.storage_key, f.original_name
       FROM datasets d
       JOIN uploaded_files f ON f.id = d.file_id
       WHERE d.id = ? AND d.owner_id = ? AND f.status = 'ready'`,
      datasetId,
      ownerId
    );
    const found = this.assertFound(row, 'Dataset');
    return { ...found, size_bytes: Number(found.size_bytes) };
  }

  async updateDatasetProfile(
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
  ): Promise<void> {
    await this.getDatasetForOwner(ownerId, datasetId);
    await this.db.run(
      `UPDATE datasets
       SET worksheet = ?, available_worksheets_json = ?, row_count = ?, column_count = ?, profile_json = ?, warnings_json = ?
       WHERE id = ? AND owner_id = ?`,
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
