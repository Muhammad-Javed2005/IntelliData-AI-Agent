import express, { type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { AppError } from '../core/errors.ts';
import { rateLimitMiddleware } from '../core/rateLimit.ts';
import { getAppDb } from '../db/database.ts';
import { ConnectionsService } from './connectionsService.ts';

const DbTypeSchema = z.enum(['postgresql', 'mysql', 'mssql', 'sqlite']);

export function createConnectionsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  const testLimiter = rateLimitMiddleware('conn_test', 20, 60_000);

  router.get('/', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      res.json({ connections: await svc.listConnections(req.user!.id) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/test', testLimiter, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          db_type: DbTypeSchema,
          host: z.string().optional(),
          port: z.coerce.number().int().optional(),
          database_name: z.string().optional(),
          username: z.string().optional(),
          password: z.string().optional(),
          sqlite_file_id: z.string().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message || 'Invalid connection test input.',
          statusCode: 400,
        });
      }
      const svc = new ConnectionsService(getAppDb());
      res.json(await svc.testUnsaved(req.user!.id, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.post('/sample-sqlite', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      res.status(201).json(await svc.provisionSampleSqliteConnection(req.user!.id));
    } catch (err) {
      next(err);
    }
  });

  router.post('/', testLimiter, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(80),
          db_type: DbTypeSchema,
          host: z.string().optional(),
          port: z.coerce.number().int().optional(),
          database_name: z.string().optional(),
          username: z.string().optional(),
          password: z.string().optional(),
          sqlite_file_id: z.string().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          field: parsed.error.issues[0]?.path.join('.') || undefined,
          message: parsed.error.issues[0]?.message || 'Invalid connection parameters.',
          statusCode: 400,
        });
      }
      const svc = new ConnectionsService(getAppDb());
      res.status(201).json(await svc.createConnection(req.user!.id, parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      res.json(await svc.getConnection(req.user!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(1).max(80).optional(),
          host: z.string().optional(),
          port: z.coerce.number().int().optional(),
          database_name: z.string().optional(),
          username: z.string().optional(),
          password: z.string().optional(),
          status: z.enum(['available', 'disabled']).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: 'Invalid update payload.',
          statusCode: 400,
        });
      }
      const svc = new ConnectionsService(getAppDb());
      res.json(await svc.updateConnection(req.user!.id, String(req.params.id), parsed.data));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      await svc.deleteConnection(req.user!.id, String(req.params.id));
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/test', testLimiter, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      res.json(await svc.testExistingConnection(req.user!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/schema-refresh', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      const snapshot = await svc.refreshSchema(req.user!.id, String(req.params.id));
      res.json({ snapshot });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/schema', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const svc = new ConnectionsService(getAppDb());
      const snapshot = await svc.getLatestSchema(req.user!.id, String(req.params.id));
      res.json({ snapshot });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
