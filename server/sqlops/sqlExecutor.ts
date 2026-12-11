import type { DatabaseSync } from 'node:sqlite';
import { AuditRepository } from '../audit/auditRepo.js';
import { getDbAdapter } from '../connections/adapters.js';
import { ConnectionsRepository } from '../connections/connectionsRepo.js';
import { ConnectionsService } from '../connections/connectionsService.js';
import { AppError } from '../core/errors.js';
import { PlatformSettingsRepository } from '../core/settingsRepo.js';
import { TasksRepository } from '../tasks/tasksRepo.js';
import type { SchemaObject } from '../../src/types/api.js';
import { ProposalsRepository } from './proposalsRepo.js';
import { validateSqlAgainstSchema } from './sqlValidator.js';

export class SqlExecutor {
  private readonly db: DatabaseSync;
  private readonly connectionsRepo: ConnectionsRepository;
  private readonly connectionsService: ConnectionsService;
  private readonly proposalsRepo: ProposalsRepository;
  private readonly settingsRepo: PlatformSettingsRepository;
  private readonly auditRepo: AuditRepository;
  private readonly tasksRepo: TasksRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.connectionsRepo = new ConnectionsRepository(db);
    this.connectionsService = new ConnectionsService(db);
    this.proposalsRepo = new ProposalsRepository(db);
    this.settingsRepo = new PlatformSettingsRepository(db);
    this.auditRepo = new AuditRepository(db);
    this.tasksRepo = new TasksRepository(db);
  }

  async processDraftSql(params: {
    ownerId: string;
    taskId: string;
    connectionId: string;
    sqlText: string;
    explanation: string;
    schemaObjects?: SchemaObject[];
    snapshotVersion?: number;
  }): Promise<{
    status: 'succeeded' | 'awaiting_confirmation';
    proposalId: string;
    artifactId?: string;
    rowCount?: number;
    summary: string;
    answer: string;
  }> {
    const conn = this.connectionsRepo.getForOwner(params.ownerId, params.connectionId);
    if (conn.status === 'disabled') {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Connection is disabled.',
        statusCode: 403,
      });
    }

    let schemaObjects = params.schemaObjects;
    let snapshotVersion = params.snapshotVersion;
    if (!schemaObjects || snapshotVersion === undefined) {
      const snap = this.connectionsRepo.getLatestSchemaSnapshot(params.ownerId, conn.id);
      if (!snap) {
        throw new AppError({
          code: 'sql.validation_failed',
          message: 'No schema snapshot available for this connection. Refresh schema first.',
          statusCode: 400,
        });
      }
      schemaObjects = JSON.parse(snap.objects_json) as SchemaObject[];
      snapshotVersion = snap.version;
    }

    const sqlWritesEnabled = this.settingsRepo.get<boolean>('sql_writes', false);
    const defaultRowLimit = this.settingsRepo.get<number>('default_row_limit', 500);
    const maxRowLimit = this.settingsRepo.get<number>('max_row_limit', 5000);
    const proposalTtl = this.settingsRepo.get<number>('proposal_ttl_seconds', 600);
    const retentionDays = this.settingsRepo.get<number>('retention_days_artifacts', 14);

    const validated = validateSqlAgainstSchema({
      sql: params.sqlText,
      dialect: conn.db_type,
      schemaObjects,
      sqlWritesEnabled,
      defaultRowLimit,
      maxRowLimit,
    });

    const target = this.connectionsService.buildRuntimeTarget(params.ownerId, conn);
    const adapter = getDbAdapter(conn.db_type);

    if (validated.statementType !== 'select') {
      // Write proposal requires explicit confirmation
      let estimatedRows: number | null = null;
      if (validated.estimatedCountSql) {
        estimatedRows = await adapter.estimateAffectedRows(
          this.db,
          target,
          validated.estimatedCountSql
        );
      }

      const proposal = this.proposalsRepo.createProposal({
        ownerId: params.ownerId,
        taskId: params.taskId,
        connectionId: conn.id,
        dialect: conn.db_type,
        sqlText: validated.normalizedSql,
        sqlHash: validated.sqlHash,
        statementType: validated.statementType,
        targetObjects: validated.targetObjects,
        validation: {
          limit_applied: null,
          target_objects: validated.targetObjects,
        },
        explanation: params.explanation,
        estimatedRows,
        riskLevel: validated.riskLevel,
        snapshotVersion,
        ttlSeconds: proposalTtl,
        status: 'pending',
      });

      this.auditRepo.record({
        actorId: params.ownerId,
        action: 'sql.proposal_created',
        resourceType: 'sql_proposal',
        resourceId: proposal.id,
        outcome: 'success',
        metadata: { statement_type: validated.statementType, risk_level: validated.riskLevel },
      });

      return {
        status: 'awaiting_confirmation',
        proposalId: proposal.id,
        summary: `Write proposal ready for confirmation (${validated.statementType.toUpperCase()}).`,
        answer: `${params.explanation}\n\nPlease review and confirm the SQL write proposal below before execution.`,
      };
    }

    // Read-only SELECT execution
    const proposal = this.proposalsRepo.createProposal({
      ownerId: params.ownerId,
      taskId: params.taskId,
      connectionId: conn.id,
      dialect: conn.db_type,
      sqlText: validated.normalizedSql,
      sqlHash: validated.sqlHash,
      statementType: 'select',
      targetObjects: validated.targetObjects,
      validation: { limit_applied: validated.limitApplied },
      explanation: params.explanation,
      estimatedRows: null,
      riskLevel: 'low',
      snapshotVersion,
      ttlSeconds: proposalTtl,
      status: 'confirmed',
    });

    try {
      const execResult = await adapter.executeRead(this.db, target, validated.normalizedSql);
      const artifact = this.proposalsRepo.createResultArtifact({
        ownerId: params.ownerId,
        taskId: params.taskId,
        columns: execResult.columns,
        rows: execResult.rows,
        durationMs: execResult.durationMs,
        retentionDays,
        format: 'json',
      });

      this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'executed');
      this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: params.taskId,
        proposalId: proposal.id,
        status: 'succeeded',
        durationMs: execResult.durationMs,
        rowCount: execResult.rowCount,
        affectedRows: 0,
        committed: false,
      });

      this.auditRepo.record({
        actorId: params.ownerId,
        action: 'sql.read_executed',
        resourceType: 'query_run',
        resourceId: proposal.id,
        outcome: 'success',
        metadata: { row_count: execResult.rowCount, duration_ms: execResult.durationMs },
      });

      return {
        status: 'succeeded',
        proposalId: proposal.id,
        artifactId: artifact.id,
        rowCount: execResult.rowCount,
        summary: `Query returned ${execResult.rowCount} row(s) in ${execResult.durationMs} ms.`,
        answer: `${params.explanation}\n\nReturned ${execResult.rowCount} row(s) in ${execResult.durationMs} ms.`,
      };
    } catch (err) {
      this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'failed');
      const code = err instanceof AppError ? err.code : 'db.connection_failed';
      this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: params.taskId,
        proposalId: proposal.id,
        status: 'failed',
        durationMs: 0,
        rowCount: 0,
        affectedRows: 0,
        committed: false,
        errorCode: code,
      });
      throw err;
    }
  }

  async confirmWriteProposal(params: {
    ownerId: string;
    proposalId: string;
    sqlHash: string;
  }) {
    const sqlWritesEnabled = this.settingsRepo.get<boolean>('sql_writes', false);
    if (!sqlWritesEnabled) {
      throw new AppError({
        code: 'sql.operation_not_permitted',
        message: 'Database write operations are disabled by platform policy.',
        statusCode: 403,
      });
    }

    const proposal = this.proposalsRepo.getForOwner(params.ownerId, params.proposalId);
    if (proposal.status !== 'pending') {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: `Proposal cannot be confirmed in status "${proposal.status}".`,
        statusCode: 409,
      });
    }

    if (new Date(proposal.expires_at).getTime() < Date.now()) {
      this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'expired');
      throw new AppError({
        code: 'proposal.expired',
        message: 'This SQL write proposal has expired. Please re-run the prompt.',
        statusCode: 409,
      });
    }

    if (proposal.sql_hash !== params.sqlHash) {
      throw new AppError({
        code: 'proposal.hash_mismatch',
        message: 'SQL hash verification failed.',
        statusCode: 409,
      });
    }

    const conn = this.connectionsRepo.getForOwner(params.ownerId, proposal.connection_id);
    const snap = this.connectionsRepo.getLatestSchemaSnapshot(params.ownerId, conn.id);
    if (!snap || snap.version !== proposal.snapshot_version) {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: 'Database schema snapshot changed after this proposal was generated.',
        statusCode: 409,
      });
    }

    const schemaObjects = JSON.parse(snap.objects_json) as SchemaObject[];
    const defaultRowLimit = this.settingsRepo.get<number>('default_row_limit', 500);
    const maxRowLimit = this.settingsRepo.get<number>('max_row_limit', 5000);

    // Re-validate before execution
    validateSqlAgainstSchema({
      sql: proposal.sql_text,
      dialect: conn.db_type,
      schemaObjects,
      sqlWritesEnabled: true,
      defaultRowLimit,
      maxRowLimit,
    });

    this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'confirmed');
    const task = this.tasksRepo.findByIdForOwner(proposal.task_id, params.ownerId);
    if (task.status === 'awaiting_confirmation') {
      this.tasksRepo.transitionStatus(task.id, 'running', {
        progressPct: 80,
        summary: 'Executing confirmed SQL write...',
      });
    }

    const target = this.connectionsService.buildRuntimeTarget(params.ownerId, conn);
    const adapter = getDbAdapter(conn.db_type);

    try {
      const writeRes = await adapter.executeWrite(this.db, target, proposal.sql_text);
      this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'executed');
      const runId = this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: proposal.task_id,
        proposalId: proposal.id,
        status: 'succeeded',
        durationMs: writeRes.durationMs,
        rowCount: 0,
        affectedRows: writeRes.affectedRows,
        committed: true,
      });

      this.auditRepo.record({
        actorId: params.ownerId,
        action: 'sql.write_executed',
        resourceType: 'query_run',
        resourceId: runId,
        outcome: 'success',
        metadata: {
          proposal_id: proposal.id,
          statement_type: proposal.statement_type,
          affected_rows: writeRes.affectedRows,
        },
      });

      const updatedTask = this.tasksRepo.findById(proposal.task_id);
      if (updatedTask && updatedTask.status === 'running') {
        this.tasksRepo.transitionStatus(updatedTask.id, 'succeeded', {
          progressPct: 100,
          summary: `Write committed (${writeRes.affectedRows} row(s) affected).`,
        });
      }

      return {
        proposal: this.proposalsRepo.getForOwner(params.ownerId, proposal.id),
        affected_rows: writeRes.affectedRows,
        duration_ms: writeRes.durationMs,
      };
    } catch (err) {
      this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'failed');
      const code = err instanceof AppError ? err.code : 'db.connection_failed';
      this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: proposal.task_id,
        proposalId: proposal.id,
        status: 'rolled_back',
        durationMs: 0,
        rowCount: 0,
        affectedRows: 0,
        committed: false,
        errorCode: code,
      });
      this.auditRepo.record({
        actorId: params.ownerId,
        action: 'sql.write_failed',
        resourceType: 'sql_proposal',
        resourceId: proposal.id,
        outcome: 'failure',
        metadata: { error_code: code },
      });
      const updatedTask = this.tasksRepo.findById(proposal.task_id);
      if (updatedTask && updatedTask.status === 'running') {
        this.tasksRepo.transitionStatus(updatedTask.id, 'failed', {
          errorCode: code,
          errorMessage: err instanceof Error ? err.message : 'Write execution rolled back.',
          summary: 'Write transaction rolled back.',
        });
      }
      throw err;
    }
  }

  rejectWriteProposal(ownerId: string, proposalId: string) {
    const proposal = this.proposalsRepo.getForOwner(ownerId, proposalId);
    if (proposal.status !== 'pending') {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: `Proposal cannot be rejected in status "${proposal.status}".`,
        statusCode: 409,
      });
    }
    this.proposalsRepo.updateStatus(ownerId, proposal.id, 'rejected');
    this.auditRepo.record({
      actorId: ownerId,
      action: 'sql.proposal_rejected',
      resourceType: 'sql_proposal',
      resourceId: proposal.id,
      outcome: 'rejected',
    });

    const task = this.tasksRepo.findById(proposal.task_id);
    if (task && task.status === 'awaiting_confirmation') {
      this.tasksRepo.transitionStatus(task.id, 'cancelled', {
        summary: 'SQL write proposal rejected by user.',
      });
    }

    return this.proposalsRepo.getForOwner(ownerId, proposal.id);
  }
}
