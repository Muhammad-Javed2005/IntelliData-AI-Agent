import crypto from 'node:crypto';
import { ConnectionsRepository } from '../connections/connectionsRepo.ts';
import { AppError } from '../core/errors.ts';
import type { AppDb } from '../db/database.ts';
import { FilesRepository } from '../files/filesRepo.ts';
import { OwnerScopedRepository } from '../repositories/base.ts';

export interface ChatSessionRow {
  id: string;
  owner_id: string;
  title: string;
  active_connection_id: string | null;
  active_dataset_id: string | null;
  running_summary: string;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageRow {
  id: string;
  chat_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  message_type: 'user' | 'assistant' | 'clarification' | 'proposal' | 'result' | 'system';
  task_id: string | null;
  metadata_json: string;
  created_at: string;
}

export class ChatsRepository extends OwnerScopedRepository {
  private readonly connectionsRepo: ConnectionsRepository;
  private readonly filesRepo: FilesRepository;

  constructor(db: AppDb) {
    super(db);
    this.connectionsRepo = new ConnectionsRepository(db);
    this.filesRepo = new FilesRepository(db);
  }

  async createChat(params: {
    ownerId: string;
    title: string;
    activeConnectionId?: string | null;
    activeDatasetId?: string | null;
  }): Promise<ChatSessionRow> {
    this.requireOwnerId(params.ownerId);

    const connId = params.activeConnectionId ?? null;
    const dsId = params.activeDatasetId ?? null;
    if (connId && dsId) {
      throw new AppError({
        code: 'chat.connection_conflict',
        message: 'A chat session can attach either a database connection or a dataset, not both at once.',
        statusCode: 409,
      });
    }

    if (connId) await this.connectionsRepo.getForOwner(params.ownerId, connId);
    if (dsId) await this.filesRepo.getDatasetForOwner(params.ownerId, dsId);

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO chat_sessions
       (id, owner_id, title, active_connection_id, active_dataset_id, running_summary, archived_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, '', NULL, ?, ?)`,
      id,
      params.ownerId,
      params.title.trim() || 'Untitled Analysis',
      connId,
      dsId,
      now,
      now
    );

    return this.getForOwner(params.ownerId, id);
  }

  async getForOwner(ownerId: string, chatId: string): Promise<ChatSessionRow> {
    this.requireOwnerId(ownerId);
    const row = await this.db.get<ChatSessionRow>(
      'SELECT * FROM chat_sessions WHERE id = ? AND owner_id = ?',
      chatId,
      ownerId
    );
    return this.assertFound(row, 'Chat session');
  }

  async listForOwner(
    ownerId: string,
    opts?: { includeArchived?: boolean; search?: string; limit?: number; offset?: number }
  ) {
    this.requireOwnerId(ownerId);
    const conditions = ['c.owner_id = ?'];
    const params: Array<string | number> = [ownerId];

    if (!opts?.includeArchived) {
      conditions.push('c.archived_at IS NULL');
    }
    if (opts?.search) {
      conditions.push('LOWER(c.title) LIKE ?');
      params.push(`%${opts.search.trim().toLowerCase()}%`);
    }

    const where = conditions.join(' AND ');
    const limit = Math.min(100, Math.max(1, opts?.limit ?? 50));
    const offset = Math.max(0, opts?.offset ?? 0);
    const msgTieBreaker = this.db.driver === 'sqlite' ? 'm.rowid' : 'm.id';

    const rows = await this.db.all<
      ChatSessionRow & {
        connection_name: string | null;
        dataset_name: string | null;
        last_message_preview: string | null;
        last_task_status: string | null;
      }
    >(
      `SELECT c.*,
         conn.name AS connection_name,
         ds.name AS dataset_name,
         (SELECT content FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC, ${msgTieBreaker} DESC LIMIT 1) AS last_message_preview,
         (SELECT status FROM tasks t WHERE t.chat_id = c.id ORDER BY t.created_at DESC LIMIT 1) AS last_task_status
       FROM chat_sessions c
       LEFT JOIN db_connections conn ON conn.id = c.active_connection_id
       LEFT JOIN datasets ds ON ds.id = c.active_dataset_id
       WHERE ${where}
       ORDER BY c.updated_at DESC
       LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset
    );

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      active_connection_id: r.active_connection_id,
      active_dataset_id: r.active_dataset_id,
      source_name: r.connection_name ?? r.dataset_name ?? null,
      source_type: r.active_connection_id ? 'connection' : r.active_dataset_id ? 'dataset' : null,
      last_message_preview: r.last_message_preview,
      last_task_status: r.last_task_status,
      archived_at: r.archived_at,
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  async updateChat(ownerId: string, chatId: string, patch: { title?: string; archived?: boolean }): Promise<ChatSessionRow> {
    const current = await this.getForOwner(ownerId, chatId);
    const now = new Date().toISOString();
    const title = patch.title !== undefined ? patch.title.trim() || current.title : current.title;
    const archivedAt =
      patch.archived === undefined ? current.archived_at : patch.archived ? now : null;

    await this.db.run(
      'UPDATE chat_sessions SET title = ?, archived_at = ?, updated_at = ? WHERE id = ? AND owner_id = ?',
      title,
      archivedAt,
      now,
      chatId,
      ownerId
    );
    return this.getForOwner(ownerId, chatId);
  }

