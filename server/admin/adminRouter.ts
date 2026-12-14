import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { AuditRepository } from '../audit/auditRepo.ts';
import { AuthRepository } from '../auth/authRepo.ts';
import {
  requireAdmin,
  requireAuth,
  requireVerified,
  type AuthenticatedRequest,
} from '../auth/middleware.ts';
import { rewrapAllConnectionSecrets } from '../connections/cryptoEnvelope.ts';
import { getSettings } from '../core/config.ts';
import { AppError } from '../core/errors.ts';
import { getOperationalMetrics } from '../core/metrics.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import { getAppDb } from '../db/database.ts';
import { sweepExpiredResources } from '../files/retention.ts';
import { LlmRegistryRepository } from '../llm/llmRegistryRepo.ts';

const UserStatusSchema = z.object({
  status: z.enum(['active', 'suspended', 'deactivated']),
});

const PatchSettingsSchema = z.object({
  sql_writes: z.boolean().optional(),
  generated_code_etl: z.boolean().optional(),
  sse_enabled: z.boolean().optional(),
  default_row_limit: z.number().int().min(10).max(5000).optional(),
  max_row_limit: z.number().int().min(100).max(50000).optional(),
  max_export_rows: z.number().int().min(100).max(500000).optional(),
  max_upload_bytes: z.number().int().min(1024).max(524288000).optional(),
  max_concurrent_tasks_per_user: z.number().int().min(1).max(20).optional(),
  global_queue_limit: z.number().int().min(5).max(500).optional(),
  proposal_ttl_seconds: z.number().int().min(60).max(3600).optional(),
  retention_days_files: z.number().int().min(1).max(365).optional(),
  retention_days_artifacts: z.number().int().min(1).max(365).optional(),
  etl_memory_row_cap: z.number().int().min(1000).max(1000000).optional(),
});

