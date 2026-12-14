import express from 'express';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import {
  createExpiringDownloadToken,
  resolveSafeStoragePath,
  verifyExpiringDownloadToken,
} from '../adapters/storage.ts';
import { AppError } from '../core/errors.ts';
import { getAppDb } from '../db/database.ts';
import { coerceCsvValue, parseCsvLine } from '../files/profiler.ts';
import type { ResultArtifactRow } from '../sqlops/proposalsRepo.ts';

async function getArtifactForOwner(ownerId: string, artifactId: string): Promise<ResultArtifactRow> {
  const row = await getAppDb().get<ResultArtifactRow>(
    'SELECT * FROM result_artifacts WHERE id = ? AND owner_id = ?',
    artifactId,
    ownerId
  );
  if (!row) {
    throw new AppError({
      code: 'resource.not_found',
      message: 'Result artifact not found.',
      statusCode: 404,
    });
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw new AppError({
      code: 'resource.not_found',
      message: 'Result artifact has expired.',
      statusCode: 404,
    });
  }
  return {
    ...row,
    size_bytes: Number(row.size_bytes),
    row_count: Number(row.row_count),
    duration_ms: Number(row.duration_ms),
  };
}

async function readArtifactRows(artifact: ResultArtifactRow): Promise<Record<string, unknown>[]> {
  const fullPath = resolveSafeStoragePath(artifact.storage_key);
  if (!fs.existsSync(fullPath)) {
    return JSON.parse(artifact.preview_rows_json || '[]') as Record<string, unknown>[];
  }

  if (artifact.format === 'json') {
    return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, unknown>[];
  }

  if (artifact.format === 'csv') {
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];
    const headers = parseCsvLine(lines[0], ',');
    return lines.slice(1).map((line) => {
      const cells = parseCsvLine(line, ',');
      const obj: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        obj[h] = cells[idx] !== undefined ? coerceCsvValue(cells[idx]) : null;
      });
      return obj;
    });
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(fullPath);
  const sheet = wb.worksheets[0];
  if (!sheet) return [];
  const headers: string[] = [];
  const rows: Record<string, unknown>[] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
    if (headers.length === 0) {
      vals.forEach((v, idx) => headers.push(v ? String(v) : `column_${idx + 1}`));
      return;
    }
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? null;
    });
    rows.push(obj);
  });
  return rows;
}

export function createResultsRouter(): express.Router {
  const router = express.Router();

  router.get('/:id/download', async (req, res, next) => {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      if (!token) {
        throw new AppError({
          code: 'auth.token_invalid',
          message: 'Download token is required.',
          statusCode: 403,
        });
      }
      const verified = verifyExpiringDownloadToken(token);
      if (verified.resourceType !== 'artifact' || verified.resourceId !== req.params.id) {
        throw new AppError({
          code: 'auth.token_invalid',
          message: 'Download token does not match requested result.',
          statusCode: 403,
        });
      }

      const artifact = await getArtifactForOwner(verified.ownerId, req.params.id);
      const fullPath = resolveSafeStoragePath(artifact.storage_key);
      if (!fs.existsSync(fullPath)) {
        throw new AppError({
          code: 'resource.not_found',
          message: 'Artifact file no longer exists in storage.',
          statusCode: 404,
        });
      }

      const mime =
        artifact.format === 'csv'
          ? 'text/csv; charset=utf-8'
          : artifact.format === 'xlsx'
            ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            : 'application/json; charset=utf-8';

      res.setHeader('Content-Type', mime);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="intellidata_result_${artifact.id.slice(0, 8)}.${artifact.format}"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(fullPath).pipe(res);
    } catch (err) {
      next(err);
    }
  });

  router.use(requireAuth, requireVerified);

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const artifact = await getArtifactForOwner(req.user!.id, req.params.id);
      res.json({
        artifact: {
          id: artifact.id,
          task_id: artifact.task_id,
          format: artifact.format,
          columns: JSON.parse(artifact.columns_json || '[]'),
          preview_rows: JSON.parse(artifact.preview_rows_json || '[]'),
          size_bytes: artifact.size_bytes,
          row_count: artifact.row_count,
          duration_ms: artifact.duration_ms,
          expires_at: artifact.expires_at,
          created_at: artifact.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/rows', async (req: AuthenticatedRequest, res, next) => {
    try {
      const artifact = await getArtifactForOwner(req.user!.id, req.params.id);
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));
      const allRows = await readArtifactRows(artifact);
      res.json({
        columns: JSON.parse(artifact.columns_json || '[]'),
        rows: allRows.slice(offset, offset + limit),
        total_rows: allRows.length,
        offset,
        limit,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/download-link', async (req: AuthenticatedRequest, res, next) => {
    try {
      const artifact = await getArtifactForOwner(req.user!.id, req.params.id);
      const { token, expiresAt } = createExpiringDownloadToken({
        ownerId: req.user!.id,
        resourceType: 'artifact',
        resourceId: artifact.id,
        ttlSeconds: 300,
      });
      res.json({
        download_url: `/v1/results/${artifact.id}/download?token=${encodeURIComponent(token)}`,
        expires_at: expiresAt,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
