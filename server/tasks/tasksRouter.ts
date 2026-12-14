import express from 'express';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { AppError } from '../core/errors.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import { getAppDb } from '../db/database.ts';
import type { TaskRow } from './tasksRepo.ts';
import { subscribeToTaskEvents, TasksService } from './tasksService.ts';

function serializeTask(task: TaskRow) {
  return {
    id: task.id,
    chat_id: task.chat_id,
    type: task.type,
    status: task.status,
    queue: task.queue,
    progress_pct: task.progress_pct,
    summary: task.summary,
    started_at: task.started_at,
    finished_at: task.finished_at,
    error_code: task.error_code,
    error_message: task.error_message,
    cancel_requested_at: task.cancel_requested_at,
    correlation_id: task.correlation_id,
    created_at: task.created_at,
    updated_at: task.updated_at,
  };
}

export function createTasksRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const service = new TasksService(db);
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const type = typeof req.query.type === 'string' ? req.query.type : undefined;
      const chatId = typeof req.query.chat_id === 'string' ? req.query.chat_id : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const offset = req.query.offset ? Number(req.query.offset) : 0;

      const result = await service.listTasks(req.user!.id, { status, type, chatId, limit, offset });
      res.json({
        items: result.items.map(serializeTask),
        total: result.total,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const service = new TasksService(db);
      const details = await service.getTaskDetails(req.params.id, req.user!.id);

      const serializedProposal = details.proposal
        ? {
            id: details.proposal.id,
            task_id: details.proposal.task_id,
            connection_id: details.proposal.connection_id,
            dialect: details.proposal.dialect,
            sql_text: details.proposal.sql_text,
            sql_hash: details.proposal.sql_hash,
            statement_type: details.proposal.statement_type,
            target_objects: JSON.parse(String(details.proposal.target_objects_json || '[]')),
            explanation: details.proposal.explanation,
            estimated_rows: details.proposal.estimated_rows,
            risk_level: details.proposal.risk_level,
            snapshot_version: details.proposal.snapshot_version,
            expires_at: details.proposal.expires_at,
            status: details.proposal.status,
          }
        : null;

      const serializedArtifact = details.artifact
        ? {
            id: details.artifact.id,
            task_id: details.artifact.task_id,
            format: details.artifact.format,
            columns: JSON.parse(String(details.artifact.columns_json || '[]')),
            preview_rows: JSON.parse(String(details.artifact.preview_rows_json || '[]')),
            size_bytes: Number(details.artifact.size_bytes),
            row_count: Number(details.artifact.row_count),
            duration_ms: Number(details.artifact.duration_ms),
            expires_at: details.artifact.expires_at,
            created_at: details.artifact.created_at,
          }
        : null;

      const serializedEtlPlan = details.etl_plan
        ? {
            id: details.etl_plan.id,
            task_id: details.etl_plan.task_id,
            input_dataset_ids: JSON.parse(String(details.etl_plan.input_dataset_ids_json || '[]')),
            plan: JSON.parse(String(details.etl_plan.plan_json || '{}')),
            plan_hash: details.etl_plan.plan_hash,
            status: details.etl_plan.status,
          }
        : null;

      res.json({
        ...serializeTask(details.task),
        events: details.events.map((e) => ({
          id: e.id,
          from_status: e.from_status,
          to_status: e.to_status,
          detail: JSON.parse(e.detail_json || '{}'),
          created_at: e.created_at,
        })),
        proposal: serializedProposal,
        artifact: serializedArtifact,
        etl_plan: serializedEtlPlan,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/cancel', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const service = new TasksService(db);
      const task = await service.cancelTask(req.params.id, req.user!.id);
      res.json({ task: serializeTask(task) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/events', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const settingsRepo = new PlatformSettingsRepository(db);
      if (!(await settingsRepo.get<boolean>('sse_enabled', true))) {
        throw new AppError({
          code: 'queue.unavailable',
          message: 'SSE event streaming is currently disabled; please use polling.',
          statusCode: 503,
          retryable: true,
        });
      }

      const service = new TasksService(db);
      const details = await service.getTaskDetails(req.params.id, req.user!.id);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const writeEvent = (eventName: string, data: unknown) => {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      writeEvent('snapshot', {
        task: serializeTask(details.task),
        events: details.events.map((e) => ({
          id: e.id,
          from_status: e.from_status,
          to_status: e.to_status,
          detail: JSON.parse(e.detail_json || '{}'),
          created_at: e.created_at,
        })),
      });

      const terminal = ['succeeded', 'failed', 'cancelled', 'expired'].includes(details.task.status);
      if (terminal) {
        res.end();
        return;
      }

      const heartbeat = setInterval(() => {
        res.write(': keep-alive\n\n');
      }, 15000);

      const unsubscribe = subscribeToTaskEvents(details.task.id, ({ task, event }) => {
        writeEvent('task_event', {
          task: serializeTask(task),
          event: {
            id: event.id,
            from_status: event.from_status,
            to_status: event.to_status,
            detail: JSON.parse(event.detail_json || '{}'),
            created_at: event.created_at,
          },
        });
        if (['succeeded', 'failed', 'cancelled', 'expired'].includes(task.status)) {
          cleanup();
          res.end();
        }
      });

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      req.on('close', cleanup);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
