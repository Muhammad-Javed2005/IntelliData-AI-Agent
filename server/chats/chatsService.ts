import type { DatabaseSync } from 'node:sqlite';
import { selectDatasetContext } from '../agents/contextSelector.js';
import { AgentOrchestrator } from '../agents/orchestrator.js';
import { PROMPT_VERSIONS } from '../agents/prompts.js';
import { AppError } from '../core/errors.js';
import { EtlExecutor } from '../etl/etlExecutor.js';
import { ETL_PLAN_JSON_SCHEMA, TransformPlanSchema } from '../etl/transformIr.js';
import { AI_PROCESSING_SCOPE, ConsentsRepository } from '../llm/consentsRepo.js';
import type { LlmTransport } from '../llm/llmGateway.js';
import { LlmRegistryRepository } from '../llm/llmRegistryRepo.js';
import { SqlExecutor } from '../sqlops/sqlExecutor.js';
import { TasksRepository } from '../tasks/tasksRepo.js';
import { TasksService } from '../tasks/tasksService.js';
import { ChatsRepository } from './chatsRepo.js';

export class ChatsService {
  private readonly db: DatabaseSync;
  private readonly chatsRepo: ChatsRepository;
  private readonly tasksService: TasksService;
  private readonly tasksRepo: TasksRepository;
  private readonly consentsRepo: ConsentsRepository;
  private readonly llmRegistry: LlmRegistryRepository;
  private readonly sqlExecutor: SqlExecutor;
  private readonly etlExecutor: EtlExecutor;
  private readonly llmTransport?: LlmTransport;

  constructor(db: DatabaseSync, opts?: { llmTransport?: LlmTransport }) {
    this.db = db;
    this.chatsRepo = new ChatsRepository(db);
    this.tasksService = new TasksService(db);
    this.tasksRepo = new TasksRepository(db);
    this.consentsRepo = new ConsentsRepository(db);
    this.llmRegistry = new LlmRegistryRepository(db);
    this.sqlExecutor = new SqlExecutor(db);
    this.etlExecutor = new EtlExecutor(db);
    this.llmTransport = opts?.llmTransport;
  }

