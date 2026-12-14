import { GoogleGenAI } from '@google/genai';
import type { ZodType } from 'zod';
import { getSettings } from '../core/config.ts';
import { AppError } from '../core/errors.ts';
import type { AppDb } from '../db/database.ts';
import { AI_PROCESSING_SCOPE, ConsentsRepository } from './consentsRepo.ts';
import {
  LlmRegistryRepository,
  type LlmTaskClass,
  type ResolvedModelCandidate,
} from './llmRegistryRepo.ts';

export interface LlmTransportRequest {
  provider: ResolvedModelCandidate['provider'];
  model: ResolvedModelCandidate['model'];
  systemInstruction: string;
  userPrompt: string;
  responseJsonSchema?: Record<string, unknown>;
  timeoutMs: number;
}

export interface LlmTransportResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export type LlmTransport = (req: LlmTransportRequest) => Promise<LlmTransportResponse>;

interface CircuitState {
  consecutiveFailures: number;
  openUntilMs: number;
}

const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_OPEN_MS = 60_000;
const circuitBreakers = new Map<string, CircuitState>();

export function resetLlmCircuitBreakers(): void {
  circuitBreakers.clear();
}

export function getCircuitBreakerSnapshot(): Array<{
  provider_id: string;
  consecutive_failures: number;
  open: boolean;
  open_until: string | null;
}> {
  const now = Date.now();
  return [...circuitBreakers.entries()].map(([provider_id, s]) => ({
    provider_id,
    consecutive_failures: s.consecutiveFailures,
    open: s.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD && now < s.openUntilMs,
    open_until: s.openUntilMs > now ? new Date(s.openUntilMs).toISOString() : null,
  }));
}

function isCircuitOpen(providerId: string): boolean {
  const state = circuitBreakers.get(providerId);
  if (!state) return false;
  if (Date.now() >= state.openUntilMs) {
    // Allow half-open probe
    return false;
  }
  return state.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD;
}

function recordProviderSuccess(providerId: string): void {
  circuitBreakers.set(providerId, { consecutiveFailures: 0, openUntilMs: 0 });
}

function recordProviderFailure(providerId: string): void {
  const prev = circuitBreakers.get(providerId) ?? { consecutiveFailures: 0, openUntilMs: 0 };
  const nextFailures = prev.consecutiveFailures + 1;
  circuitBreakers.set(providerId, {
    consecutiveFailures: nextFailures,
    openUntilMs: nextFailures >= CIRCUIT_FAILURE_THRESHOLD ? Date.now() + CIRCUIT_OPEN_MS : 0,
  });
}

function isTransientError(err: unknown): boolean {
  if (err instanceof AppError && err.retryable) return true;
  if (err && typeof err === 'object') {
    const status = (err as { status?: number; statusCode?: number }).status ??
      (err as { statusCode?: number }).statusCode;
    if (status === 429 || status === 502 || status === 503 || status === 504) return true;
    const msg = String((err as { message?: string }).message ?? '').toLowerCase();
    if (
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('econnreset') ||
      msg.includes('rate limit') ||
      msg.includes('unavailable') ||
      msg.includes('503') ||
      msg.includes('429')
    ) {
      return true;
    }
  }
  return false;
}

async function defaultGeminiTransport(req: LlmTransportRequest): Promise<LlmTransportResponse> {
  const settings = getSettings();
  const apiKey = settings.geminiApiKey;
  if (!apiKey) {
    throw new AppError({
      code: 'llm.provider_unavailable',
      message: 'LLM API key is not configured on the server.',
      statusCode: 503,
      retryable: false,
    });
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('LLM request timed out')), req.timeoutMs);

  try {
    const response = await ai.models.generateContent({
      model: req.model.model_name,
      contents: req.userPrompt,
      config: {
        systemInstruction: req.systemInstruction,
        responseMimeType: 'application/json',
        ...(req.responseJsonSchema ? { responseJsonSchema: req.responseJsonSchema } : {}),
        abortSignal: controller.signal,
      },
    });

    const text = response.text ?? '';
    const usage = response.usageMetadata;
    return {
      text,
      inputTokens: usage?.promptTokenCount ?? Math.ceil(req.userPrompt.length / 4),
      outputTokens: usage?.candidatesTokenCount ?? Math.ceil(text.length / 4),
    };
  } finally {
    clearTimeout(timer);
  }
}

export class LlmGateway {
  private readonly consentsRepo: ConsentsRepository;
  private readonly registryRepo: LlmRegistryRepository;
  private readonly transport: LlmTransport;

  constructor(db: AppDb, transport?: LlmTransport) {
    this.consentsRepo = new ConsentsRepository(db);
    this.registryRepo = new LlmRegistryRepository(db);
    this.transport = transport ?? defaultGeminiTransport;
  }

