import { AuditRepository } from '../audit/auditRepo.ts';
import { getDbAdapter } from '../connections/adapters.ts';
import { ConnectionsRepository } from '../connections/connectionsRepo.ts';
import { ConnectionsService } from '../connections/connectionsService.ts';
import { AppError } from '../core/errors.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import type { AppDb } from '../db/database.ts';
import { TasksRepository } from '../tasks/tasksRepo.ts';
import type { SchemaObject } from '../../src/types/api.ts';
import { ProposalsRepository } from './proposalsRepo.ts';
import { validateSqlAgainstSchema } from './sqlValidator.ts';

export class SqlExecutor {
  private readonly db: AppDb;
  private readonly connectionsRepo: ConnectionsRepository;
  private readonly connectionsService: ConnectionsService;
  private readonly proposalsRepo: ProposalsRepository;
  private readonly settingsRepo: PlatformSettingsRepository;
  private readonly auditRepo: AuditRepository;
  private readonly tasksRepo: TasksRepository;

  constructor(db: AppDb) {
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
    const conn = await this.connectionsRepo.getForOwner(params.ownerId, params.connectionId);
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
      const snap = await this.connectionsRepo.getLatestSchemaSnapshot(params.ownerId, conn.id);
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

    const sqlWritesEnabled = await this.settingsRepo.get<boolean>('sql_writes', false);
    const defaultRowLimit = await this.settingsRepo.get<number>('default_row_limit', 500);
    const maxRowLimit = await this.settingsRepo.get<number>('max_row_limit', 5000);
    const proposalTtl = await this.settingsRepo.get<number>('proposal_ttl_seconds', 600);
    const retentionDays = await this.settingsRepo.get<number>('retention_days_artifacts', 14);

    const validated = validateSqlAgainstSchema({
      sql: params.sqlText,
      dialect: conn.db_type,
      schemaObjects,
      sqlWritesEnabled,
      defaultRowLimit,
      maxRowLimit,
    });

    const target = await this.connectionsService.buildRuntimeTarget(params.ownerId, conn);
    const adapter = getDbAdapter(conn.db_type);

    if (validated.statementType !== 'select') {
      let estimatedRows: number | null = null;
      if (validated.estimatedCountSql) {
        estimatedRows = await adapter.estimateAffectedRows(
          this.db,
          target,
          validated.estimatedCountSql
        );
      }

      const proposal = await this.proposalsRepo.createProposal({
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

      await this.auditRepo.record({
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

    const proposal = await this.proposalsRepo.createProposal({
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
      const artifact = await this.proposalsRepo.createResultArtifact({
        ownerId: params.ownerId,
        taskId: params.taskId,
        columns: execResult.columns,
        rows: execResult.rows,
        durationMs: execResult.durationMs,
        retentionDays,
        format: 'json',
      });

      await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'executed');
      await this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: params.taskId,
        proposalId: proposal.id,
        status: 'succeeded',
        durationMs: execResult.durationMs,
        rowCount: execResult.rowCount,
        affectedRows: 0,
        committed: false,
      });

      await this.auditRepo.record({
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
      await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'failed');
      const code = err instanceof AppError ? err.code : 'db.connection_failed';
      await this.proposalsRepo.recordQueryRun({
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
    const sqlWritesEnabled = await this.settingsRepo.get<boolean>('sql_writes', false);
    if (!sqlWritesEnabled) {
      throw new AppError({
        code: 'sql.operation_not_permitted',
        message: 'Database write operations are disabled by platform policy.',
        statusCode: 403,
      });
    }

    const proposal = await this.proposalsRepo.getForOwner(params.ownerId, params.proposalId);
    if (proposal.status !== 'pending') {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: `Proposal cannot be confirmed in status "${proposal.status}".`,
        statusCode: 409,
      });
    }

    if (new Date(proposal.expires_at).getTime() < Date.now()) {
      await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'expired');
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

    const conn = await this.connectionsRepo.getForOwner(params.ownerId, proposal.connection_id);
    const snap = await this.connectionsRepo.getLatestSchemaSnapshot(params.ownerId, conn.id);
    if (!snap || snap.version !== proposal.snapshot_version) {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: 'Database schema snapshot changed after this proposal was generated.',
        statusCode: 409,
      });
    }

    const schemaObjects = JSON.parse(snap.objects_json) as SchemaObject[];
    const defaultRowLimit = await this.settingsRepo.get<number>('default_row_limit', 500);
    const maxRowLimit = await this.settingsRepo.get<number>('max_row_limit', 5000);

    validateSqlAgainstSchema({
      sql: proposal.sql_text,
      dialect: conn.db_type,
      schemaObjects,
      sqlWritesEnabled: true,
      defaultRowLimit,
      maxRowLimit,
    });

    await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'confirmed');
    const task = await this.tasksRepo.findByIdForOwner(proposal.task_id, params.ownerId);
    if (task.status === 'awaiting_confirmation') {
      await this.tasksRepo.transitionStatus(task.id, 'running', {
        progressPct: 80,
        summary: 'Executing confirmed SQL write...',
      });
    }

    const target = await this.connectionsService.buildRuntimeTarget(params.ownerId, conn);
    const adapter = getDbAdapter(conn.db_type);

    try {
      const writeRes = await adapter.executeWrite(this.db, target, proposal.sql_text);
      await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'executed');
      const runId = await this.proposalsRepo.recordQueryRun({
        ownerId: params.ownerId,
        taskId: proposal.task_id,
        proposalId: proposal.id,
        status: 'succeeded',
        durationMs: writeRes.durationMs,
        rowCount: 0,
        affectedRows: writeRes.affectedRows,
        committed: true,
      });

      await this.auditRepo.record({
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

      const updatedTask = await this.tasksRepo.findById(proposal.task_id);
      if (updatedTask && updatedTask.status === 'running') {
        await this.tasksRepo.transitionStatus(updatedTask.id, 'succeeded', {
          progressPct: 100,
          summary: `Write committed (${writeRes.affectedRows} row(s) affected).`,
        });
      }

      return {
        proposal: await this.proposalsRepo.getForOwner(params.ownerId, proposal.id),
        affected_rows: writeRes.affectedRows,
        duration_ms: writeRes.durationMs,
      };
    } catch (err) {
      await this.proposalsRepo.updateStatus(params.ownerId, proposal.id, 'failed');
      const code = err instanceof AppError ? err.code : 'db.connection_failed';
      await this.proposalsRepo.recordQueryRun({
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
      await this.auditRepo.record({
        actorId: params.ownerId,
        action: 'sql.write_failed',
        resourceType: 'sql_proposal',
        resourceId: proposal.id,
        outcome: 'failure',
        metadata: { error_code: code },
      });
      const updatedTask = await this.tasksRepo.findById(proposal.task_id);
      if (updatedTask && updatedTask.status === 'running') {
        await this.tasksRepo.transitionStatus(updatedTask.id, 'failed', {
          errorCode: code,
          errorMessage: err instanceof Error ? err.message : 'Write execution rolled back.',
          summary: 'Write transaction rolled back.',
        });
      }
      throw err;
    }
  }

  async rejectWriteProposal(ownerId: string, proposalId: string) {
    const proposal = await this.proposalsRepo.getForOwner(ownerId, proposalId);
    if (proposal.status !== 'pending') {
      throw new AppError({
        code: 'proposal.invalid_state',
        message: `Proposal cannot be rejected in status "${proposal.status}".`,
        statusCode: 409,
      });
    }
    await this.proposalsRepo.updateStatus(ownerId, proposal.id, 'rejected');
    await this.auditRepo.record({
      actorId: ownerId,
      action: 'sql.proposal_rejected',
      resourceType: 'sql_proposal',
      resourceId: proposal.id,
      outcome: 'rejected',
    });

    const task = await this.tasksRepo.findById(proposal.task_id);
    if (task && task.status === 'awaiting_confirmation') {
      await this.tasksRepo.transitionStatus(task.id, 'cancelled', {
        summary: 'SQL write proposal rejected by user.',
      });
    }

    return this.proposalsRepo.getForOwner(ownerId, proposal.id);
  }
}
