import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from '../server/app.ts';
import { createExpiringDownloadToken } from '../server/adapters/storage.ts';
import { ChatsService } from '../server/chats/chatsService.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { clearRateLimits } from '../server/core/rateLimit.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import { sweepExpiredResources } from '../server/files/retention.ts';
import type { LlmTransport } from '../server/llm/llmGateway.ts';
import { registerV1Routes } from '../server/routes.ts';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';

async function createVerifiedUser(email: string, password = 'StrongPassword123!') {
  const reg = await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password, display_name: email.split('@')[0] }),
  });
  expect(reg.status).toBe(201);

  const outbox = (await (
    await fetch(`${baseUrl}/v1/auth/dev-mail?email=${encodeURIComponent(email)}`)
  ).json()) as {
    items: Array<{ recipient_email: string; purpose: string; action_url: string }>;
  };
  const item = outbox.items.find((m) => m.recipient_email === email && m.purpose === 'verify_email')!;
  const token = new URL(item.action_url).searchParams.get('token');
  const verifyRes = await fetch(`${baseUrl}/v1/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ token }),
  });
  expect(verifyRes.status).toBe(200);

  const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password }),
  });
  const loginBody = (await loginRes.json()) as { access_token: string; user: { id: string } };
  return {
    token: loginBody.access_token,
    userId: loginBody.user.id,
  };
}

describe('Phase 9: Chat History, Results & Exports', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-phase9-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    process.env.JWT_SIGNING_SECRET = 'phase9-jwt-signing-secret-must-be-32bytes';
    process.env.KEY_ENCRYPTION_SECRET = 'phase9-kek-secret-must-be-at-least-32b';
    resetSettingsCache();
    clearRateLimits();

    const app = createApiApp((v1) => registerV1Routes(v1));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('runs end-to-end SQL chat journey, source switch, ETL chat journey, pagination & signed downloads', async () => {
    const userA = await createVerifiedUser('pilot_a@example.com');
    const userB = await createVerifiedUser('pilot_b@example.com');

    // Grant AI consent for userA
    const consentRes = await fetch(`${baseUrl}/v1/me/consents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ scope: 'ai_data_processing' }),
    });
    expect(consentRes.status).toBe(201);

    // Provision Sample SQLite DB
    const sampleRes = await fetch(`${baseUrl}/v1/connections/sample-sqlite`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(sampleRes.status).toBe(201);
    const sampleBody = (await sampleRes.json()) as { connection: { id: string } };
    const connId = sampleBody.connection.id;

    // Create chat with no source -> reject prompt with chat.no_active_source
    const emptyChatRes = await fetch(`${baseUrl}/v1/chats`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ title: 'New Analysis' }),
    });
    expect(emptyChatRes.status).toBe(201);
    const emptyChat = (await emptyChatRes.json()) as { chat: { id: string } };
    const chatId = emptyChat.chat.id;

    const noSrcRes = await fetch(`${baseUrl}/v1/chats/${chatId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ content: 'List customers' }),
    });
    expect(noSrcRes.status).toBe(400);
    const noSrcErr = (await noSrcRes.json()) as { error: { code: string } };
    expect(noSrcErr.error.code).toBe('chat.no_active_source');

    // Attach Sample SQLite DB -> emits system notice
    const attachDbRes = await fetch(`${baseUrl}/v1/chats/${chatId}/active-connection`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ connection_id: connId }),
    });
    expect(attachDbRes.status).toBe(200);
    const attachDb = (await attachDbRes.json()) as { notice_message: { message_type: string } };
    expect(attachDb.notice_message.message_type).toBe('system');

    // Mock LLM transport for SQL pilot journey
    const sqlMockTransport: LlmTransport = async (req) => {
      if (req.systemInstruction.includes('intent router')) {
        return {
          text: JSON.stringify({
            intent: 'sql',
            reasoning: 'User wants to list rows from customers table.',
            confidence: 0.96,
          }),
          inputTokens: 40,
          outputTokens: 20,
        };
      }
      if (req.systemInstruction.includes('SQL generation specialist')) {
        return {
          text: JSON.stringify({
            sql_text: 'SELECT customer_id, full_name, segment FROM customers ORDER BY customer_id ASC',
            explanation: 'Lists customers sorted by ID.',
            target_objects: ['customers'],
            estimated_risk: 'low',
          }),
          inputTokens: 80,
          outputTokens: 35,
        };
      }
      return {
        text: JSON.stringify({
          approved: true,
          notes: 'Read query looks safe.',
          concerns: [],
        }),
        inputTokens: 30,
        outputTokens: 15,
      };
    };

    const chatsSvc = new ChatsService(getAppDb(), { llmTransport: sqlMockTransport });
    const sqlRun = await chatsSvc.submitMessage({
      ownerId: userA.userId,
      chatId,
      content: 'Show all customers by id',
      correlationId: 'corr-sql-1',
      awaitCompletion: true,
    });
    expect(sqlRun.task.status).toBe('succeeded');

    // Fetch chat history & verify auto-title + result message + artifact
    const threadRes = await fetch(`${baseUrl}/v1/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(threadRes.status).toBe(200);
    const threadBody = (await threadRes.json()) as {
      chat: { title: string };
      messages: Array<{ message_type: string; metadata: Record<string, unknown> }>;
    };
    expect(threadBody.chat.title).toBe('Show all customers by id');
    const resultMsg = threadBody.messages.find((m) => m.message_type === 'result')!;
    expect(resultMsg).toBeTruthy();
    const sqlArtifactId = resultMsg.metadata.artifact_id as string;
    expect(sqlArtifactId).toBeTruthy();

    // Paginate rows
    const page1Res = await fetch(`${baseUrl}/v1/results/${sqlArtifactId}/rows?offset=0&limit=2`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as { rows: unknown[]; total_rows: number };
    expect(page1.rows.length).toBe(2);
    expect(page1.total_rows).toBeGreaterThanOrEqual(3);

    // Download link + stream CSV
    const linkRes = await fetch(`${baseUrl}/v1/results/${sqlArtifactId}/download-link`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(linkRes.status).toBe(200);
    const linkBody = (await linkRes.json()) as { download_url: string };
    const dlRes = await fetch(`${baseUrl}${linkBody.download_url}`);
    expect(dlRes.status).toBe(200);
    const csvText = await dlRes.text();
    expect(csvText).toContain('full_name');

    // Expired signed download token -> 403
    const expired = createExpiringDownloadToken({
      ownerId: userA.userId,
      resourceType: 'artifact',
      resourceId: sqlArtifactId,
      ttlSeconds: -10,
    });
    const expiredDl = await fetch(
      `${baseUrl}/v1/results/${sqlArtifactId}/download?token=${encodeURIComponent(expired.token)}`
    );
    expect(expiredDl.status).toBe(403);

    // Upload CSV dataset & switch active source -> ETL pilot journey
    const csvData = Buffer.from('region,amount\nnorth,100\nsouth,250\nnorth,150\n', 'utf8');
    const upInitRes = await fetch(`${baseUrl}/v1/uploads`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({
        file_name: 'sales.csv',
        size_bytes: csvData.length,
        content_type: 'text/csv',
      }),
    });
    expect(upInitRes.status).toBe(201);
    const upInit = (await upInitRes.json()) as { session_id: string };
    const sid = upInit.session_id;

    const upPartRes = await fetch(`${baseUrl}/v1/uploads/${sid}/parts/1`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/octet-stream',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: csvData,
    });
    expect(upPartRes.status).toBe(200);

    const upDoneRes = await fetch(`${baseUrl}/v1/uploads/${sid}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(upDoneRes.status).toBe(200);
    const upDone = (await upDoneRes.json()) as { dataset: { id: string } };
    const datasetId = upDone.dataset.id;

    const switchRes = await fetch(`${baseUrl}/v1/chats/${chatId}/active-connection`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${userA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ dataset_id: datasetId }),
    });
    expect(switchRes.status).toBe(200);
    const switchBody = (await switchRes.json()) as {
      chat: { active_dataset_id: string | null; active_connection_id: string | null };
    };
    expect(switchBody.chat.active_dataset_id).toBe(datasetId);
    expect(switchBody.chat.active_connection_id).toBeNull();

    const etlMockTransport: LlmTransport = async (req) => {
      if (req.systemInstruction.includes('intent router')) {
        return {
          text: JSON.stringify({
            intent: 'etl',
            reasoning: 'User wants to filter and derive a column on the uploaded CSV dataset.',
            confidence: 0.95,
          }),
          inputTokens: 30,
          outputTokens: 15,
        };
      }
      if (req.systemInstruction.includes('independent quality reviewer')) {
        return {
          text: JSON.stringify({
            approved: true,
            notes: 'Transform plan is valid.',
            concerns: [],
          }),
          inputTokens: 25,
          outputTokens: 12,
        };
      }
      return {
        text: JSON.stringify({
          summary: 'Filter north region and double amount',
          output_format: 'csv',
          steps: [
            { op: 'filter', expression: 'region == "north"' },
            { op: 'derive', target_column: 'doubled', expression: 'amount * 2' },
            { op: 'sort', by: [{ column: 'amount', direction: 'desc' }] },
          ],
        }),
        inputTokens: 60,
        outputTokens: 45,
      };
    };

    const etlChatsSvc = new ChatsService(getAppDb(), { llmTransport: etlMockTransport });
    const etlRun = await etlChatsSvc.submitMessage({
      ownerId: userA.userId,
      chatId,
      content: 'Keep only north rows and double the amount',
      correlationId: 'corr-etl-1',
      awaitCompletion: true,
    });
    expect(etlRun.task.status).toBe('succeeded');

    const threadAfterRes = await fetch(`${baseUrl}/v1/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const threadAfterEtl = (await threadAfterRes.json()) as {
      messages: Array<{ message_type: string; metadata: Record<string, unknown> }>;
    };
    const resultMsgs = threadAfterEtl.messages.filter((m) => m.message_type === 'result');
    expect(resultMsgs.length).toBe(2);
    const etlArtifactId = resultMsgs[1].metadata.artifact_id as string;

    const etlRowsRes = await fetch(`${baseUrl}/v1/results/${etlArtifactId}/rows`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(etlRowsRes.status).toBe(200);
    const etlRows = (await etlRowsRes.json()) as {
      total_rows: number;
      rows: Array<{ doubled: number }>;
    };
    expect(etlRows.total_rows).toBe(2);
    expect(etlRows.rows[0].doubled).toBe(300);

    // Cross-owner denial across chat -> task -> result -> download-link (404)
    const bChat = await fetch(`${baseUrl}/v1/chats/${chatId}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(bChat.status).toBe(404);

    const bTask = await fetch(`${baseUrl}/v1/tasks/${etlRun.task.id}`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(bTask.status).toBe(404);

    const bResult = await fetch(`${baseUrl}/v1/results/${etlArtifactId}/rows`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    expect(bResult.status).toBe(404);

    const bLink = await fetch(`${baseUrl}/v1/results/${etlArtifactId}/download-link`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(bLink.status).toBe(404);

    // Retention sweep removes expired artifact cleanly
    await getAppDb().run(
      'UPDATE result_artifacts SET expires_at = ? WHERE id = ?',
      new Date(Date.now() - 60_000).toISOString(),
      sqlArtifactId
    );
    const sweep = await sweepExpiredResources(getAppDb());
    expect(sweep.expiredArtifactsRemoved).toBeGreaterThanOrEqual(1);

    const goneResult = await fetch(`${baseUrl}/v1/results/${sqlArtifactId}`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(goneResult.status).toBe(404);
  });
});
