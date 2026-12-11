import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppError } from '../core/errors.js';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'awaiting_clarification'
  | 'awaiting_confirmation'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface TaskRow {
  id: string;
  owner_id: string;
  chat_id: string | null;
  type: string;
  status: TaskStatus;
  queue: string;
  idempotency_key: string | null;
  progress_pct: number;
  summary: string;
  started_at: string | null;
  finished_at: string | null;
  error_code: string | null;
  error_message: string | null;
  cancel_requested_at: string | null;
  correlation_id: string;
  created_at: string;
  updated_at: string;
}

export interface TaskEventRow {
  id: string;
  task_id: string;
  from_status: string | null;
  to_status: string;
  detail_json: string;
  created_at: string;
}

const VALID_TRANSITIONS: Record<TaskStatus, Set<TaskStatus>> = {
  queued: new Set(['running', 'cancelled', 'failed', 'expired']),
  running: new Set([
    'running',
    'awaiting_clarification',
    'awaiting_confirmation',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
  ]),
  awaiting_clarification: new Set(['queued', 'running', 'cancelled', 'failed', 'expired']),
  awaiting_confirmation: new Set(['running', 'succeeded', 'cancelled', 'failed', 'expired']),
  succeeded: new Set(),
  failed: new Set(),
  cancelled: new Set(),
  expired: new Set(),
};

export const TERMINAL_STATUSES = new Set<TaskStatus>([
  'succeeded',
  'failed',
  'cancelled',
  'expired',
]);