const AllowlistCreateSchema = z.object({
  host_pattern: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .refine((v) => !/[:/\s@?#\\]/.test(v), 'Provide a clean hostname or wildcard pattern (e.g. *.internal.corp).'),
  reason: z.string().trim().min(3).max(400),
});

const PatchProviderSchema = z.object({
  enabled: z.boolean(),
});

const PatchModelSchema = z.object({
  enabled: z.boolean().optional(),
  is_default: z.boolean().optional(),
  timeout_ms: z.number().int().min(2000).max(120000).optional(),
});

const RotateKekSchema = z.object({
  old_kek_secret: z.string().min(16).optional(),
});

export function createAdminRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified, requireAdmin);

  router.get('/overview', async (_req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const settings = getSettings();
      res.json({
        metrics: await getOperationalMetrics(db),
        security: {
          active_kek_id: settings.keyEncryptionKeyId,
          active_jwt_key_id: settings.jwtKeyId,
          previous_kek_configured: Boolean(settings.previousKeyEncryptionSecret),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/users', async (req: AuthenticatedRequest, res, next) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100) || 100));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
      const repo = new AuthRepository(getAppDb());
      const users = (await repo.listUsers(limit, offset)).map((u) => ({
        id: u.id,
        email: u.email_normalized,
        display_name: u.display_name,
        role: u.role,
        status: u.status,
        email_verified: Boolean(u.email_verified_at),
        email_verified_at: u.email_verified_at,
        created_at: u.created_at,
        updated_at: u.updated_at,
      }));
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/users/:id/status', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = UserStatusSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid status.',
          statusCode: 400,
        });
      }

      if (req.params.id === req.user!.id && parsed.data.status !== 'active') {
        throw new AppError({
          code: 'auth.forbidden',
          message: 'Administrators cannot suspend or deactivate their own active account.',
          statusCode: 409,
        });
      }

      const db = getAppDb();
      const authRepo = new AuthRepository(db);
      const target = await authRepo.findUserById(req.params.id);
      if (!target) {
        throw new AppError({
          code: 'resource.not_found',
          message: 'User not found.',
          statusCode: 404,
        });
      }

      const updated = (await authRepo.updateUserStatus(target.id, parsed.data.status))!;
      if (parsed.data.status !== 'active') {
        await authRepo.revokeAllRefreshTokensForUser(target.id);
      }

      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.user.status_updated',
        resourceType: 'user',
        resourceId: target.id,
        outcome: 'success',
        metadata: { previous_status: target.status, new_status: parsed.data.status },
      });

      res.json({
        user: {
          id: updated.id,
          email: updated.email_normalized,
          display_name: updated.display_name,
          role: updated.role,
          status: updated.status,
          email_verified: Boolean(updated.email_verified_at),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/settings', async (_req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new PlatformSettingsRepository(getAppDb());
      res.json({ settings: await repo.getAll() });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/settings', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PatchSettingsSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid platform settings payload.',
          statusCode: 400,
        });
      }

      if (parsed.data.generated_code_etl === true) {
        throw new AppError({
          code: 'auth.forbidden',
          field: 'generated_code_etl',
          message: 'Arbitrary generated code ETL execution is strictly prohibited.',
          statusCode: 403,
        });
      }

      const db = getAppDb();
      const repo = new PlatformSettingsRepository(db);
      const updatedKeys: string[] = [];
      for (const [key, val] of Object.entries(parsed.data)) {
        if (val !== undefined) {
          await repo.set(key, val, req.user!.id);
          updatedKeys.push(key);
        }
      }

      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.settings.updated',
        resourceType: 'platform_settings',
        outcome: 'success',
        metadata: { keys: updatedKeys, values: parsed.data },
      });

      res.json({ settings: await repo.getAll() });
    } catch (err) {
      next(err);
    }
  });

  router.get('/llm', async (_req: AuthenticatedRequest, res, next) => {
    try {
      const reg = new LlmRegistryRepository(getAppDb());
      res.json({
        providers: await reg.listProviders(),
        models: (await reg.listModels()).map((m) => ({
          ...m,
          task_classes: JSON.parse(m.task_classes_json || '[]'),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/llm/providers/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PatchProviderSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: 'enabled boolean is required.',
          statusCode: 400,
        });
      }
      const db = getAppDb();
      const reg = new LlmRegistryRepository(db);
      const exists = (await reg.listProviders()).find((p) => p.id === req.params.id);
      if (!exists) {
        throw new AppError({ code: 'resource.not_found', message: 'LLM provider not found.', statusCode: 404 });
      }
      await reg.updateProviderEnabled(req.params.id, parsed.data.enabled);
      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.llm_provider.updated',
        resourceType: 'llm_provider',
        resourceId: req.params.id,
        outcome: 'success',
        metadata: parsed.data,
      });
      res.json({ providers: await reg.listProviders() });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/llm/models/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PatchModelSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid model update.',
          statusCode: 400,
        });
      }
      const db = getAppDb();
      const reg = new LlmRegistryRepository(db);
      const exists = (await reg.listModels()).find((m) => m.id === req.params.id);
      if (!exists) {
        throw new AppError({ code: 'resource.not_found', message: 'LLM model not found.', statusCode: 404 });
      }
      await reg.updateModel(req.params.id, {
        enabled: parsed.data.enabled,
        isDefault: parsed.data.is_default,
        timeoutMs: parsed.data.timeout_ms,
      });
      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.llm_model.updated',
        resourceType: 'llm_model',
        resourceId: req.params.id,
        outcome: 'success',
        metadata: parsed.data,
      });
      res.json({
        models: (await reg.listModels()).map((m) => ({
          ...m,
          task_classes: JSON.parse(m.task_classes_json || '[]'),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/allowlist', async (_req: AuthenticatedRequest, res, next) => {
    try {
      const rows = await getAppDb().all(
        'SELECT * FROM destination_allowlist ORDER BY created_at DESC'
      );
      res.json({ entries: rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/allowlist', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = AllowlistCreateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid allowlist pattern.',
          statusCode: 400,
        });
      }

      const db = getAppDb();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await db.run(
        'INSERT INTO destination_allowlist (id, host_pattern, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        id,
        parsed.data.host_pattern,
        parsed.data.reason,
        req.user!.id,
        now
      );

      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.allowlist.added',
        resourceType: 'destination_allowlist',
        resourceId: id,
        outcome: 'success',
        metadata: { host_pattern: parsed.data.host_pattern },
      });

      const entry = await db.get('SELECT * FROM destination_allowlist WHERE id = ?', id);
      res.status(201).json({ entry });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/allowlist/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const existing = await db.get(
        'SELECT * FROM destination_allowlist WHERE id = ?',
        req.params.id
      );
      if (!existing) {
        throw new AppError({ code: 'resource.not_found', message: 'Allowlist entry not found.', statusCode: 404 });
      }
      await db.run('DELETE FROM destination_allowlist WHERE id = ?', req.params.id);
      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.allowlist.removed',
        resourceType: 'destination_allowlist',
        resourceId: req.params.id,
        outcome: 'success',
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.post('/security/rotate-dek-kek', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = RotateKekSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid key rotation parameters.',
          statusCode: 400,
        });
      }
      const db = getAppDb();
      const summary = await rewrapAllConnectionSecrets(db, parsed.data.old_kek_secret);
      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.security.kek_rotated',
        resourceType: 'connection_secrets',
        outcome: 'success',
        metadata: summary,
      });
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  router.post('/maintenance/sweep', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const summary = await sweepExpiredResources(db);
      await new AuditRepository(db).record({
        actorId: req.user!.id,
        action: 'admin.maintenance.sweep',
        resourceType: 'system',
        outcome: 'success',
        metadata: summary as unknown as Record<string, unknown>,
      });
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  router.get('/audit-events', async (req: AuthenticatedRequest, res, next) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100) || 100));
      const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
      const events = (await new AuditRepository(getAppDb()).listRecent(limit, offset)).map((e) => ({
        ...e,
        metadata: JSON.parse(e.metadata_json || '{}'),
      }));
      res.json({ events });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
