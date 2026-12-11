import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getCorrelationId } from '../core/correlation.ts';
import { redactValue } from '../core/logger.ts';

export interface AuditEventInput {
  actorId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: 'success' | 'failure' | 'rejected' | 'blocked';
  metadata?: Record<string, unknown>;
}

export interface AuditEventRecord {
  id: string;
  actor_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: string;
  correlation_id: string;
  metadata_json: string;
  created_at: string;
}

export class AuditRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  record(input: AuditEventInput): string {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const safeMeta = redactValue(input.metadata ?? {});
    this.db
      .prepare(
        `INSERT INTO audit_events
         (id, actor_id, action, resource_type, resource_id, outcome, correlation_id, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.actorId ?? null,
        input.action,
        input.resourceType,
        input.resourceId ?? null,
        input.outcome,
        getCorrelationId(),
        JSON.stringify(safeMeta),
        now
      );
    return id;
  }

  listRecent(limit = 100, offset = 0): AuditEventRecord[] {
    return this.db
      .prepare('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(limit, offset) as unknown as AuditEventRecord[];
  }
}
