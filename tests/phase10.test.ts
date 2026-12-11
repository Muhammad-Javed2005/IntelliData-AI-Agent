import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from '../server/app.js';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  rewrapAllConnectionSecrets,
} from '../server/connections/cryptoEnvelope.js';
import { resetSettingsCache } from '../server/core/config.js';
import { withResourceLock } from '../server/core/locks.js';
import { getOperationalMetrics, resetOperationalMetrics } from '../server/core/metrics.js';
import { clearRateLimits } from '../server/core/rateLimit.js';
import { closeAppDb, getAppDb } from '../server/db/database.js';
import { registerV1Routes } from '../server/routes.js';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';

async function createUser(email: string, verify = true, password = 'StrongPassword123!') {
  await fetch(`${baseUrl}/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password }),
  });

  if (verify) {
    const outbox = (await (
      await fetch(`${baseUrl}/v1/auth/dev-mail?email=${encodeURIComponent(email)}`)
    ).json()) as { items: Array<{ purpose: string; action_url: string }> };
    const vItem = outbox.items.find((m) => m.purpose === 'verify_email')!;
    const vTok = new URL(vItem.action_url).searchParams.get('token');
    await fetch(`${baseUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
      body: JSON.stringify({ token: vTok }),
    });
  }

  const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'IntelliData-AI' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await loginRes.json()) as { access_token: string; user: { id: string } };
  return { token: body.access_token, userId: body.user.id };
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Phases 10 & 11: Security Hardening, Concurrency, Key Rotation & Operational Readiness', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p10-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    process.env.JWT_SIGNING_SECRET = 'phase10-jwt-signing-secret-must-be-32b';
    process.env.KEY_ENCRYPTION_SECRET = 'phase10-kek-v1-secret-must-be-32bytes';
    process.env.KEY_ENCRYPTION_KEY_ID = 'kek-v1';
    delete process.env.PREVIOUS_KEY_ENCRYPTION_SECRET;
    resetSettingsCache();
    clearRateLimits();
    resetOperationalMetrics();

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
    delete process.env.PREVIOUS_KEY_ENCRYPTION_SECRET;
    resetSettingsCache();
  });

  it('enforces full authz matrix (401 anon, 403 unverified, 404 cross-owner) across all /v1 resources', async () => {
    const unverified = await createUser('unverified_p10@example.com', false);
    const ownerA = await createUser('ownera_p10@example.com', true);
    const ownerB = await createUser('ownerb_p10@example.com', true);

    // Owner A provisions connection & chat
    const connRes = await fetch(`${baseUrl}/v1/connections/sample-sqlite`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerA.token}`, 'X-Requested-With': 'IntelliData-AI' },
    });
    const connId = ((await connRes.json()) as { connection: { id: string } }).connection.id;

    const chatRes = await fetch(`${baseUrl}/v1/chats`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerA.token}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'IntelliData-AI',
      },
      body: JSON.stringify({ title: 'Private Chat', active_connection_id: connId }),
    });
    const chatId = ((await chatRes.json()) as { chat: { id: string } }).chat.id;

    // 1. Unauthenticated -> 401
    for (const [method, endpoint] of [
      ['GET', '/v1/me'],
      ['GET', '/v1/me/consents'],
      ['GET', '/v1/connections'],
      ['GET', '/v1/datasets'],
      ['GET', '/v1/tasks'],
      ['GET', '/v1/chats'],
      ['GET', `/v1/results/${connId}`],
    ] as const) {
      const r = await fetch(`${baseUrl}${endpoint}`, { method });
      expect(r.status).toBe(401);
    }

    // 2. Unverified -> 403 auth.email_unverified
    for (const endpoint of ['/v1/connections', '/v1/datasets', '/v1/tasks', '/v1/chats']) {
      const r = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${unverified.token}` },
      });
      expect(r.status).toBe(403);
      const err = (await r.json()) as { error: { code: string } };
      expect(err.error.code).toBe('auth.email_unverified');
    }

    // 3. Cross-owner -> 404 resource.not_found
    for (const endpoint of [`/v1/connections/${connId}`, `/v1/chats/${chatId}`]) {
      const r = await fetch(`${baseUrl}${endpoint}`, {
        headers: { Authorization: `Bearer ${ownerB.token}` },
      });
      expect(r.status).toBe(404);
    }
  });

  it('passes static security scan (zero eval, new Function, exec, or dangerouslySetInnerHTML in server/ or src/)', () => {
    const serverFiles = collectSourceFiles(path.resolve(process.cwd(), 'server'));
    const srcFiles = collectSourceFiles(path.resolve(process.cwd(), 'src'));
    const forbiddenTokens = [
      ['eval', '('].join(''),
      ['new Func', 'tion('].join(''),
      ['child', '_process'].join(''),
      ['dangerously', 'SetInnerHTML'].join(''),
    ];

    for (const file of [...serverFiles, ...srcFiles]) {
      const content = fs.readFileSync(file, 'utf8');
      for (const tok of forbiddenTokens) {
        expect(content.includes(tok), `Forbidden construct "${tok}" found in ${file}`).toBe(false);
      }
    }
  });

  it('supports zero-downtime KEK rotation and atomic DEK/KEK secret re-wrapping', () => {
    const db = getAppDb();
    // Create dummy connection + secret encrypted with kek-v1
    const ownerId = (
      db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string }
    ).id;
    const connId = '00000000-0000-4000-8000-000000009999';
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO db_connections (id, owner_id, name, db_type, host, port, database_name, username, secret_ref, status, created_at, updated_at)
       VALUES (?, ?, 'KEK Test PG', 'postgresql', 'db.example.com', 5432, 'app', 'u', 'secret-id', 'untested', ?, ?)`
    ).run(connId, ownerId, now, now);

    const env1 = encryptSecretEnvelope('super-secret-db-password-v1');
    expect(env1.keyId).toBe('kek-v1');
    db.prepare(
      `INSERT INTO connection_secrets (id, connection_id, ciphertext, wrapped_dek, iv, auth_tag, dek_iv, dek_auth_tag, key_id, algorithm, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'sec-kek-test',
      connId,
      env1.ciphertext,
      env1.wrappedDek,
      env1.iv,
      env1.authTag,
      env1.dekIv,
      env1.dekAuthTag,
      env1.keyId,
      env1.algorithm,
      now,
      now
    );

    // Rotate active KEK to kek-v2 with PREVIOUS_KEY_ENCRYPTION_SECRET
    process.env.PREVIOUS_KEY_ENCRYPTION_SECRET = 'phase10-kek-v1-secret-must-be-32bytes';
    process.env.KEY_ENCRYPTION_SECRET = 'phase10-kek-v2-secret-rotated-32bytes';
    process.env.KEY_ENCRYPTION_KEY_ID = 'kek-v2';
    resetSettingsCache();

    // Still decryptable via previous KEK fallback
    expect(decryptSecretEnvelope(env1)).toBe('super-secret-db-password-v1');

    // Re-wrap all stored secrets under kek-v2
    const rotated = rewrapAllConnectionSecrets(db);
    expect(rotated.rotated).toBeGreaterThanOrEqual(1);
    expect(rotated.keyId).toBe('kek-v2');

    // Remove previous KEK -> verify secret still decrypts solely with kek-v2
    delete process.env.PREVIOUS_KEY_ENCRYPTION_SECRET;
    resetSettingsCache();

    const updated = db
      .prepare('SELECT * FROM connection_secrets WHERE id = ?')
      .get('sec-kek-test') as {
      ciphertext: string;
      wrapped_dek: string;
      iv: string;
      auth_tag: string;
      dek_iv: string;
      dek_auth_tag: string;
      key_id: string;
      algorithm: string;
    };
    expect(updated.key_id).toBe('kek-v2');
    expect(
      decryptSecretEnvelope({
        ciphertext: updated.ciphertext,
        wrappedDek: updated.wrapped_dek,
        iv: updated.iv,
        authTag: updated.auth_tag,
        dekIv: updated.dek_iv,
        dekAuthTag: updated.dek_auth_tag,
        keyId: updated.key_id,
        algorithm: updated.algorithm,
      })
    ).toBe('super-secret-db-password-v1');
  });

  it('serializes concurrent tasks on the same chat lock and tracks HTTP & operational metrics', async () => {
    const timeline: string[] = [];
    await Promise.all([
      withResourceLock('chat:stress-1', async () => {
        timeline.push('start-1');
        await new Promise((r) => setTimeout(r, 25));
        timeline.push('end-1');
      }),
      withResourceLock('chat:stress-1', async () => {
        timeline.push('start-2');
        await new Promise((r) => setTimeout(r, 15));
        timeline.push('end-2');
      }),
    ]);
    expect(timeline).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);

    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-powered-by')).toBeNull();

    const ready = await fetch(`${baseUrl}/ready`);
    expect(ready.status).toBe(200);
    const metrics = getOperationalMetrics(getAppDb());
    expect(metrics.http.total_requests).toBeGreaterThan(0);
    expect(metrics.entities.total_users).toBeGreaterThanOrEqual(3);
  });
});
