import crypto from 'node:crypto';
import type { AppDbExecutor } from '../db/database.ts';

export interface AgentCheckpointState {
  taskId: string;
  ownerId: string;
  chatId: string | null;
  userPrompt: string;
  clarifications: string[];
  sourceType: 'connection' | 'dataset' | null;
  sourceId: string | null;
  sourceName: string | null;
  dialect?: string;
  snapshotVersion?: number;
  intent?: 'sql' | 'etl' | 'schema_help' | 'clarify' | 'unsupported';
  clarificationQuestion?: string;
  clarificationOptions?: string[];
  sqlDraft?: {
    sql_text: string;
    explanation: string;
    target_objects: string[];
    estimated_risk: 'low' | 'medium' | 'high';
  };
  etlPlanId?: string;
  proposalId?: string;
  artifactId?: string;
  answer?: string;
  reviewNotes?: string;
  completedNodes: string[];
}

export interface AgentRunRow {
  id: string;
  task_id: string;
  graph_version: string;
  checkpoint_json: string;
  retry_count: number;
  last_node: string;
  created_at: string;
  updated_at: string;
}

const FORBIDDEN_SECRET_KEYS = ['password', 'secret', 'ciphertext', 'wrapped_dek', 'api_key', 'token'];

function stripSensitiveFields(state: AgentCheckpointState): AgentCheckpointState {
  const json = JSON.stringify(state, (key, value) => {
    if (FORBIDDEN_SECRET_KEYS.some((k) => key.toLowerCase().includes(k))) {
      return '[REDACTED]';
    }
    return value;
  });
  return JSON.parse(json) as AgentCheckpointState;
}

export class AgentRunsRepository {
  private readonly db: AppDbExecutor;

  constructor(db: AppDbExecutor) {
    this.db = db;
  }

  async getByTaskId(taskId: string): Promise<{ row: AgentRunRow; state: AgentCheckpointState } | null> {
    const row = await this.db.get<AgentRunRow>(
      'SELECT * FROM agent_runs WHERE task_id = ?',
      taskId
    );
    if (!row) return null;
    return {
      row,
      state: JSON.parse(row.checkpoint_json) as AgentCheckpointState,
    };
  }

  async saveCheckpoint(params: {
    taskId: string;
    graphVersion: string;
    lastNode: string;
    state: AgentCheckpointState;
    retryCount?: number;
  }): Promise<AgentRunRow> {
    const now = new Date().toISOString();
    const safeState = stripSensitiveFields(params.state);
    const checkpointJson = JSON.stringify(safeState);

    const existing = await this.db.get<{ id: string; retry_count: number }>(
      'SELECT id, retry_count FROM agent_runs WHERE task_id = ?',
      params.taskId
    );

    if (existing) {
      await this.db.run(
        `UPDATE agent_runs
         SET graph_version = ?, checkpoint_json = ?, retry_count = ?, last_node = ?, updated_at = ?
         WHERE task_id = ?`,
        params.graphVersion,
        checkpointJson,
        params.retryCount ?? existing.retry_count,
        params.lastNode,
        now,
        params.taskId
      );
    } else {
      await this.db.run(
        `INSERT INTO agent_runs (id, task_id, graph_version, checkpoint_json, retry_count, last_node, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        crypto.randomUUID(),
        params.taskId,
        params.graphVersion,
        checkpointJson,
        params.retryCount ?? 0,
        params.lastNode,
        now,
        now
      );
    }

    return (await this.db.get<AgentRunRow>(
      'SELECT * FROM agent_runs WHERE task_id = ?',
      params.taskId
    ))!;
  }
}