  async submitMessage(params: {
    ownerId: string;
    chatId: string;
    content: string;
    clarificationTaskId?: string;
    idempotencyKey?: string;
    correlationId: string;
    awaitCompletion?: boolean;
  }) {
    const chat = this.chatsRepo.getForOwner(params.ownerId, params.chatId);
    if (!chat.active_connection_id && !chat.active_dataset_id) {
      throw new AppError({
        code: 'chat.no_active_source',
        message: 'Attach a database connection or dataset to this chat before running queries or transforms.',
        statusCode: 400,
      });
    }

    // Fail fast on Consent Gate before adding message/task if external provider is active
    const candidates = this.llmRegistry.selectCandidates('routing');
    if (candidates.some((c) => c.provider.data_class === 'external')) {
      const consent = this.consentsRepo.getActiveConsent(params.ownerId, AI_PROCESSING_SCOPE);
      if (!consent) {
        throw new AppError({
          code: 'consent.required',
          message:
            'Consent for external AI data processing is required before sending your prompt.',
          statusCode: 403,
        });
      }
    }

    const userMsg = this.chatsRepo.appendMessage({
      chatId: chat.id,
      role: 'user',
      messageType: 'user',
      content: params.content,
    });

    // Auto-title chat from first user prompt if still generic
    if (
      chat.title === 'New Analysis' ||
      chat.title === 'Untitled Analysis'
    ) {
      const autoTitle = params.content.trim().slice(0, 60) + (params.content.trim().length > 60 ? '...' : '');
      this.chatsRepo.updateChat(params.ownerId, chat.id, { title: autoTitle });
    }

    let taskId: string;
    if (params.clarificationTaskId) {
      const existingTask = this.tasksRepo.findByIdForOwner(params.clarificationTaskId, params.ownerId);
      if (existingTask.chat_id !== chat.id || existingTask.status !== 'awaiting_clarification') {
        throw new AppError({
          code: 'proposal.invalid_state',
          message: 'Referenced clarification task is no longer awaiting clarification.',
          statusCode: 409,
        });
      }
      this.tasksService.transition(existingTask.id, 'queued', {
        summary: 'Clarification received; resuming...',
      });
      taskId = existingTask.id;
    } else {
      const { task } = this.tasksService.enqueueTask({
        ownerId: params.ownerId,
        chatId: chat.id,
        type: chat.active_connection_id ? 'sql_analysis' : 'etl_pipeline',
        queue: chat.active_connection_id ? 'sql' : 'etl',
        idempotencyKey: params.idempotencyKey,
        summary: 'Queued chat request...',
        correlationId: params.correlationId,
      });
      taskId = task.id;
    }

    const historyTurns = this.chatsRepo
      .listMessages(chat.id)
      .filter((m) => m.id !== userMsg.id)
      .map((m) => ({ role: m.role, content: m.content }));

    const orchestrator = new AgentOrchestrator(this.db, {
      llmTransport: this.llmTransport,
      delegates: {
        executeSqlRequest: async ({ ctx, state, schemaObjects, snapshotVersion, sqlDraft }) => {
          const res = await this.sqlExecutor.processDraftSql({
            ownerId: ctx.ownerId,
            taskId: ctx.taskId,
            connectionId: state.sourceId!,
            sqlText: sqlDraft.sql_text,
            explanation: sqlDraft.explanation,
            schemaObjects,
            snapshotVersion,
          });
          return res;
        },
        executeEtlRequest: async ({ ctx, state, datasetProfile, llmGateway }) => {
          const dsContext = selectDatasetContext({
            datasetName: state.sourceName ?? 'dataset',
            worksheet: 'default',
            rowCount: 0,
            profile: datasetProfile,
          });
          const planned = await llmGateway.callStructured({
            taskId: ctx.taskId,
            userId: ctx.ownerId,
            taskClass: 'etl_planning',
            promptVersion: PROMPT_VERSIONS.etlPlanner,
            systemInstruction: `You are the declarative ETL planner for IntelliData-AI.
Output a valid Transform IR JSON plan using operations: select, rename, cast, filter, sort, deduplicate, fillna, derive, group_by, join, limit.
Only reference columns present in the supplied dataset profile. Never generate Python/JS code.`,
            userPrompt: `${dsContext}\n\nUser ETL Request:\n${state.userPrompt}${
              state.clarifications.length > 0 ? `\nClarifications: ${state.clarifications.join('; ')}` : ''
            }`,
            zodSchema: TransformPlanSchema,
            jsonSchema: ETL_PLAN_JSON_SCHEMA,
          });

          const etlRes = await this.etlExecutor.executePlan({
            ownerId: ctx.ownerId,
            taskId: ctx.taskId,
            primaryDatasetId: state.sourceId!,
            rawPlan: planned.data,
          });

          return {
            status: 'succeeded',
            summary: etlRes.summary,
            answer: `${planned.data.summary}\n\nTransformed ${etlRes.inputRows.toLocaleString()} input rows into ${etlRes.outputRows.toLocaleString()} output rows in ${etlRes.durationMs} ms.`,
            etlPlanId: etlRes.etlPlanId,
            artifactId: etlRes.artifactId,
          };
        },
      },
    });

    const bgPromise = this.tasksService.runBackground(taskId, async (ctx) => {
      try {
        const outcome = await orchestrator.run({
          ctx,
          chatId: chat.id,
          userPrompt: params.content,
          activeConnectionId: chat.active_connection_id,
          activeDatasetId: chat.active_dataset_id,
          recentTurns: historyTurns,
          runningSummary: chat.running_summary,
          clarificationReply: params.clarificationTaskId ? params.content : undefined,
        });

        if (ctx.checkCancelled()) {
          return { status: 'cancelled', summary: 'Cancelled by user.' };
        }

        if (outcome.status === 'awaiting_clarification') {
          this.chatsRepo.appendMessage({
            chatId: chat.id,
            role: 'assistant',
            messageType: 'clarification',
            content: outcome.clarificationQuestion ?? outcome.answer,
            taskId: ctx.taskId,
            metadata: {
              options: outcome.clarificationOptions ?? [],
            },
          });
        } else if (outcome.status === 'awaiting_confirmation') {
          this.chatsRepo.appendMessage({
            chatId: chat.id,
            role: 'assistant',
            messageType: 'proposal',
            content: outcome.answer,
            taskId: ctx.taskId,
            metadata: {
              proposal_id: outcome.proposalId ?? null,
              review_notes: outcome.state.reviewNotes ?? null,
            },
          });
        } else if (outcome.artifactId) {
          this.chatsRepo.appendMessage({
            chatId: chat.id,
            role: 'assistant',
            messageType: 'result',
            content: outcome.answer,
            taskId: ctx.taskId,
            metadata: {
              artifact_id: outcome.artifactId,
              proposal_id: outcome.proposalId ?? null,
              etl_plan_id: outcome.etlPlanId ?? null,
              sql_text: outcome.state.sqlDraft?.sql_text ?? null,
              review_notes: outcome.state.reviewNotes ?? null,
            },
          });
        } else {
          this.chatsRepo.appendMessage({
            chatId: chat.id,
            role: 'assistant',
            messageType: 'assistant',
            content: outcome.answer,
            taskId: ctx.taskId,
            metadata: {
              review_notes: outcome.state.reviewNotes ?? null,
            },
          });
        }

        return {
          status: outcome.status,
          summary: outcome.summary,
          detail: {
            artifact_id: outcome.artifactId ?? null,
            proposal_id: outcome.proposalId ?? null,
          },
        };
      } catch (err) {
        if (!ctx.checkCancelled()) {
          const msg = err instanceof Error ? err.message : 'Unable to complete request.';
          this.chatsRepo.appendMessage({
            chatId: chat.id,
            role: 'assistant',
            messageType: 'assistant',
            content: `Request could not be completed: ${msg}`,
            taskId: ctx.taskId,
            metadata: {
              error_code: err instanceof AppError ? err.code : 'internal.error',
            },
          });
        }
        throw err;
      }
    });

    if (params.awaitCompletion) {
      await bgPromise;
    }

    return {
      user_message: userMsg,
      task: this.tasksRepo.findById(taskId)!,
    };
  }
}
