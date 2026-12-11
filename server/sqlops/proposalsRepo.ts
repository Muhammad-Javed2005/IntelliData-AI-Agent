import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { buildOwnerFileKey, resolveSafeStoragePath } from '../adapters/storage.ts';
import { AppError } from '../core/errors.ts';
import { OwnerScopedRepository } from '../repositories/base.ts';

export interface SqlProposalRow {
  id: string;
  owner_id: string;
  task_id: string;
  connection_id: string;
  dialect: string;
  sql_text: string;
  sql_hash: string;
  statement_type: string;
  target_objects_json: string;
  validation_json: string;
  explanation: string;
  estimated_rows: number | null;
  risk_level: 'low' | 'medium' | 'high';
  snapshot_version: number;
  expires_at: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'expired' | 'executed' | 'failed';
  created_at: string;
}

export interface ResultArtifactRow {
  id: string;
  owner_id: string;
  task_id: string;
  storage_key: string;
  format: 'csv' | 'json' | 'xlsx';
  columns_json: string;
  preview_rows_json: string;
  size_bytes: number;
  row_count: number;
  duration_ms: number;
  expires_at: string;
  created_at: string;
}

export class ProposalsRepository extends OwnerScopedRepository {
  constructor(db: DatabaseSync) {
    super(db);
  }

  createProposal(params: {
    ownerId: string;
    taskId: string;
    connectionId: string;
    dialect: string;
    sqlText: string;
    sqlHash: string;
    statementType: string;
    targetObjects: string[];
    validation: Record<string, unknown>;
    explanation: string;
    estimatedRows: number | null;
    riskLevel: 'low' | 'medium' | 'high';
    snapshotVersion: number;
    ttlSeconds: number;
    status: SqlProposalRow['status'];
  }): SqlProposalRow {
    this.requireOwnerId(params.ownerId);
    const id = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + params.ttlSeconds * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO sql_proposals
         (id, owner_id, task_id, connection_id, dialect, sql_text, sql_hash, statement_type,
          target_objects_json, validation_json, explanation, estimated_rows, risk_level,
          snapshot_version, expires_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.ownerId,
        params.taskId,
        params.connectionId,
        params.dialect,
        params.sqlText,
        params.sqlHash,
        params.statementType,
        JSON.stringify(params.targetObjects),
        JSON.stringify(params.validation),
        params.explanation,
        params.estimatedRows,
        params.riskLevel,
        params.snapshotVersion,
        expiresAt,
        params.status,
        now.toISOString()
      );

    return this.getForOwner(params.ownerId, id);
  }

  getForOwner(ownerId: string, proposalId: string): SqlProposalRow {
    this.requireOwnerId(ownerId);
    const row = this.db
      .prepare('SELECT * FROM sql_proposals WHERE id = ? AND owner_id = ?')
      .get(proposalId, ownerId) as unknown as SqlProposalRow | undefined;
    return this.assertFound(row, 'SQL proposal');
  }

  updateStatus(ownerId: string, proposalId: string, status: SqlProposalRow['status']): void {
    this.getForOwner(ownerId, proposalId);
    this.db
      .prepare('UPDATE sql_proposals SET status = ? WHERE id = ? AND owner_id = ?')
      .run(status, proposalId, ownerId);
  }

  recordQueryRun(params: {
    ownerId: string;
    taskId: string;
    proposalId?: string | null;
    status: 'succeeded' | 'failed' | 'rolled_back';
    durationMs: number;
    rowCount: number;
    affectedRows: number;
    committed: boolean;
    errorCode?: string | null;
  }): string {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO query_runs
         (id, owner_id, task_id, proposal_id, status, duration_ms, row_count, affected_rows, committed, error_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.ownerId,
        params.taskId,
        params.proposalId ?? null,
        params.status,
        params.durationMs,
        params.rowCount,
        params.affectedRows,
        params.committed ? 1 : 0,
        params.errorCode ?? null,
        new Date().toISOString()
      );
    return id;
  }

  createResultArtifact(params: {
    ownerId: string;
    taskId: string;
    columns: Array<{ name: string; type: string }>;
    rows: Record<string, unknown>[];
    durationMs: number;
    retentionDays: number;
    format?: 'csv' | 'json' | 'xlsx';
  }): ResultArtifactRow {
    this.requireOwnerId(params.ownerId);
    const id = crypto.randomUUID();
    const format = params.format ?? 'json';
    const storageKey = buildOwnerFileKey(params.ownerId, id, `result.${format}`);
    const fullPath = resolveSafeStoragePath(storageKey);

    let payloadBuf: Buffer;
    if (format === 'json') {
      payloadBuf = Buffer.from(JSON.stringify(params.rows, null, 2), 'utf8');
    } else {
      const headers = params.columns.map((c) => c.name);
      const csvLines = [headers.join(',')];
      for (const r of params.rows) {
        csvLines.push(
          headers
            .map((h) => {
              const s = r[h] === null || r[h] === undefined ? '' : String(r[h]);
              return s.includes(',') || s.includes('"') || s.includes('\n')
                ? `"${s.replace(/"/g, '""')}"`
                : s;
            })
            .join(',')
        );
      }
      payloadBuf = Buffer.from(csvLines.join('\n'), 'utf8');
    }

    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, payloadBuf);

    const previewRows = params.rows.slice(0, 100);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + params.retentionDays * 86400 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO result_artifacts
         (id, owner_id, task_id, storage_key, format, columns_json, preview_rows_json, size_bytes, row_count, duration_ms, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.ownerId,
        params.taskId,
        storageKey,
        format,
        JSON.stringify(params.columns),
        JSON.stringify(previewRows),
        payloadBuf.length,
        params.rows.length,
        params.durationMs,
        expiresAt,
        now.toISOString()
      );

    const row = this.db
      .prepare('SELECT * FROM result_artifacts WHERE id = ? AND owner_id = ?')
      .get(id, params.ownerId) as unknown as ResultArtifactRow | undefined;
    if (!row) {
      throw new AppError({
        code: 'internal.error',
        message: 'Failed to persist result artifact.',
        statusCode: 500,
      });
    }
    return row;
  }
}
