import express from 'express';
import { z } from 'zod';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { AppError } from '../core/errors.ts';
import { getAppDb } from '../db/database.ts';
import { ProposalsRepository } from './proposalsRepo.ts';
import { SqlExecutor } from './sqlExecutor.ts';

const ConfirmSchema = z.object({
  sql_hash: z.string().min(16),
});

export function createProposalsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ProposalsRepository(getAppDb());
      const p = await repo.getForOwner(req.user!.id, req.params.id);
      res.json({
        proposal: {
          id: p.id,
          task_id: p.task_id,
          connection_id: p.connection_id,
          dialect: p.dialect,
          sql_text: p.sql_text,
          sql_hash: p.sql_hash,
          statement_type: p.statement_type,
          target_objects: JSON.parse(p.target_objects_json),
          explanation: p.explanation,
          estimated_rows: p.estimated_rows,
          risk_level: p.risk_level,
          snapshot_version: p.snapshot_version,
          expires_at: p.expires_at,
          status: p.status,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/confirm', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = ConfirmSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          field: 'sql_hash',
          message: 'sql_hash is required to confirm execution.',
          statusCode: 400,
        });
      }
      const executor = new SqlExecutor(getAppDb());
      const result = await executor.confirmWriteProposal({
        ownerId: req.user!.id,
        proposalId: req.params.id,
        sqlHash: parsed.data.sql_hash,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/reject', async (req: AuthenticatedRequest, res, next) => {
    try {
      const executor = new SqlExecutor(getAppDb());
      const proposal = await executor.rejectWriteProposal(req.user!.id, req.params.id);
      res.json({ proposal });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
