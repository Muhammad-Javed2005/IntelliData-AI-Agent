import type { DatabaseSync } from 'node:sqlite';
import { ConnectionsRepository } from '../connections/connectionsRepo.ts';
import { AppError } from '../core/errors.ts';
import { FilesRepository } from '../files/filesRepo.ts';
import { LlmGateway, type LlmTransport } from '../llm/llmGateway.ts';
import type { TaskRunContext } from '../tasks/tasksService.ts';
import type { DatasetProfile, SchemaObject } from '../../src/types/api.ts';
import { AgentRunsRepository, type AgentCheckpointState } from './agentRunsRepo.ts';
import {
  selectDatasetContext,
  selectSchemaContext,
  trimConversationHistory,
  type ConversationTurn,
} from './contextSelector.ts';
import {
  PROMPT_VERSIONS,
  REVIEW_JSON_SCHEMA,
  ROUTER_JSON_SCHEMA,
  ReviewOutputSchema,
  RouterOutputSchema,
  SCHEMA_HELP_JSON_SCHEMA,
  SQL_DRAFT_JSON_SCHEMA,
  SYSTEM_INSTRUCTIONS,
  SchemaHelpOutputSchema,
  SqlDraftOutputSchema,
} from './prompts.ts';

export const GRAPH_VERSION = '1.0.0';
const NODE_TIMEOUT_MS = 45_000;

export interface SqlExecutionDelegateResult {
  status: 'succeeded' | 'awaiting_confirmation';
  summary: string;
  answer: string;
  proposalId?: string;
  artifactId?: string;
}

export interface EtlExecutionDelegateResult {
  status: 'succeeded';
  summary: string;
  answer: string;
  etlPlanId?: string;
  artifactId?: string;
}

export interface OrchestratorDelegates {
  executeSqlRequest?: (params: {
    ctx: TaskRunContext;
    state: AgentCheckpointState;
    schemaObjects: SchemaObject[];
    snapshotVersion: number;
    sqlDraft: {
      sql_text: string;
      explanation: string;
      target_objects: string[];
      estimated_risk: 'low' | 'medium' | 'high';
    };
  }) => Promise<SqlExecutionDelegateResult>;
  executeEtlRequest?: (params: {
    ctx: TaskRunContext;
    state: AgentCheckpointState;
    datasetProfile: DatasetProfile;
    llmGateway: LlmGateway;
  }) => Promise<EtlExecutionDelegateResult>;
}

export interface OrchestrationOutcome {
  status: 'succeeded' | 'awaiting_clarification' | 'awaiting_confirmation';
  summary: string;
  answer: string;
  clarificationQuestion?: string;
  clarificationOptions?: string[];
  proposalId?: string;
  artifactId?: string;
  etlPlanId?: string;
  state: AgentCheckpointState;
}

