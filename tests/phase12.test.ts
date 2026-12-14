import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from '../server/app.ts';
import { ChatsService } from '../server/chats/chatsService.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { clearRateLimits } from '../server/core/rateLimit.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import type { LlmTransport } from '../server/llm/llmGateway.ts';
import { registerV1Routes } from '../server/routes.ts';
import { TasksService } from '../server/tasks/tasksService.ts';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';

async function registerAndLogin(email: string, password = 'StrongPassword123!') {
  await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password }),
  });

  const outbox = (await (
    await fetch(`${baseUrl}/v1/auth/dev-mail?email=${encodeURIComponent(email)}`)
  ).json()) as { items: Array<{ purpose: string; action_url: string }> };
  const vTok = new URL(outbox.items.find((m) => m.purpose === 'verify_email')!.action_url).searchParams.get('token');
  await fetch(`${baseUrl}/v1/auth/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ token: vTok }),
  });

  const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password }),
  });
  const login = (await loginRes.json()) as { access_token: string; user: { id: string; role: string } };
  return { token: login.access_token, userId: login.user.id, role: login.user.role };
}

describe('Phase 12: Production Release (Admin Console, Confirmed SQL Writes E2E & SSE)', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p12-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    process.env.JWT_SIGNING_SECRET = 'phase12-jwt-signing-secret-must-be-32b';
    process.env.KEY_ENCRYPTION_SECRET = 'phase12-kek-secret-must-be-32bytes00';
    process.env.ADMIN_PASSCODE = 'super-admin-passcode-2026';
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
    delete process.env.ADMIN_PASSCODE;
    resetSettingsCache();
  });

  it('enforces admin RBAC, supports admin governance/allowlist/KEK rotation, and live-toggles sql_writes for confirmed DML execution', async () => {
    const adminRes = await fetch(`${baseUrl}/v1/auth/admin-bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
      body: JSON.stringify({
        email: 'admin_p12@example.com',
        password: 'AdminPassword123!',
        display_name: 'Root Admin',
        passcode: 'super-admin-passcode-2026',
      }),
    });
    expect(adminRes.status).toBe(201);

    const adminLoginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
      body: JSON.stringify({ email: 'admin_p12@example.com', password: 'AdminPassword123!' }),
    });
    const adminLogin = (await adminLoginRes.json()) as { access_token: string; user: { id: string; role: string } };
    expect(adminLogin.user.role).toBe('admin');
    const adminToken = adminLogin.access_token;

    const regularUser = await registerAndLogin('analyst_p12@example.com');
    const badUser = await registerAndLogin('suspended_p12@example.com');

    // Non-admin denied on /v1/admin/* -> 403
    const deniedAdmin = await fetch(`${baseUrl}/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${regularUser.token}` },
    });
    expect(deniedAdmin.status).toBe(403);

    // Admin overview, user list, disallow generated_code_etl=true
    const ov = await fetch(`${baseUrl}/v1/admin/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(ov.status).toBe(200);

    const badFlag = await fetch(`${baseUrl}/v1/admin/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ generated_code_etl: true }),
    });
    expect(badFlag.status).toBe(403);

    // Admin suspends badUser -> badUser access blocked immediately (403)
    const susp = await fetch(`${baseUrl}/v1/admin/users/${badUser.userId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ status: 'suspended' }),
    });
    expect(susp.status).toBe(200);

    const blockedAfterSusp = await fetch(`${baseUrl}/v1/me`, {
      headers: { Authorization: `Bearer ${badUser.token}` },
    });
    expect(blockedAfterSusp.status).toBe(403);

    // Allowlist CRUD + KEK rotation + Maintenance sweep
    const addAllow = await fetch(`${baseUrl}/v1/admin/allowlist`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ host_pattern: 'warehouse.corp.internal', reason: 'Approved internal warehouse' }),
    });
    expect(addAllow.status).toBe(201);
    const allowId = ((await addAllow.json()) as { entry: { id: string } }).entry.id;

    const delAllow = await fetch(`${baseUrl}/v1/admin/allowlist/${allowId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(delAllow.status).toBe(204);

    const rotRes = await fetch(`${baseUrl}/v1/admin/security/rotate-dek-kek`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({}),
    });
    expect(rotRes.status).toBe(200);

    // Toggle sql_writes = true and verify confirmed DML write E2E through chat -> proposal -> confirm
    const enableWrites = await fetch(`${baseUrl}/v1/admin/settings`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ sql_writes: true }),
    });
    expect(enableWrites.status).toBe(200);

    await fetch(`${baseUrl}/v1/me/consents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regularUser.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ scope: 'ai_data_processing' }),
    });

    const sampleRes = await fetch(`${baseUrl}/v1/connections/sample-sqlite`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regularUser.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    const connId = ((await sampleRes.json()) as { connection: { id: string } }).connection.id;

    const chatRes = await fetch(`${baseUrl}/v1/chats`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regularUser.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ title: 'Write Workflow', active_connection_id: connId }),
    });
    const chatId = ((await chatRes.json()) as { chat: { id: string } }).chat.id;

    const writeTransport: LlmTransport = async (req) => {
      if (req.systemInstruction.includes('intent router')) {
        return {
          text: JSON.stringify({ intent: 'sql', reasoning: 'Update customer segment', confidence: 0.94 }),
          inputTokens: 30,
          outputTokens: 15,
        };
      }
      if (req.systemInstruction.includes('SQL generation specialist')) {
        return {
          text: JSON.stringify({
            sql_text: "UPDATE customers SET segment = 'Enterprise' WHERE customer_id = 2",
            explanation: 'Upgrades customer 2 to Enterprise.',
            target_objects: ['customers'],
            estimated_risk: 'medium',
          }),
          inputTokens: 50,
          outputTokens: 25,
        };
      }
      return {
        text: JSON.stringify({ approved: true, notes: 'Scoped by PK.', concerns: [] }),
        inputTokens: 20,
        outputTokens: 10,
      };
    };

    const chatsSvc = new ChatsService(getAppDb(), { llmTransport: writeTransport });
    const run = await chatsSvc.submitMessage({
      ownerId: regularUser.userId,
      chatId,
      content: 'Upgrade customer 2 to Enterprise',
      correlationId: 'corr-p12-write',
      awaitCompletion: true,
    });
    expect(run.task.status).toBe('awaiting_confirmation');

    const thread = (await (
      await fetch(`${baseUrl}/v1/chats/${chatId}`, {
        headers: { Authorization: `Bearer ${regularUser.token}` },
      })
    ).json()) as { messages: Array<{ message_type: string; metadata: { proposal_id?: string } }> };

    const proposalMsg = thread.messages.find((m) => m.message_type === 'proposal')!;
    expect(proposalMsg).toBeTruthy();
    const proposalId = proposalMsg.metadata.proposal_id!;

    const propDetail = (await (
      await fetch(`${baseUrl}/v1/proposals/${proposalId}`, {
        headers: { Authorization: `Bearer ${regularUser.token}` },
      })
    ).json()) as { proposal: { sql_hash: string } };

    const confirmRes = await fetch(`${baseUrl}/v1/proposals/${proposalId}/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regularUser.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ sql_hash: propDetail.proposal.sql_hash }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmed = (await confirmRes.json()) as { proposal: { status: string }; affected_rows: number };
    expect(confirmed.proposal.status).toBe('executed');
    expect(confirmed.affected_rows).toBe(1);

    // Audit log reflects admin governance actions
    const auditRes = await fetch(`${baseUrl}/v1/admin/audit-events?limit=20`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { events: Array<{ action: string }> };
    const actions = auditBody.events.map((e) => e.action);
    expect(actions).toContain('admin.user.status_updated');
    expect(actions).toContain('admin.settings.updated');
    expect(actions).toContain('admin.security.kek_rotated');
  });

  it('streams SSE task transitions over /v1/tasks/:id/events', async () => {
    const user = await registerAndLogin('sse_p12@example.com');
    const tasksSvc = new TasksService(getAppDb());
    const { task } = await tasksSvc.enqueueTask({
      ownerId: user.userId,
      type: 'sql_analysis',
      correlationId: 'corr-sse',
    });

    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/v1/tasks/${task.id}/events`, {
      headers: { Authorization: `Bearer ${user.token}` },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    // Emit a status transition while subscribed
    setTimeout(async () => {
      await tasksSvc.transition(task.id, 'running', { progressPct: 50, summary: 'Executing query' });
      await tasksSvc.transition(task.id, 'succeeded', { progressPct: 100, summary: 'Done' });
    }, 30);

    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let collected = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      collected += dec.decode(value, { stream: true });
      if (collected.includes('succeeded')) {
        controller.abort();
        break;
      }
    }
    expect(collected).toContain('event: snapshot');
    expect(collected).toContain('event: task_event');
    expect(collected).toContain('succeeded');
  });
});
