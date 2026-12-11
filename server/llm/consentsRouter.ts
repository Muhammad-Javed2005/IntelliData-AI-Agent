import express from 'express';
import { z } from 'zod';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.js';
import { getCorrelationId } from '../core/correlation.js';
import { AppError } from '../core/errors.js';
import { getAppDb } from '../db/database.js';
import {
  AI_PROCESSING_SCOPE,
  CURRENT_POLICY_VERSION,
  ConsentsRepository,
} from './consentsRepo.js';

const GrantConsentSchema = z.object({
  scope: z.string().min(1).max(64).default(AI_PROCESSING_SCOPE),
  policy_version: z.string().min(1).max(32).default(CURRENT_POLICY_VERSION),
  provider_scope: z.string().min(1).max(64).default('external_llm_providers'),
});

export function createConsentsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  router.get('/', (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ConsentsRepository(getAppDb());
      const items = repo.listByUser(req.user!.id);
      const activeAiConsent = repo.getActiveConsent(req.user!.id, AI_PROCESSING_SCOPE);
      res.json({
        items,
        active_ai_consent: activeAiConsent,
        required_policy_version: CURRENT_POLICY_VERSION,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req: AuthenticatedRequest, res, next) => {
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
      const record = repo.grantConsent({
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

  router.delete('/:scope', (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ConsentsRepository(getAppDb());
      const withdrawn = repo.withdrawConsent(req.user!.id, req.params.scope);
      res.json({ withdrawn_count: withdrawn });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
