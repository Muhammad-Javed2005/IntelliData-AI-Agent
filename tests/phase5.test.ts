import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { z } from 'zod';
import { createApiApp } from '../server/app.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { AppError } from '../server/core/errors.ts';
import { clearRateLimits } from '../server/core/rateLimit.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import { LlmGateway, resetLlmCircuitBreakers } from '../server/llm/llmGateway.ts';
import { LlmRegistryRepository } from '../server/llm/llmRegistryRepo.ts';
import { registerV1Routes } from '../server/routes.ts';
import { TasksService } from '../server/tasks/tasksService.ts';

describe('Phase 5 · Task Service, Workers & LLM Gateway', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let tokenA: string;
  let userAId: string;
  let tokenB: string;

  async function registerAndLogin(email: string): Promise<{ token: string; userId: string }> {
    await fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'ValidPassword123!' }),
    });
    const mail = (await (
      await fetch(`${baseUrl}/v1/auth/dev-mail?email=${encodeURIComponent(email)}`)
    ).json()) as { items: Array<{ action_url: string }> };
    const tok = new URL(mail.items[0].action_url).searchParams.get('token');
    await fetch(`${baseUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tok }),
    });
    const login = (await (
      await fetch(`${baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'ValidPassword123!' }),
      })
    ).json()) as { access_token: string; user: { id: string } };
    return { token: login.access_token, userId: login.user.id };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p5-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    resetSettingsCache();
    clearRateLimits();

    const app = createApiApp((v1) => registerV1Routes(v1));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const a = await registerAndLogin('taska@example.com');
    tokenA = a.token;
    userAId = a.userId;

    const b = await registerAndLogin('taskb@example.com');
    tokenB = b.token;
  });

  beforeEach(() => {
    resetLlmCircuitBreakers();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('blocks external LLM calls without consent, grants/withdraws consent cleanly, and logs metadata only', async () => {
    const db = getAppDb();
    const tasksService = new TasksService(db);
    const { task } = await tasksService.enqueueTask({
      ownerId: userAId,
      type: 'sql_generation',
      correlationId: 'corr-consent-1',
    });

    const schema = z.object({ intent: z.string(), sql: z.string() });
    let outboundCalls = 0;
    const gw = new LlmGateway(db, async () => {
      outboundCalls += 1;
      return {
        text: JSON.stringify({ intent: 'sql', sql: 'SELECT 1' }),
        inputTokens: 42,
        outputTokens: 12,
      };
    });

    // Without consent -> consent.required, zero outbound calls
    await expect(
      gw.callStructured({
        taskId: task.id,
        userId: userAId,
        taskClass: 'routing',
        promptVersion: 'router@v1',
        systemInstruction: 'Route',
        userPrompt: 'SECRET_PROMPT_STRING_SHOULD_NOT_BE_LOGGED',
        zodSchema: schema,
      })
    ).rejects.toMatchObject({ code: 'consent.required' });
    expect(outboundCalls).toBe(0);

    // Grant consent via HTTP API
    const grantRes = await fetch(`${baseUrl}/v1/me/consents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'ai_data_processing' }),
    });
    expect(grantRes.status).toBe(201);

    const ok = await gw.callStructured({
      taskId: task.id,
      userId: userAId,
      taskClass: 'routing',
      promptVersion: 'router@v1',
      systemInstruction: 'Route',
      userPrompt: 'SECRET_PROMPT_STRING_SHOULD_NOT_BE_LOGGED',
      zodSchema: schema,
    });
    expect(ok.data.intent).toBe('sql');
    expect(outboundCalls).toBe(1);

    // Verify llm_calls stores metadata only (no prompt or completion columns)
    const callRows = await db.all<Record<string, unknown>>(
      'SELECT * FROM llm_calls WHERE task_id = ?',
      task.id
    );
    expect(callRows.length).toBe(1);
    expect(callRows[0].prompt_version).toBe('router@v1');
    expect(JSON.stringify(callRows[0])).not.toContain('SECRET_PROMPT_STRING_SHOULD_NOT_BE_LOGGED');

    // Withdraw consent -> blocks again
    const delRes = await fetch(`${baseUrl}/v1/me/consents/ai_data_processing`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(delRes.status).toBe(200);
    await expect(
      gw.callStructured({
        taskId: task.id,
        userId: userAId,
        taskClass: 'routing',
        promptVersion: 'router@v1',
        systemInstruction: 'Route',
        userPrompt: 'hello',
        zodSchema: schema,
      })
    ).rejects.toMatchObject({ code: 'consent.required' });
  });

  it('opens circuit breaker on repeated provider failures, falls back, and rejects invalid schema output', async () => {
    const db = getAppDb();
    // Re-grant consent
    await fetch(`${baseUrl}/v1/me/consents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'ai_data_processing' }),
    });

    // Seed a secondary enabled provider + model so fallback can succeed when primary provider opens circuit
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO llm_providers (id, name, kind, base_url_ref, data_class, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      'prov_fallback',
      'Fallback Provider',
      'google_genai',
      'env:GEMINI_API_KEY',
      'external',
      1,
      now
    );
    await db.run(
      `INSERT INTO llm_models
       (id, provider_id, model_name, task_classes_json, capabilities_json, timeout_ms, max_retries, cost_tier, enabled, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      'mod_fallback_routing',
      'prov_fallback',
      'gemini-3.5-flash-lite',
      JSON.stringify(['routing']),
      '{}',
      5000,
      1,
      'low',
      1,
      0
    );

    const tasksService = new TasksService(db);
    const { task } = await tasksService.enqueueTask({
      ownerId: userAId,
      type: 'chat_turn',
      correlationId: 'corr-cb-1',
    });

    let primaryAttempts = 0;
    const gw = new LlmGateway(db, async (req) => {
      if (req.provider.id === 'prov_google_gemini') {
        primaryAttempts += 1;
        throw new AppError({
          code: 'llm.provider_unavailable',
          message: 'Simulated 503 upstream',
          statusCode: 503,
          retryable: true,
        });
      }
      return {
        text: JSON.stringify({ intent: 'schema_help' }),
        inputTokens: 10,
        outputTokens: 5,
      };
    });

    const schema = z.object({ intent: z.string() });
    const res1 = await gw.callStructured({
      taskId: task.id,
      userId: userAId,
      taskClass: 'routing',
      promptVersion: 'router@v1',
      systemInstruction: 'sys',
      userPrompt: 'help',
      zodSchema: schema,
    });
    expect(res1.providerId).toBe('prov_fallback');
    expect(primaryAttempts).toBe(3); // 1 initial + 2 retries opened the circuit

    // Second call should skip prov_google_gemini immediately because circuit is open
    const attemptsBefore = primaryAttempts;
    const res2 = await gw.callStructured({
      taskId: task.id,
      userId: userAId,
      taskClass: 'routing',
      promptVersion: 'router@v1',
      systemInstruction: 'sys',
      userPrompt: 'help 2',
      zodSchema: schema,
    });
    expect(res2.providerId).toBe('prov_fallback');
    expect(primaryAttempts).toBe(attemptsBefore);

    // Invalid schema output fails closed
    const badGw = new LlmGateway(db, async () => ({
      text: JSON.stringify({ wrong_field: 123 }),
      inputTokens: 5,
      outputTokens: 5,
    }));
    resetLlmCircuitBreakers();
    await expect(
      badGw.callStructured({
        taskId: task.id,
        userId: userAId,
        taskClass: 'routing',
        promptVersion: 'router@v1',
        systemInstruction: 'sys',
        userPrompt: 'help 3',
        zodSchema: schema,
      })
    ).rejects.toMatchObject({ code: 'llm.provider_unavailable' });

    // Clean up extra test provider so default model order remains pristine
    const reg = new LlmRegistryRepository(db);
    await reg.updateProviderEnabled('prov_fallback', false);
  });

  it('enforces idempotency, concurrency limits, owner isolation, and discards late output on cancellation', async () => {
    const db = getAppDb();
    const service = new TasksService(db);

    // Idempotency deduplication
    const first = await service.enqueueTask({
      ownerId: userAId,
      type: 'sql_query',
      idempotencyKey: 'idem-key-1',
      correlationId: 'corr-1',
    });
    const second = await service.enqueueTask({
      ownerId: userAId,
      type: 'sql_query',
      idempotencyKey: 'idem-key-1',
      correlationId: 'corr-2',
    });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.task.id).toBe(first.task.id);

    // Cancel running task mid-flight & ensure late response is discarded (ER-013)
    let releaseWork!: () => void;
    const workGate = new Promise<void>((resolve) => {
      releaseWork = resolve;
    });
    let startedResolve!: () => void;
    const workStarted = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });

    const bgPromise = service.runBackground(first.task.id, async () => {
      startedResolve();
      await workGate;
      return { status: 'succeeded', summary: 'Should be discarded!' };
    });

    await workStarted;

    // Cross-user access denied (404)
    const crossGet = await fetch(`${baseUrl}/v1/tasks/${first.task.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(crossGet.status).toBe(404);

    // Owner requests cancellation while task is running
    const cancelRes = await fetch(`${baseUrl}/v1/tasks/${first.task.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(cancelRes.status).toBe(200);

    // Release simulated worker -> TasksService must discard late 'succeeded' outcome
    releaseWork();
    const finalTask = await bgPromise;
    expect(finalTask?.status).toBe('cancelled');

    // Clear any leftover queued test tasks for userAId before testing concurrency ceiling of 3
    const existing = await service.listTasks(userAId, { status: 'queued' });
    for (const row of existing.items) {
      await service.cancelTask(row.id, userAId);
    }

    // Concurrency limit check (max_concurrent_tasks_per_user defaults to 3)
    const activeIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const t = await service.enqueueTask({
        ownerId: userAId,
        type: 'sql_query',
        correlationId: `corr-conc-${i}`,
      });
      activeIds.push(t.task.id);
    }
    await expect(
      service.enqueueTask({
        ownerId: userAId,
        type: 'sql_query',
        correlationId: 'corr-conc-over',
      })
    ).rejects.toThrowError(/active tasks/);

    for (const id of activeIds) {
      await service.cancelTask(id, userAId);
    }

    // List tasks via HTTP endpoint
    const listRes = await fetch(`${baseUrl}/v1/tasks`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { items: unknown[]; total: number };
    expect(listBody.total).toBeGreaterThanOrEqual(4);
  });
});
