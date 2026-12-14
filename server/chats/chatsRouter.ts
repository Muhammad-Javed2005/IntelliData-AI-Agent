import express from 'express';
import { z } from 'zod';
import { requireAuth, requireVerified, type AuthenticatedRequest } from '../auth/middleware.ts';
import { getCorrelationId } from '../core/correlation.ts';
import { AppError } from '../core/errors.ts';
import { rateLimitMiddleware } from '../core/rateLimit.ts';
import { getAppDb } from '../db/database.ts';
import { ChatsRepository, type ChatMessageRow } from './chatsRepo.ts';
import { ChatsService } from './chatsService.ts';

const CreateChatSchema = z.object({
  title: z.string().trim().min(1).max(120).default('New Analysis'),
  active_connection_id: z.string().uuid().nullable().optional(),
  active_dataset_id: z.string().uuid().nullable().optional(),
});

const PatchChatSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  archived: z.boolean().optional(),
});

const SwitchSourceSchema = z.object({
  connection_id: z.string().uuid().nullable().optional(),
  dataset_id: z.string().uuid().nullable().optional(),
});

const SendMessageSchema = z.object({
  content: z.string().trim().min(1).max(8000),
  clarification_task_id: z.string().uuid().optional(),
  idempotency_key: z.string().min(1).max(128).optional(),
});

function serializeMessage(m: ChatMessageRow) {
  return {
    id: m.id,
    chat_id: m.chat_id,
    role: m.role,
    content: m.content,
    message_type: m.message_type,
    task_id: m.task_id,
    metadata: JSON.parse(m.metadata_json || '{}'),
    created_at: m.created_at,
  };
}

export function createChatsRouter(): express.Router {
  const router = express.Router();
  router.use(requireAuth, requireVerified);

  const msgLimiter = rateLimitMiddleware('chat_messages', 30, 60_000);

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ChatsRepository(getAppDb());
      const includeArchived = req.query.include_archived === 'true';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const chats = await repo.listForOwner(req.user!.id, { includeArchived, search });
      res.json({ chats });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = CreateChatSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid chat payload.',
          statusCode: 400,
        });
      }
      const repo = new ChatsRepository(getAppDb());
      const chat = await repo.createChat({
        ownerId: req.user!.id,
        title: parsed.data.title,
        activeConnectionId: parsed.data.active_connection_id,
        activeDatasetId: parsed.data.active_dataset_id,
      });
      res.status(201).json({ chat });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const db = getAppDb();
      const repo = new ChatsRepository(db);
      const chatRow = await repo.getForOwner(req.user!.id, req.params.id);
      const enriched = (
        await repo.listForOwner(req.user!.id, { includeArchived: true, limit: 100 })
      ).find((c) => c.id === chatRow.id);
      const messages = (await repo.listMessages(chatRow.id)).map(serializeMessage);
      res.json({
        chat: enriched ?? chatRow,
        messages,
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = PatchChatSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid update payload.',
          statusCode: 400,
        });
      }
      const repo = new ChatsRepository(getAppDb());
      const chat = await repo.updateChat(req.user!.id, req.params.id, parsed.data);
      res.json({ chat });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const repo = new ChatsRepository(getAppDb());
      await repo.deleteChat(req.user!.id, req.params.id);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.put('/:id/active-connection', async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = SwitchSourceSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: parsed.error.issues[0]?.message ?? 'Invalid source selection.',
          statusCode: 400,
        });
      }
      const repo = new ChatsRepository(getAppDb());
      const out = await repo.switchActiveSource(req.user!.id, req.params.id, {
        connectionId: parsed.data.connection_id,
        datasetId: parsed.data.dataset_id,
      });
      res.json({
        chat: out.chat,
        notice_message: serializeMessage(out.noticeMessage),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/messages', msgLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const parsed = SendMessageSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          field: 'content',
          message: parsed.error.issues[0]?.message ?? 'Message content is required.',
          statusCode: 400,
        });
      }
      const svc = new ChatsService(getAppDb());
      const result = await svc.submitMessage({
        ownerId: req.user!.id,
        chatId: req.params.id,
        content: parsed.data.content,
        clarificationTaskId: parsed.data.clarification_task_id,
        idempotencyKey: parsed.data.idempotency_key,
        correlationId: getCorrelationId(),
      });
      res.status(202).json({
        user_message: serializeMessage(result.user_message),
        task: result.task,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