async function withNodeTimeout<T>(nodeName: string, fn: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new AppError({
              code: 'db.timeout',
              message: `Agent node "${nodeName}" exceeded time budget.`,
              statusCode: 504,
              retryable: true,
            })
          );
        }, NODE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class AgentOrchestrator {
  private readonly db: DatabaseSync;
  private readonly runsRepo: AgentRunsRepository;
  private readonly connectionsRepo: ConnectionsRepository;
  private readonly filesRepo: FilesRepository;
  private readonly llmGateway: LlmGateway;
  private readonly delegates: OrchestratorDelegates;

  constructor(
    db: DatabaseSync,
    opts?: {
      llmTransport?: LlmTransport;
      delegates?: OrchestratorDelegates;
    }
  ) {
    this.db = db;
    this.runsRepo = new AgentRunsRepository(db);
    this.connectionsRepo = new ConnectionsRepository(db);
    this.filesRepo = new FilesRepository(db);
    this.llmGateway = new LlmGateway(db, opts?.llmTransport);
    this.delegates = opts?.delegates ?? {};
  }

  async run(params: {
    ctx: TaskRunContext;
    chatId: string | null;
    userPrompt: string;
    activeConnectionId?: string | null;
    activeDatasetId?: string | null;
    recentTurns?: ConversationTurn[];
    runningSummary?: string;
    clarificationReply?: string;
  }): Promise<OrchestrationOutcome> {
    const existing = this.runsRepo.getByTaskId(params.ctx.taskId);
    const state: AgentCheckpointState = existing?.state ?? {
      taskId: params.ctx.taskId,
      ownerId: params.ctx.ownerId,
      chatId: params.chatId,
      userPrompt: params.userPrompt,
      clarifications: [],
      sourceType: params.activeConnectionId
        ? 'connection'
        : params.activeDatasetId
          ? 'dataset'
          : null,
      sourceId: params.activeConnectionId ?? params.activeDatasetId ?? null,
      sourceName: null,
      completedNodes: [],
    };

    if (params.clarificationReply) {
      state.clarifications.push(params.clarificationReply);
      // Re-route cleanly incorporating clarification answer
      state.completedNodes = state.completedNodes.filter((n) => n !== 'router' && n !== 'clarify');
      delete state.intent;
      delete state.clarificationQuestion;
      delete state.clarificationOptions;
    }

    const assertActive = () => {
      if (params.ctx.checkCancelled()) {
        throw new AppError({
          code: 'task.already_cancelled',
          message: 'Task cancelled during orchestration.',
          statusCode: 409,
        });
      }
    };

    // Node 1: context_loader
    let schemaObjects: SchemaObject[] = [];
    let snapshotVersion = 1;
    let datasetProfile: DatasetProfile | null = null;
    let contextText = 'No active data source selected.';

    await withNodeTimeout('context_loader', async () => {
      assertActive();
      params.ctx.reportProgress(20, 'Loading schema and dataset context...');

      if (state.sourceType === 'connection' && state.sourceId) {
        const conn = this.connectionsRepo.getForOwner(state.ownerId, state.sourceId);
        state.sourceName = conn.name;
        state.dialect = conn.db_type;
        const snap = this.connectionsRepo.getLatestSchemaSnapshot(state.ownerId, conn.id);
        if (snap) {
          snapshotVersion = snap.version;
          state.snapshotVersion = snap.version;
          schemaObjects = JSON.parse(snap.objects_json) as SchemaObject[];
        }
        const selected = selectSchemaContext(
          schemaObjects,
          [state.userPrompt, ...state.clarifications].join(' ')
        );
        contextText = `Active Database Connection: ${conn.name} (${conn.db_type}), Snapshot v${snapshotVersion}\n${selected.text}`;
      } else if (state.sourceType === 'dataset' && state.sourceId) {
        const ds = this.filesRepo.getDatasetForOwner(state.ownerId, state.sourceId);
        state.sourceName = ds.name;
        datasetProfile = JSON.parse(ds.profile_json) as DatasetProfile;
        contextText = selectDatasetContext({
          datasetName: ds.name,
          worksheet: ds.worksheet,
          rowCount: ds.row_count,
          profile: datasetProfile,
        });
      }

      if (!state.completedNodes.includes('context_loader')) {
        state.completedNodes.push('context_loader');
      }
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'context_loader',
        state,
      });
    });

    const trimmedHistory = trimConversationHistory(
      params.recentTurns ?? [],
      params.runningSummary ?? ''
    );

    const combinedPrompt =
      state.clarifications.length > 0
        ? `${state.userPrompt}\n\nUser clarifications:\n${state.clarifications.map((c, i) => `${i + 1}. ${c}`).join('\n')}`
        : state.userPrompt;

    // Node 2: router
    if (!state.intent || !state.completedNodes.includes('router')) {
      await withNodeTimeout('router', async () => {
        assertActive();
        params.ctx.reportProgress(35, 'Classifying intent...');

        const historyBlock = trimmedHistory.recentTurns
          .map((t) => `${t.role.toUpperCase()}: ${t.content}`)
          .join('\n');

        const promptPayload = [
          `Data Context:\n${contextText}`,
          trimmedHistory.summary ? `Conversation Summary:\n${trimmedHistory.summary}` : '',
          historyBlock ? `Recent Messages:\n${historyBlock}` : '',
          `Current User Prompt:\n${combinedPrompt}`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const routed = await this.llmGateway.callStructured({
          taskId: state.taskId,
          userId: state.ownerId,
          taskClass: 'routing',
          promptVersion: PROMPT_VERSIONS.router,
          systemInstruction: SYSTEM_INSTRUCTIONS.router,
          userPrompt: promptPayload,
          zodSchema: RouterOutputSchema,
          jsonSchema: ROUTER_JSON_SCHEMA,
        });

        state.intent = routed.data.intent;
        state.clarificationQuestion = routed.data.clarification_question;
        state.clarificationOptions = routed.data.clarification_options;
        state.completedNodes.push('router');

        this.runsRepo.saveCheckpoint({
          taskId: state.taskId,
          graphVersion: GRAPH_VERSION,
          lastNode: 'router',
          state,
        });
      });
    }

    assertActive();

    // Conditional Route 1: clarify -> pause task cleanly
    if (state.intent === 'clarify') {
      const question =
        state.clarificationQuestion?.trim() ||
        'Could you clarify which table, columns, or time range you want to analyze?';
      state.clarificationQuestion = question;
      if (!state.completedNodes.includes('clarify')) {
        state.completedNodes.push('clarify');
      }
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'clarify',
        state,
      });
      return {
        status: 'awaiting_clarification',
        summary: 'Waiting for your clarification before proceeding.',
        answer: question,
        clarificationQuestion: question,
        clarificationOptions: state.clarificationOptions ?? [],
        state,
      };
    }

    // Conditional Route 2: unsupported
    if (state.intent === 'unsupported') {
      const msg =
        'I can help query your connected SQL databases, explore schemas, and run declarative ETL transforms on uploaded datasets. This request falls outside those data workspace capabilities.';
      state.answer = msg;
      state.completedNodes.push('unsupported');
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'unsupported',
        state,
      });
      return {
        status: 'succeeded',
        summary: 'Unsupported request handled safely.',
        answer: msg,
        state,
      };
    }

    // Conditional Route 3: schema_help
    if (state.intent === 'schema_help') {
      const helpRes = await withNodeTimeout('schema_helper', async () => {
        assertActive();
        params.ctx.reportProgress(65, 'Inspecting schema metadata...');
        const res = await this.llmGateway.callStructured({
          taskId: state.taskId,
          userId: state.ownerId,
          taskClass: 'summarisation',
          promptVersion: PROMPT_VERSIONS.schemaHelper,
          systemInstruction: SYSTEM_INSTRUCTIONS.schemaHelper,
          userPrompt: `Context:\n${contextText}\n\nQuestion:\n${combinedPrompt}`,
          zodSchema: SchemaHelpOutputSchema,
          jsonSchema: SCHEMA_HELP_JSON_SCHEMA,
        });
        return res.data;
      });

      state.answer = helpRes.answer;
      state.completedNodes.push('schema_helper');
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'schema_helper',
        state,
      });
      return {
        status: 'succeeded',
        summary: 'Schema guidance generated.',
        answer: helpRes.answer,
        state,
      };
    }

    // Conditional Route 4: sql
    if (state.intent === 'sql') {
      if (state.sourceType !== 'connection' || !state.sourceId) {
        const msg =
          'No database connection is selected for this chat. Please attach a database connection in the header source selector to run SQL queries.';
        state.answer = msg;
        state.completedNodes.push('respond');
        this.runsRepo.saveCheckpoint({
          taskId: state.taskId,
          graphVersion: GRAPH_VERSION,
          lastNode: 'respond',
          state,
        });
        return { status: 'succeeded', summary: 'No active database connection.', answer: msg, state };
      }

      if (!state.sqlDraft) {
        await withNodeTimeout('sql_generator', async () => {
          assertActive();
          params.ctx.reportProgress(55, 'Generating SQL proposal...');
          const res = await this.llmGateway.callStructured({
            taskId: state.taskId,
            userId: state.ownerId,
            taskClass: 'sql_generation',
            promptVersion: PROMPT_VERSIONS.sqlGenerator,
            systemInstruction: SYSTEM_INSTRUCTIONS.sqlGenerator,
            userPrompt: `Dialect: ${state.dialect}\n\n${contextText}\n\nUser Question:\n${combinedPrompt}`,
            zodSchema: SqlDraftOutputSchema,
            jsonSchema: SQL_DRAFT_JSON_SCHEMA,
          });
          state.sqlDraft = res.data;
          state.completedNodes.push('sql_generator');
          this.runsRepo.saveCheckpoint({
            taskId: state.taskId,
            graphVersion: GRAPH_VERSION,
            lastNode: 'sql_generator',
            state,
          });
        });
      }

      // Idempotency guard against duplicate execution if query_runs already recorded a succeeded run
      const existingQueryRun = this.db
        .prepare("SELECT id FROM query_runs WHERE task_id = ? AND status = 'succeeded' LIMIT 1")
        .get(state.taskId) as { id: string } | undefined;

      if (existingQueryRun && state.answer) {
        return {
          status: 'succeeded',
          summary: 'Query already executed (idempotent replay).',
          answer: state.answer,
          proposalId: state.proposalId,
          artifactId: state.artifactId,
          state,
        };
      }

      if (this.delegates.executeSqlRequest && state.sqlDraft) {
        const execOutcome = await withNodeTimeout('sql_execute', async () => {
          assertActive();
          params.ctx.reportProgress(75, 'Validating and executing SQL...');
          return this.delegates.executeSqlRequest!({
            ctx: params.ctx,
            state,
            schemaObjects,
            snapshotVersion,
            sqlDraft: state.sqlDraft!,
          });
        });

        state.proposalId = execOutcome.proposalId;
        state.artifactId = execOutcome.artifactId;
        state.answer = execOutcome.answer;
        state.completedNodes.push('sql_execute');

        // Advisory review node (never overrides deterministic validator rejections)
        await withNodeTimeout('review', async () => {
          assertActive();
          try {
            const rev = await this.llmGateway.callStructured({
              taskId: state.taskId,
              userId: state.ownerId,
              taskClass: 'review',
              promptVersion: PROMPT_VERSIONS.reviewer,
              systemInstruction: SYSTEM_INSTRUCTIONS.reviewer,
              userPrompt: `Question: ${combinedPrompt}\nSQL: ${state.sqlDraft!.sql_text}\nOutcome: ${execOutcome.summary}`,
              zodSchema: ReviewOutputSchema,
              jsonSchema: REVIEW_JSON_SCHEMA,
            });
            state.reviewNotes = rev.data.notes;
          } catch {
            // Advisory review errors do not fail a validated query result
          }
          state.completedNodes.push('review');
        });

        this.runsRepo.saveCheckpoint({
          taskId: state.taskId,
          graphVersion: GRAPH_VERSION,
          lastNode: 'respond',
          state,
        });

        return {
          status: execOutcome.status,
          summary: execOutcome.summary,
          answer: execOutcome.answer,
          proposalId: execOutcome.proposalId,
          artifactId: execOutcome.artifactId,
          state,
        };
      }

      state.answer = `Prepared SQL proposal:\n${state.sqlDraft?.sql_text ?? ''}`;
      state.completedNodes.push('respond');
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'respond',
        state,
      });
      return {
        status: 'succeeded',
        summary: 'SQL draft generated.',
        answer: state.answer,
        state,
      };
    }

    // Conditional Route 5: etl
    if (state.sourceType !== 'dataset' || !state.sourceId || !datasetProfile) {
      const msg =
        'No uploaded dataset is selected for this chat. Please attach a CSV, JSON, or Excel dataset to run ETL transformations.';
      state.answer = msg;
      state.completedNodes.push('respond');
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'respond',
        state,
      });
      return { status: 'succeeded', summary: 'No active dataset.', answer: msg, state };
    }

    if (this.delegates.executeEtlRequest) {
      const etlOutcome = await withNodeTimeout('etl_execute', async () => {
        assertActive();
        params.ctx.reportProgress(70, 'Planning and executing ETL transform...');
        return this.delegates.executeEtlRequest!({
          ctx: params.ctx,
          state,
          datasetProfile: datasetProfile!,
          llmGateway: this.llmGateway,
        });
      });

      state.etlPlanId = etlOutcome.etlPlanId;
      state.artifactId = etlOutcome.artifactId;
      state.answer = etlOutcome.answer;
      state.completedNodes.push('etl_execute', 'respond');
      this.runsRepo.saveCheckpoint({
        taskId: state.taskId,
        graphVersion: GRAPH_VERSION,
        lastNode: 'respond',
        state,
      });

      return {
        status: 'succeeded',
        summary: etlOutcome.summary,
        answer: etlOutcome.answer,
        etlPlanId: etlOutcome.etlPlanId,
        artifactId: etlOutcome.artifactId,
        state,
      };
    }

    state.answer = 'ETL plan step ready.';
    state.completedNodes.push('respond');
    this.runsRepo.saveCheckpoint({
      taskId: state.taskId,
      graphVersion: GRAPH_VERSION,
      lastNode: 'respond',
      state,
    });
    return { status: 'succeeded', summary: 'ETL request routed.', answer: state.answer, state };
  }
}