  async callStructured<T>(params: {
    taskId: string;
    userId: string;
    taskClass: LlmTaskClass;
    promptVersion: string;
    systemInstruction: string;
    userPrompt: string;
    zodSchema: ZodType<T>;
    jsonSchema?: Record<string, unknown>;
  }): Promise<{
    data: T;
    modelName: string;
    providerId: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
  }> {
    const candidates = await this.registryRepo.selectCandidates(params.taskClass);
    if (candidates.length === 0) {
      throw new AppError({
        code: 'llm.provider_unavailable',
        message: `No enabled LLM model is configured for task class "${params.taskClass}".`,
        statusCode: 503,
        retryable: true,
      });
    }

    // Strict Consent Gate before dispatching to any external model provider
    const requiresExternalConsent = candidates.some((c) => c.provider.data_class === 'external');
    if (requiresExternalConsent) {
      const consent = await this.consentsRepo.getActiveConsent(params.userId, AI_PROCESSING_SCOPE);
      if (!consent) {
        throw new AppError({
          code: 'consent.required',
          message:
            'Consent for AI data processing is required before sending schema metadata or dataset summaries to the model.',
          statusCode: 403,
          retryable: false,
        });
      }
    }

    let firstFailureCallId: string | null = null;
    let lastError: unknown = null;

    for (const candidate of candidates) {
      if (candidate.provider.data_class === 'external') {
        const consent = await this.consentsRepo.getActiveConsent(params.userId, AI_PROCESSING_SCOPE);
        if (!consent) continue;
      }

      if (isCircuitOpen(candidate.provider.id)) {
        lastError = new AppError({
          code: 'llm.provider_unavailable',
          message: `Provider ${candidate.provider.name} circuit breaker is open.`,
          statusCode: 503,
          retryable: true,
        });
        continue;
      }

      const maxAttempts = Math.max(1, candidate.model.max_retries + 1);
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const started = Date.now();
        try {
          const raw = await this.transport({
            provider: candidate.provider,
            model: candidate.model,
            systemInstruction: params.systemInstruction,
            userPrompt: params.userPrompt,
            responseJsonSchema: params.jsonSchema,
            timeoutMs: candidate.model.timeout_ms,
          });

          const latencyMs = Date.now() - started;
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(raw.text);
          } catch {
            throw new AppError({
              code: 'llm.provider_unavailable',
              message: 'Model returned invalid JSON output.',
              statusCode: 502,
              retryable: false,
            });
          }

          const validated = params.zodSchema.safeParse(parsedJson);
          if (!validated.success) {
            throw new AppError({
              code: 'llm.provider_unavailable',
              message: `Model output failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid structure'}`,
              statusCode: 502,
              retryable: false,
            });
          }

          recordProviderSuccess(candidate.provider.id);
          await this.registryRepo.recordCallMetadata({
            taskId: params.taskId,
            providerId: candidate.provider.id,
            modelId: candidate.model.id,
            promptVersion: params.promptVersion,
            inputTokens: raw.inputTokens,
            outputTokens: raw.outputTokens,
            latencyMs,
            fallbackFromId: firstFailureCallId,
            errorCode: null,
          });

          return {
            data: validated.data,
            modelName: candidate.model.model_name,
            providerId: candidate.provider.id,
            inputTokens: raw.inputTokens,
            outputTokens: raw.outputTokens,
            latencyMs,
          };
        } catch (err) {
          const latencyMs = Date.now() - started;
          const errCode = err instanceof AppError ? err.code : 'llm.provider_unavailable';
          const callId = await this.registryRepo.recordCallMetadata({
            taskId: params.taskId,
            providerId: candidate.provider.id,
            modelId: candidate.model.id,
            promptVersion: params.promptVersion,
            inputTokens: 0,
            outputTokens: 0,
            latencyMs,
            fallbackFromId: firstFailureCallId,
            errorCode: errCode,
          });
          if (!firstFailureCallId) {
            firstFailureCallId = callId;
          }

          lastError = err;
          const transient = isTransientError(err);
          if (transient) {
            recordProviderFailure(candidate.provider.id);
          }

          // Only retry boundedly on transient errors
          if (!transient || attempt >= maxAttempts || isCircuitOpen(candidate.provider.id)) {
            break;
          }
        }
      }
    }

    if (lastError instanceof AppError) {
      throw lastError;
    }
    throw new AppError({
      code: 'llm.provider_unavailable',
      message: 'All configured LLM providers failed or are temporarily unavailable.',
      statusCode: 503,
      retryable: true,
    });
  }
}
