import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { resolveSafeStoragePath, verifyExpiringDownloadToken } from '../adapters/storage.ts';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { AppError } from '../core/errors.ts';
import { rateLimitMiddleware } from '../core/rateLimit.ts';
import { getAppDb } from '../db/database.ts';
import { FilesRepository } from './filesRepo.ts';
import { FilesService } from './filesService.ts';

export function createUploadsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);
  const uploadLimiter = rateLimitMiddleware('uploads', 60, 60_000);

  router.post('/', uploadLimiter, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          file_name: z.string().min(1).max(255),
          size_bytes: z.coerce.number().int().positive(),
          content_type: z.string().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message || 'Invalid upload session parameters.',
          statusCode: 400,
        });
      }
      const svc = new FilesService(getAppDb());
      res.status(201).json(await svc.createUploadSession(req.user!.id, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json(await svc.getUploadSessionStatus(req.user!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.put(
    '/:id/parts/:partNumber',
    express.raw({ type: () => true, limit: '10mb' }),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const partNumber = Number(req.params.partNumber);
        const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        const svc = new FilesService(getAppDb());
        res.json(await svc.uploadPart(req.user!.id, String(req.params.id), partNumber, body));
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/:id/complete', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json(await svc.completeUpload(req.user!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createFilesRouter(): express.Router {
  const router = express.Router();

  // Expiring HMAC-signed download route (FR-092)
  router.get('/download/:token', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const decoded = verifyExpiringDownloadToken(String(req.params.token));
      if (decoded.resourceType !== 'file') {
        throw new AppError({
          code: 'auth.token_invalid',
          message: 'Invalid file token.',
          statusCode: 403,
        });
      }
      const repo = new FilesRepository(getAppDb());
      const file = await repo.getFileForOwner(decoded.ownerId, decoded.resourceId);
      const fullPath = resolveSafeStoragePath(file.storage_key);
      if (!fs.existsSync(fullPath)) {
        throw new AppError({
          code: 'resource.not_found',
          message: 'File missing.',
          statusCode: 404,
        });
      }
      res.setHeader('Content-Disposition', `attachment; filename="${file.original_name}"`);
      res.sendFile(fullPath);
    } catch (err) {
      next(err);
    }
  });

  router.use(requireAuth, requireVerified);

  router.get('/', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json({ files: await svc.listFiles(req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/download-link', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json(await svc.createFileDownloadLink(req.user!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      await svc.deleteFile(req.user!.id, String(req.params.id));
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createDatasetsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  router.get('/', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json({ datasets: await svc.listDatasets(req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new FilesService(getAppDb());
      res.json({ dataset: await svc.getDataset(req.user!.id, String(req.params.id)) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/worksheet', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({ worksheet: z.string().min(1) }).safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          field: 'worksheet',
          message: 'Worksheet name is required.',
          statusCode: 400,
        });
      }
      const svc = new FilesService(getAppDb());
      res.json({
        dataset: await svc.selectWorksheet(req.user!.id, String(req.params.id), parsed.data.worksheet),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
