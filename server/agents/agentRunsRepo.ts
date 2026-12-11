import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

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
  // Deep clone via JSON and ensure no secret keys leak into checkpoint_json
  const json = JSON.stringify(state, (key, value) => {
    if (FORBIDDEN_SECRET_KEYS.some((k) => key.toLowerCase().includes(k))) {
      return '[REDACTED]';
    }
    return value;
  });
  return JSON.parse(json) as AgentCheckpointState;
}

export class AgentRunsRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getByTaskId(taskId: string): { row: AgentRunRow; state: AgentCheckpointState } | null {
    const row = this.db
      .prepare('SELECT * FROM agent_runs WHERE task_id = ?')
      .get(taskId) as unknown as AgentRunRow | undefined;
    if (!row) return null;
    return {
      row,
      state: JSON.parse(row.checkpoint_json) as AgentCheckpointState,
    };
  }

  saveCheckpoint(params: {
    taskId: string;
    graphVersion: string;
    lastNode: string;
    state: AgentCheckpointState;
    retryCount?: number;
  }): AgentRunRow {
    const now = new Date().toISOString();
    const safeState = stripSensitiveFields(params.state);
    const checkpointJson = JSON.stringify(safeState);

    const existing = this.db
      .prepare('SELECT id, retry_count FROM agent_runs WHERE task_id = ?')
      .get(params.taskId) as { id: string; retry_count: number } | undefined;

    if (existing) {
      this.db
        .prepare(
          `UPDATE agent_runs
           SET graph_version = ?, checkpoint_json = ?, retry_count = ?, last_node = ?, updated_at = ?
           WHERE task_id = ?`
        )
        .run(
          params.graphVersion,
          checkpointJson,
          params.retryCount ?? existing.retry_count,
          params.lastNode,
          now,
          params.taskId
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO agent_runs (id, task_id, graph_version, checkpoint_json, retry_count, last_node, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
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

    return this.db
      .prepare('SELECT * FROM agent_runs WHERE task_id = ?')
      .get(params.taskId) as unknown as AgentRunRow;
  }
}