  async switchActiveSource(
    ownerId: string,
    chatId: string,
    params: { connectionId?: string | null; datasetId?: string | null }
  ): Promise<{ chat: ChatSessionRow; noticeMessage: ChatMessageRow }> {
    await this.getForOwner(ownerId, chatId);
    const connId = params.connectionId ?? null;
    const dsId = params.datasetId ?? null;

    if (connId && dsId) {
      throw new AppError({
        code: 'chat.connection_conflict',
        message: 'Cannot attach both a database connection and a dataset simultaneously.',
        statusCode: 409,
      });
    }

    const activeTask = await this.db.get<{ id: string }>(
      "SELECT id FROM tasks WHERE chat_id = ? AND owner_id = ? AND status IN ('queued', 'running') LIMIT 1",
      chatId,
      ownerId
    );
    if (activeTask) {
      throw new AppError({
        code: 'chat.connection_conflict',
        message: 'Cannot switch active data source while a task is actively running in this chat.',
        statusCode: 409,
      });
    }

    let sourceLabel = 'none';
    if (connId) {
      const conn = await this.connectionsRepo.getForOwner(ownerId, connId);
      sourceLabel = `${conn.name} (${conn.db_type})`;
    } else if (dsId) {
      const ds = await this.filesRepo.getDatasetForOwner(ownerId, dsId);
      sourceLabel = `${ds.name} (dataset)`;
    }

    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE chat_sessions
       SET active_connection_id = ?, active_dataset_id = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`,
      connId,
      dsId,
      now,
      chatId,
      ownerId
    );

    const notice = await this.appendMessage({
      chatId,
      role: 'system',
      messageType: 'system',
      content: connId || dsId ? `Active data source switched to ${sourceLabel}.` : 'Active data source cleared.',
      metadata: { active_connection_id: connId, active_dataset_id: dsId },
    });

    return {
      chat: await this.getForOwner(ownerId, chatId),
      noticeMessage: notice,
    };
  }

  async deleteChat(ownerId: string, chatId: string): Promise<void> {
    await this.getForOwner(ownerId, chatId);
    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE tasks
       SET status = 'cancelled', finished_at = ?, updated_at = ?
       WHERE chat_id = ? AND owner_id = ? AND status IN ('queued', 'running', 'awaiting_clarification', 'awaiting_confirmation')`,
      now,
      now,
      chatId,
      ownerId
    );
    await this.db.run('DELETE FROM chat_sessions WHERE id = ? AND owner_id = ?', chatId, ownerId);
  }

  async appendMessage(params: {
    chatId: string;
    role: ChatMessageRow['role'];
    messageType: ChatMessageRow['message_type'];
    content: string;
    taskId?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<ChatMessageRow> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO messages (id, chat_id, role, content, message_type, task_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      params.chatId,
      params.role,
      params.content,
      params.messageType,
      params.taskId ?? null,
      JSON.stringify(params.metadata ?? {}),
      now
    );

    await this.db.run('UPDATE chat_sessions SET updated_at = ? WHERE id = ?', now, params.chatId);

    return (await this.db.get<ChatMessageRow>('SELECT * FROM messages WHERE id = ?', id))!;
  }

  async listMessages(chatId: string): Promise<ChatMessageRow[]> {
    const tieBreaker = this.db.driver === 'sqlite' ? 'rowid' : 'id';
    return this.db.all<ChatMessageRow>(
      `SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC, ${tieBreaker} ASC`,
      chatId
    );
  }
}
