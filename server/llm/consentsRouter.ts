import express from 'express';
import { z } from 'zod';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { getCorrelationId } from '../core/correlation.ts';
import { AppError } from '../core/errors.ts';
import { getAppDb } from '../db/database.ts';
import {
  AI_PROCESSING_SCOPE,
  CURRENT_POLICY_VERSION,
  ConsentsRepository,
} from './consentsRepo.ts';

const GrantConsentSchema = z.object({
  scope: z.string().min(1).max(64).default(AI_PROCESSING_SCOPE),
  policy_version: z.string().min(1).max(32).default(CURRENT_POLICY_VERSION),
  provider_scope: z.string().min(1).max(64).default('external_llm_providers'),
});

export function createConsentsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ConsentsRepository(getAppDb());
      const items = await repo.listByUser(req.user!.id);
      const activeAiConsent = await repo.getActiveConsent(req.user!.id, AI_PROCESSING_SCOPE);
      res.json({
        items,
        active_ai_consent: activeAiConsent,
        required_policy_version: CURRENT_POLICY_VERSION,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = GrantConsentSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid consent payload.',
          statusCode: 400,
        });
      }
      const repo = new ConsentsRepository(getAppDb());
      const record = await repo.grantConsent({
        userId: req.user!.id,
        scope: parsed.data.scope,
        policyVersion: parsed.data.policy_version,
        providerScope: parsed.data.provider_scope,
        correlationId: getCorrelationId(),
      });
      res.status(201).json({ consent: record });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:scope', async (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ConsentsRepository(getAppDb());
      const withdrawn = await repo.withdrawConsent(req.user!.id, req.params.scope);
      res.json({ withdrawn_count: withdrawn });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