export class TasksRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  createTask(params: {
    ownerId: string;
    chatId?: string | null;
    type: string;
    queue?: string;
    idempotencyKey?: string | null;
    summary?: string;
    correlationId: string;
  }): { task: TaskRow; created: boolean } {
    if (params.idempotencyKey) {
      const existing = this.db
        .prepare(
          `SELECT * FROM tasks
           WHERE owner_id = ? AND idempotency_key = ?
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(params.ownerId, params.idempotencyKey) as TaskRow | undefined;
      if (existing) {
        return { task: existing, created: false };
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const queue = params.queue ?? 'sql';
    const summary = params.summary ?? 'Queued task';

    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare(
          `INSERT INTO tasks
           (id, owner_id, chat_id, type, status, queue, idempotency_key, progress_pct, summary, correlation_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'queued', ?, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.ownerId,
          params.chatId ?? null,
          params.type,
          queue,
          params.idempotencyKey ?? null,
          summary,
          params.correlationId,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO task_events (id, task_id, from_status, to_status, detail_json, created_at)
           VALUES (?, ?, NULL, 'queued', ?, ?)`
        )
        .run(crypto.randomUUID(), id, JSON.stringify({ summary }), now);

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return { task: this.findById(id)!, created: true };
  }

  findById(id: string): TaskRow | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
    return row ?? null;
  }

  findByIdForOwner(id: string, ownerId: string): TaskRow {
    const row = this.db
      .prepare('SELECT * FROM tasks WHERE id = ? AND owner_id = ?')
      .get(id, ownerId) as TaskRow | undefined;
    if (!row) {
      throw new AppError({
        code: 'resource.not_found',
        message: 'Task not found.',
        statusCode: 404,
      });
    }
    return row;
  }

  listByOwner(
    ownerId: string,
    opts?: { status?: string; type?: string; chatId?: string; limit?: number; offset?: number }
  ): { items: TaskRow[]; total: number } {
    const conditions = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];

    if (opts?.status) {
      conditions.push('status = ?');
      values.push(opts.status);
    }
    if (opts?.type) {
      conditions.push('type = ?');
      values.push(opts.type);
    }
    if (opts?.chatId) {
      conditions.push('chat_id = ?');
      values.push(opts.chatId);
    }

    const where = conditions.join(' AND ');
    const totalRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE ${where}`)
      .get(...values) as { cnt: number };

    const limit = Math.min(100, Math.max(1, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);

    const items = this.db
      .prepare(`SELECT * FROM tasks WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...values, limit, offset) as unknown as TaskRow[];

    return { items, total: totalRow.cnt };
  }

  listEvents(taskId: string): TaskEventRow[] {
    return this.db
      .prepare('SELECT * FROM task_events WHERE task_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(taskId) as unknown as TaskEventRow[];
  }

  countActiveByOwner(ownerId: string): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE owner_id = ? AND status IN ('queued', 'running')")
      .get(ownerId) as { cnt: number };
    return row.cnt;
  }

  countTotalActive(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM tasks WHERE status IN ('queued', 'running')")
      .get() as { cnt: number };
    return row.cnt;
  }

  isCancellationRequested(taskId: string): boolean {
    const row = this.db
      .prepare('SELECT status, cancel_requested_at FROM tasks WHERE id = ?')
      .get(taskId) as { status: TaskStatus; cancel_requested_at: string | null } | undefined;
    if (!row) return true;
    return row.status === 'cancelled' || row.cancel_requested_at !== null;
  }

  transitionStatus(
    taskId: string,
    toStatus: TaskStatus,
    opts?: {
      progressPct?: number;
      summary?: string;
      errorCode?: string | null;
      errorMessage?: string | null;
      detail?: Record<string, unknown>;
    }
  ): { task: TaskRow; event: TaskEventRow } {
    const current = this.findById(taskId);
    if (!current) {
      throw new AppError({
        code: 'resource.not_found',
        message: 'Task not found.',
        statusCode: 404,
      });
    }

    if (!VALID_TRANSITIONS[current.status].has(toStatus)) {
      throw new AppError({
        code: 'task.already_cancelled',
        message: `Invalid task transition from ${current.status} to ${toStatus}.`,
        statusCode: 409,
      });
    }

    const now = new Date().toISOString();
    const startedAt =
      current.started_at ?? (toStatus === 'running' ? now : null);
    const finishedAt = TERMINAL_STATUSES.has(toStatus) ? now : null;
    const progressPct =
      opts?.progressPct ?? (toStatus === 'succeeded' ? 100 : current.progress_pct);
    const summary = opts?.summary ?? current.summary;
    const errorCode = opts?.errorCode !== undefined ? opts.errorCode : current.error_code;
    const errorMessage = opts?.errorMessage !== undefined ? opts.errorMessage : current.error_message;

    const eventId = crypto.randomUUID();
    const detailJson = JSON.stringify({
      ...(opts?.detail ?? {}),
      summary,
      progress_pct: progressPct,
      ...(errorCode ? { error_code: errorCode } : {}),
    });

    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare(
          `UPDATE tasks
           SET status = ?, progress_pct = ?, summary = ?, started_at = ?, finished_at = ?,
               error_code = ?, error_message = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          toStatus,
          progressPct,
          summary,
          startedAt,
          finishedAt,
          errorCode,
          errorMessage,
          now,
          taskId
        );

      this.db
        .prepare(
          `INSERT INTO task_events (id, task_id, from_status, to_status, detail_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(eventId, taskId, current.status, toStatus, detailJson, now);

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return {
      task: this.findById(taskId)!,
      event: this.db.prepare('SELECT * FROM task_events WHERE id = ?').get(eventId) as unknown as TaskEventRow,
    };
  }

  requestCancellation(taskId: string, ownerId: string): { task: TaskRow; event?: TaskEventRow } {
    const current = this.findByIdForOwner(taskId, ownerId);

    if (current.status === 'cancelled') {
      return { task: current };
    }
    if (TERMINAL_STATUSES.has(current.status)) {
      throw new AppError({
        code: 'task.already_cancelled',
        message: `Task is already in terminal state (${current.status}).`,
        statusCode: 409,
      });
    }

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE tasks SET cancel_requested_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, taskId);

    // If not actively running right now, transition straight to cancelled
    if (
      current.status === 'queued' ||
      current.status === 'awaiting_clarification' ||
      current.status === 'awaiting_confirmation'
    ) {
      return this.transitionStatus(taskId, 'cancelled', {
        summary: 'Cancelled by user.',
        detail: { reason: 'user_cancelled' },
      });
    }

    const eventId = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO task_events (id, task_id, from_status, to_status, detail_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        eventId,
        taskId,
        current.status,
        current.status,
        JSON.stringify({ summary: 'Cancellation requested by user', cancel_requested_at: now }),
        now
      );

    return {
      task: this.findById(taskId)!,
      event: this.db.prepare('SELECT * FROM task_events WHERE id = ?').get(eventId) as unknown as TaskEventRow,
    };
  }

  sweepStuckTasks(maxAgeMs = 15 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const stale = this.db
      .prepare(
        `SELECT id FROM tasks
         WHERE status IN ('queued', 'running', 'awaiting_clarification', 'awaiting_confirmation')
           AND updated_at < ?`
      )
      .all(cutoff) as Array<{ id: string }>;

    let swept = 0;
    for (const row of stale) {
      try {
        this.transitionStatus(row.id, 'expired', {
          errorCode: 'db.timeout',
          errorMessage: 'Task expired after exceeding maximum runtime window.',
          summary: 'Expired due to inactivity or worker timeout.',
        });
        swept += 1;
      } catch {
        // Ignore race transitions
      }
    }
    return swept;
  }
}
