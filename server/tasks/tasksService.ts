import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import { AuthRepository } from '../auth/authRepo.js';
import { AppError } from '../core/errors.js';
import { withResourceLock } from '../core/locks.js';
import { PlatformSettingsRepository } from '../core/settingsRepo.js';
import { logger } from '../core/logger.js';
import {
  TERMINAL_STATUSES,
  TasksRepository,
  type TaskEventRow,
  type TaskRow,
  type TaskStatus,
} from './tasksRepo.js';

export interface TaskRunContext {
  taskId: string;
  ownerId: string;
  correlationId: string;
  checkCancelled: () => boolean;
  reportProgress: (pct: number, summary: string, detail?: Record<string, unknown>) => void;
}

const taskEmitter = new EventEmitter();
taskEmitter.setMaxListeners(200);

export function subscribeToTaskEvents(
  taskId: string,
  listener: (payload: { task: TaskRow; event: TaskEventRow }) => void
): () => void {
  const channel = `task:${taskId}`;
  taskEmitter.on(channel, listener);
  return () => taskEmitter.off(channel, listener);
}

function emitTaskEvent(task: TaskRow, event: TaskEventRow): void {
  taskEmitter.emit(`task:${task.id}`, { task, event });
}

export class TasksService {
  private readonly db: DatabaseSync;
  private readonly repo: TasksRepository;
  private readonly settingsRepo: PlatformSettingsRepository;
  private readonly authRepo: AuthRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.repo = new TasksRepository(db);
    this.settingsRepo = new PlatformSettingsRepository(db);
    this.authRepo = new AuthRepository(db);
  }

  enqueueTask(params: {
    ownerId: string;
    chatId?: string | null;
    type: string;
    queue?: string;
    idempotencyKey?: string | null;
    summary?: string;
    correlationId: string;
  }): { task: TaskRow; created: boolean } {
    const userLimit = this.settingsRepo.get<number>('max_concurrent_tasks_per_user', 3);
    const globalLimit = this.settingsRepo.get<number>('global_queue_limit', 50);

    // Check idempotency before concurrency limits so duplicate submissions return existing task
    if (params.idempotencyKey) {
      const existing = this.repo.createTask(params);
      if (!existing.created) {
        return existing;
      }
      // Fall through if newly created — verify limits cleanly
      const activeUser = this.repo.countActiveByOwner(params.ownerId);
      if (activeUser > userLimit) {
        this.repo.transitionStatus(existing.task.id, 'failed', {
          errorCode: 'task.concurrency_limit',
          errorMessage: `Maximum concurrent tasks per user (${userLimit}) reached.`,
        });
        throw new AppError({
          code: 'task.concurrency_limit',
          message: `You already have ${userLimit} active tasks running. Please wait or cancel one first.`,
          statusCode: 429,
          retryable: true,
        });
      }
      return existing;
    }

    const activeUser = this.repo.countActiveByOwner(params.ownerId);
    if (activeUser >= userLimit) {
      throw new AppError({
        code: 'task.concurrency_limit',
        message: `You already have ${userLimit} active tasks running. Please wait or cancel one first.`,
        statusCode: 429,
        retryable: true,
      });
    }

    const totalActive = this.repo.countTotalActive();
    if (totalActive >= globalLimit) {
      throw new AppError({
        code: 'queue.unavailable',
        message: 'Task queue is currently at capacity. Please try again shortly.',
        statusCode: 503,
        retryable: true,
      });
    }

    return this.repo.createTask(params);
  }

  transition(
    taskId: string,
    toStatus: TaskStatus,
    opts?: {
      progressPct?: number;
      summary?: string;
      errorCode?: string | null;
      errorMessage?: string | null;
      detail?: Record<string, unknown>;
    }
  ): TaskRow {
    const { task, event } = this.repo.transitionStatus(taskId, toStatus, opts);
    emitTaskEvent(task, event);
    return task;
  }

  cancelTask(taskId: string, ownerId: string): TaskRow {
    const { task, event } = this.repo.requestCancellation(taskId, ownerId);
    if (event) {
      emitTaskEvent(task, event);
    }
    return task;
  }

  getTaskDetails(taskId: string, ownerId: string): {
    task: TaskRow;
    events: TaskEventRow[];
    proposal: Record<string, unknown> | null;
    artifact: Record<string, unknown> | null;
    etl_plan: Record<string, unknown> | null;
  } {
    const task = this.repo.findByIdForOwner(taskId, ownerId);
    const events = this.repo.listEvents(task.id);

    const proposalRow = this.db
      .prepare('SELECT * FROM sql_proposals WHERE task_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(task.id, ownerId) as Record<string, unknown> | undefined;

    const artifactRow = this.db
      .prepare('SELECT * FROM result_artifacts WHERE task_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(task.id, ownerId) as Record<string, unknown> | undefined;

    const etlPlanRow = this.db
      .prepare('SELECT * FROM etl_plans WHERE task_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(task.id, ownerId) as Record<string, unknown> | undefined;

    return {
      task,
      events,
      proposal: proposalRow ?? null,
      artifact: artifactRow ?? null,
      etl_plan: etlPlanRow ?? null,
    };
  }

  listTasks(
    ownerId: string,
    opts?: { status?: string; type?: string; chatId?: string; limit?: number; offset?: number }
  ) {
    return this.repo.listByOwner(ownerId, opts);
  }

  /**
   * Executes a task asynchronously in the background (or awaited in tests), enforcing:
   * - Active account re-verification (ER-013 / P5.2)
   * - Per-chat resource locking
   * - Pre-completion cancellation check (discards late outputs if cancelled mid-flight)
   */
  runBackground(
    taskId: string,
    runner: (ctx: TaskRunContext) => Promise<{
      status?: TaskStatus;
      summary: string;
      detail?: Record<string, unknown>;
    }>
  ): Promise<TaskRow | null> {
    const initial = this.repo.findById(taskId);
    if (!initial) return Promise.resolve(null);

    const lockKey = initial.chat_id ? `chat:${initial.chat_id}` : `task:${taskId}`;

    const promise = withResourceLock(lockKey, async () => {
      const task = this.repo.findById(taskId);
      if (!task || TERMINAL_STATUSES.has(task.status) || this.repo.isCancellationRequested(taskId)) {
        if (task && !TERMINAL_STATUSES.has(task.status)) {
          return this.transition(taskId, 'cancelled', {
            summary: 'Cancelled before execution.',
          });
        }
        return task;
      }

      // Re-verify owner account is still active and verified
      const user = this.authRepo.findUserById(task.owner_id);
      if (!user || user.status !== 'active' || !user.email_verified_at) {
        return this.transition(taskId, 'failed', {
          errorCode: 'auth.forbidden',
          errorMessage: 'Owner account is no longer active or verified.',
          summary: 'Execution halted due to account status.',
        });
      }

      this.transition(taskId, 'running', {
        progressPct: 10,
        summary: 'Starting execution...',
      });

      const ctx: TaskRunContext = {
        taskId: task.id,
        ownerId: task.owner_id,
        correlationId: task.correlation_id,
        checkCancelled: () => this.repo.isCancellationRequested(task.id),
        reportProgress: (pct, summary, detail) => {
          if (this.repo.isCancellationRequested(task.id)) return;
          const current = this.repo.findById(task.id);
          if (current && current.status === 'running') {
            this.transition(task.id, 'running', {
              progressPct: Math.min(99, Math.max(0, pct)),
              summary,
              detail,
            });
          }
        },
      };

      try {
        const result = await runner(ctx);

        // Discard late response if cancellation arrived mid-execution
        if (this.repo.isCancellationRequested(task.id)) {
          logger.info('Discarding late task output due to cancellation', {
            task_id: task.id,
            correlation_id: task.correlation_id,
          });
          const latest = this.repo.findById(task.id);
          if (latest && !TERMINAL_STATUSES.has(latest.status)) {
            return this.transition(task.id, 'cancelled', {
              summary: 'Cancelled while running; output discarded.',
            });
          }
          return latest;
        }

        const nextStatus = result.status ?? 'succeeded';
        return this.transition(task.id, nextStatus, {
          progressPct: nextStatus === 'succeeded' ? 100 : undefined,
          summary: result.summary,
          detail: result.detail,
        });
      } catch (err) {
        if (this.repo.isCancellationRequested(task.id)) {
          const latest = this.repo.findById(task.id);
          if (latest && !TERMINAL_STATUSES.has(latest.status)) {
            return this.transition(task.id, 'cancelled', {
              summary: 'Cancelled by user.',
            });
          }
          return latest;
        }

        const appErr =
          err instanceof AppError
            ? err
            : new AppError({
                code: 'internal.error',
                message: err instanceof Error ? err.message : 'Task execution failed.',
                statusCode: 500,
              });

        const latest = this.repo.findById(task.id);
        if (latest && !TERMINAL_STATUSES.has(latest.status)) {
          return this.transition(task.id, 'failed', {
            errorCode: appErr.code,
            errorMessage: appErr.message,
            summary: appErr.message,
          });
        }
        return latest;
      }
    });

    promise.catch((err) => {
      logger.error('Unhandled task background runner error', {
        task_id: taskId,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    return promise;
  }

  sweepStuck(maxAgeMs?: number): number {
    return this.repo.sweepStuckTasks(maxAgeMs);
  }
}
