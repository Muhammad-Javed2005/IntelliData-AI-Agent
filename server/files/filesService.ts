import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  buildOwnerFileKey,
  createExpiringDownloadToken,
  deleteObject,
  resolveSafeStoragePath,
} from '../adapters/storage.ts';
import { AuditRepository } from '../audit/auditRepo.ts';
import { AppError } from '../core/errors.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import { FilesRepository } from './filesRepo.ts';
import { profileCsvFile, profileJsonFile, profileXlsxFile } from './profiler.ts';

const ALLOWED_EXTENSIONS = new Set(['.csv', '.json', '.xlsx', '.db', '.sqlite']);

export class FilesService {
  private readonly db: DatabaseSync;
  private readonly repo: FilesRepository;
  private readonly audit: AuditRepository;
  private readonly settingsRepo: PlatformSettingsRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.repo = new FilesRepository(db);
    this.audit = new AuditRepository(db);
    this.settingsRepo = new PlatformSettingsRepository(db);
  }

  private getChunkKey(ownerId: string, sessionId: string, partNumber: number): string {
    return `tenant/${ownerId}/chunks/${sessionId}/part_${partNumber}`;
  }

  private cleanupSessionChunks(ownerId: string, sessionId: string, parts: number[]): void {
    for (const part of parts) {
      try {
        deleteObject(this.getChunkKey(ownerId, sessionId, part));
      } catch {
        // Ignore missing chunk cleanup
      }
    }
  }

  createUploadSession(
    ownerId: string,
    input: { file_name: string; size_bytes: number; content_type?: string }
  ) {
    const safeBase = path.basename(input.file_name || '').trim();
    const ext = path.extname(safeBase).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new AppError({
        code: 'file.unsupported_format',
        field: 'file_name',
        message: 'Unsupported file format. Accepted formats: CSV, JSON, XLSX, and SQLite (.db/.sqlite).',
        statusCode: 400,
      });
    }

    const maxBytes = this.settingsRepo.get<number>('max_upload_bytes', 104857600);
    if (!Number.isFinite(input.size_bytes) || input.size_bytes <= 0) {
      throw new AppError({
        code: 'validation.invalid_field',
        field: 'size_bytes',
        message: 'File cannot be empty.',
        statusCode: 400,
      });
    }
    if (input.size_bytes > maxBytes) {
      throw new AppError({
        code: 'file.too_large',
        field: 'size_bytes',
        message: `File exceeds the configured maximum upload size (${Math.round(maxBytes / (1024 * 1024))} MB).`,
        statusCode: 413,
      });
    }

    const chunkSize = this.settingsRepo.get<number>('chunk_size_bytes', 2097152);
    const totalParts = Math.max(1, Math.ceil(input.size_bytes / chunkSize));
    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const session = this.repo.createUploadSession({
      id: sessionId,
      ownerId,
      targetName: safeBase,
      declaredSize: input.size_bytes,
      contentType: input.content_type || 'application/octet-stream',
      chunkSize,
      totalParts,
      expiresAt,
    });

    return {
      session_id: session.id,
      chunk_size: session.chunk_size,
      total_parts: session.total_parts,
      uploaded_parts: [] as number[],
      expires_at: session.expires_at,
    };
  }

  getUploadSessionStatus(ownerId: string, sessionId: string) {
    const session = this.repo.getUploadSessionForOwner(ownerId, sessionId);
    return {
      session_id: session.id,
      status: session.status,
      chunk_size: session.chunk_size,
      total_parts: session.total_parts,
      uploaded_parts: JSON.parse(session.parts_json) as number[],
      expires_at: session.expires_at,
    };
  }

  uploadPart(ownerId: string, sessionId: string, partNumber: number, chunkBuffer: Buffer) {
    const session = this.repo.getUploadSessionForOwner(ownerId, sessionId);
    if (session.status !== 'open') {
      throw new AppError({
        code: 'validation.invalid_field',
        message: `Upload session is ${session.status}.`,
        statusCode: 400,
      });
    }
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > session.total_parts) {
      throw new AppError({
        code: 'validation.invalid_field',
        message: `Part number must be between 1 and ${session.total_parts}.`,
        statusCode: 400,
      });
    }
    if (chunkBuffer.length === 0 || chunkBuffer.length > session.chunk_size + 1024) {
      throw new AppError({
        code: 'file.too_large',
        message: 'Chunk size exceeds configured limit.',
        statusCode: 413,
      });
    }

    const chunkKey = this.getChunkKey(ownerId, sessionId, partNumber);
    const chunkPath = resolveSafeStoragePath(chunkKey);
    fs.mkdirSync(path.dirname(chunkPath), { recursive: true });
    fs.writeFileSync(chunkPath, chunkBuffer);

    const existingParts = new Set<number>(JSON.parse(session.parts_json) as number[]);
    existingParts.add(partNumber);
    const sorted = Array.from(existingParts).sort((a, b) => a - b);
    this.repo.updateSessionParts(ownerId, sessionId, sorted);

    return {
      session_id: sessionId,
      part_number: partNumber,
      uploaded_parts: sorted,
    };
  }

  async completeUpload(ownerId: string, sessionId: string) {
    const session = this.repo.getUploadSessionForOwner(ownerId, sessionId);
    if (session.status !== 'open') {
      throw new AppError({
        code: 'validation.invalid_field',
        message: `Upload session is already ${session.status}.`,
        statusCode: 400,
      });
    }

    const parts = (JSON.parse(session.parts_json) as number[]).sort((a, b) => a - b);
    if (parts.length !== session.total_parts) {
      throw new AppError({
        code: 'validation.invalid_field',
        message: `Missing upload parts (${parts.length}/${session.total_parts} received).`,
        statusCode: 400,
      });
    }

    const fileId = crypto.randomUUID();
    const ext = path.extname(session.target_name).toLowerCase();
    const storageKey = buildOwnerFileKey(ownerId, fileId, session.target_name);
    const destPath = resolveSafeStoragePath(storageKey);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });

    const hash = crypto.createHash('sha256');
    let actualSize = 0;

    try {
      const writeFd = fs.openSync(destPath, 'w');
      try {
        for (const p of parts) {
          const chunkPath = resolveSafeStoragePath(this.getChunkKey(ownerId, sessionId, p));
          const chunk = fs.readFileSync(chunkPath);
          hash.update(chunk);
          fs.writeSync(writeFd, chunk);
          actualSize += chunk.length;
        }
      } finally {
        fs.closeSync(writeFd);
      }

      const maxBytes = this.settingsRepo.get<number>('max_upload_bytes', 104857600);
      if (actualSize > maxBytes || actualSize === 0) {
        throw new AppError({
          code: 'file.too_large',
          message: 'Assembled file size is invalid or exceeds limit.',
          statusCode: 413,
        });
      }

      // Profile & structural validation (FR-027, FR-030, ER-012)
      let profiled = null;
      if (ext === '.csv') {
        profiled = await profileCsvFile(destPath);
      } else if (ext === '.json') {
        profiled = await profileJsonFile(destPath);
      } else if (ext === '.xlsx') {
        profiled = await profileXlsxFile(destPath);
      } else if (ext === '.db' || ext === '.sqlite') {
        const fd = fs.openSync(destPath, 'r');
        const magic = Buffer.alloc(16);
        fs.readSync(fd, magic, 0, 16, 0);
        fs.closeSync(fd);
        if (!magic.toString('utf8').startsWith('SQLite format 3')) {
          throw new AppError({
            code: 'file.malformed',
            message: 'File does not contain a valid SQLite 3 database header.',
            statusCode: 400,
          });
        }
      }

      const retentionDays = this.settingsRepo.get<number>('retention_days_files', 30);
      const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000).toISOString();

      const fileRow = this.repo.createUploadedFile({
        id: fileId,
        ownerId,
        originalName: session.target_name,
        storageKey,
        sizeBytes: actualSize,
        contentType: session.content_type,
        fileExt: ext,
        checksum: hash.digest('hex'),
        expiresAt,
      });

      let dataset = null;
      if (profiled) {
        const dsId = crypto.randomUUID();
        const dsRow = this.repo.createDataset({
          id: dsId,
          ownerId,
          fileId: fileRow.id,
          name: session.target_name.replace(/\.[^.]+$/, ''),
          worksheet: profiled.worksheet,
          availableWorksheets: profiled.availableWorksheets,
          rowCount: profiled.rowCount,
          columnCount: profiled.columnCount,
          profileJson: JSON.stringify(profiled.profile),
          warningsJson: JSON.stringify(profiled.warnings),
        });
        dataset = this.serializeDataset(dsRow, fileRow.file_ext, fileRow.size_bytes, fileRow.expires_at, true);
      }

      this.repo.updateSessionStatus(ownerId, sessionId, 'completed');
      this.cleanupSessionChunks(ownerId, sessionId, parts);

      this.audit.record({
        actorId: ownerId,
        action: 'file.upload_complete',
        resourceType: 'uploaded_file',
        resourceId: fileRow.id,
        outcome: 'success',
        metadata: { ext, size_bytes: actualSize },
      });

      return { file: fileRow, dataset };
    } catch (err) {
      // ER-012: reject assembled object and remove/expire chunks on failure
      try {
        deleteObject(storageKey);
      } catch {
        // Ignore cleanup failure
      }
      this.cleanupSessionChunks(ownerId, sessionId, parts);
      this.repo.updateSessionStatus(ownerId, sessionId, 'failed');
      throw err;
    }
  }

  serializeDataset(
    row: {
      id: string;
      file_id: string;
      name: string;
      worksheet: string;
      available_worksheets_json: string;
      row_count: number;
      column_count: number;
      profile_json: string;
      warnings_json: string;
      created_at: string;
    },
    fileExt: string,
    sizeBytes: number,
    expiresAt: string,
    includeProfile = false
  ) {
    return {
      id: row.id,
      file_id: row.file_id,
      name: row.name,
      file_ext: fileExt,
      size_bytes: sizeBytes,
      worksheet: row.worksheet,
      available_worksheets: JSON.parse(row.available_worksheets_json) as string[],
      row_count: row.row_count,
      column_count: row.column_count,
      warnings: JSON.parse(row.warnings_json) as string[],
      expires_at: expiresAt,
      created_at: row.created_at,
      ...(includeProfile ? { profile: JSON.parse(row.profile_json) } : {}),
    };
  }

  listFiles(ownerId: string) {
    return this.repo.listFilesForOwner(ownerId);
  }

  listDatasets(ownerId: string) {
    return this.repo
      .listDatasetsForOwner(ownerId)
      .map((d) => this.serializeDataset(d, d.file_ext, d.size_bytes, d.expires_at, false));
  }

  getDataset(ownerId: string, datasetId: string) {
    const d = this.repo.getDatasetForOwner(ownerId, datasetId);
    return this.serializeDataset(d, d.file_ext, d.size_bytes, d.expires_at, true);
  }

  async selectWorksheet(ownerId: string, datasetId: string, worksheet: string) {
    const d = this.repo.getDatasetForOwner(ownerId, datasetId);
    if (d.file_ext !== '.xlsx') {
      throw new AppError({
        code: 'validation.invalid_field',
        message: 'Worksheet selection applies only to Excel (.xlsx) datasets.',
        statusCode: 400,
      });
    }
    const available = JSON.parse(d.available_worksheets_json) as string[];
    if (!available.includes(worksheet)) {
      throw new AppError({
        code: 'validation.invalid_field',
        field: 'worksheet',
        message: `Worksheet "${worksheet}" does not exist in workbook.`,
        statusCode: 400,
      });
    }
    const filePath = resolveSafeStoragePath(d.storage_key);
    const profiled = await profileXlsxFile(filePath, worksheet);
    this.repo.updateDatasetProfile(ownerId, datasetId, {
      worksheet: profiled.worksheet,
      availableWorksheets: profiled.availableWorksheets,
      rowCount: profiled.rowCount,
      columnCount: profiled.columnCount,
      profileJson: JSON.stringify(profiled.profile),
      warningsJson: JSON.stringify(profiled.warnings),
    });
    return this.getDataset(ownerId, datasetId);
  }

  createFileDownloadLink(ownerId: string, fileId: string) {
    const file = this.repo.getFileForOwner(ownerId, fileId);
    const { token, expiresAt } = createExpiringDownloadToken({
      ownerId,
      resourceType: 'file',
      resourceId: file.id,
      ttlSeconds: 300,
    });
    return {
      download_url: `/v1/files/download/${token}`,
      expires_at: expiresAt,
    };
  }

  deleteFile(ownerId: string, fileId: string): void {
    const file = this.repo.getFileForOwner(ownerId, fileId);
    deleteObject(file.storage_key);
    this.repo.markFileDeleted(ownerId, file.id);
    this.audit.record({
      actorId: ownerId,
      action: 'file.delete',
      resourceType: 'uploaded_file',
      resourceId: file.id,
      outcome: 'success',
    });
  }

  expireStaleFiles(): number {
    const now = new Date().toISOString();
    const expired = this.db
      .prepare("SELECT id, owner_id, storage_key FROM uploaded_files WHERE status = 'ready' AND expires_at <= ?")
      .all(now) as Array<{ id: string; owner_id: string; storage_key: string }>;

    for (const f of expired) {
      try {
        deleteObject(f.storage_key);
      } catch {
        // Ignore missing object
      }
      this.db
        .prepare("UPDATE uploaded_files SET status = 'expired' WHERE id = ?")
        .run(f.id);
      this.audit.record({
        actorId: f.owner_id,
        action: 'file.retention_expired',
        resourceType: 'uploaded_file',
        resourceId: f.id,
        outcome: 'success',
      });
    }
    return expired.length;
  }
}
