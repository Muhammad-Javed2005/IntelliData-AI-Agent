import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.js';
import { resetSettingsCache } from '../server/core/config.js';
import { closeAppDb, getAppDb } from '../server/db/database.js';
import { registerV1Routes } from '../server/routes.js';
import { clearRateLimits } from '../server/core/rateLimit.js';
import { requireAuth, requireVerified } from '../server/auth/middleware.js';

describe('Phase 2 · Authentication and User Management', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p2-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    resetSettingsCache();
    clearRateLimits();

    const app = createApiApp((v1) => {
      registerV1Routes(v1);
      v1.get('/test-verified-only', requireAuth, requireVerified, (_req, res) => {
        res.json({ ok: true });
      });
    });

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

  it('registers user without plaintext password, blocks unverified access, and verifies via email token', async () => {
    // Reject weak password
    const weakRes = await fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'short' }),
    });
    expect(weakRes.status).toBe(400);

    // Register valid user
    const regRes = await fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Alice@Example.com', password: 'SecurePassword123!' }),
    });
    expect(regRes.status).toBe(201);

    // Ensure no plaintext password stored in DB
    const db = getAppDb();
    const userRow = db
      .prepare('SELECT email_normalized, password_hash, email_verified_at FROM users WHERE email_normalized = ?')
      .get('alice@example.com') as {
      email_normalized: string;
      password_hash: string;
      email_verified_at: string | null;
    };
    expect(userRow.email_normalized).toBe('alice@example.com');
    expect(userRow.password_hash.startsWith('scrypt$')).toBe(true);
    expect(userRow.password_hash).not.toContain('SecurePassword123!');
    expect(userRow.email_verified_at).toBeNull();

    // Unverified user can log in (FR-102) but is blocked from verified data routes
    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'SecurePassword123!' }),
    });
    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as { access_token: string; user: { email_verified: boolean } };
    expect(loginJson.user.email_verified).toBe(false);

    const blockedRes = await fetch(`${baseUrl}/v1/test-verified-only`, {
      headers: { Authorization: `Bearer ${loginJson.access_token}` },
    });
    expect(blockedRes.status).toBe(403);

    // Fetch verification link from dev mail outbox
    const mailRes = await fetch(`${baseUrl}/v1/auth/dev-mail?email=alice@example.com`);
    const mailJson = (await mailRes.json()) as { items: Array<{ action_url: string }> };
    const verifyToken = new URL(mailJson.items[0].action_url).searchParams.get('token');
    expect(verifyToken).toBeTruthy();

    const verifyRes = await fetch(`${baseUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifyToken }),
    });
    expect(verifyRes.status).toBe(200);

    // Now verified route succeeds
    const allowedRes = await fetch(`${baseUrl}/v1/test-verified-only`, {
      headers: { Authorization: `Bearer ${loginJson.access_token}` },
    });
    expect(allowedRes.status).toBe(200);
  });

  it('rotates refresh tokens and revokes entire family on reuse', async () => {
    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'SecurePassword123!' }),
    });
    const setCookie1 = loginRes.headers.get('set-cookie')!;
    const cookie1 = setCookie1.split(';')[0];

    // First refresh succeeds and rotates cookie
    const ref1 = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(ref1.status).toBe(200);
    const cookie2 = ref1.headers.get('set-cookie')!.split(';')[0];
    expect(cookie2).not.toBe(cookie1);

    // Replaying cookie1 (stolen old token) must fail AND revoke the family
    const replayRes = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: cookie1, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(replayRes.status).toBe(401);

    // Subsequent use of cookie2 must now also be rejected because family was revoked
    const afterRevokeRes = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: cookie2, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(afterRevokeRes.status).toBe(401);
  });

  it('gives uniform responses on password reset and invalidates existing refresh tokens on reset confirm', async () => {
    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'SecurePassword123!' }),
    });
    const sessionCookie = loginRes.headers.get('set-cookie')!.split(';')[0];

    const unknownReset = await fetch(`${baseUrl}/v1/auth/password-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com' }),
    });
    const knownReset = await fetch(`${baseUrl}/v1/auth/password-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    expect(unknownReset.status).toBe(200);
    expect(knownReset.status).toBe(200);
    expect(await unknownReset.json()).toEqual(await knownReset.json());

    const mailRes = await fetch(`${baseUrl}/v1/auth/dev-mail?email=alice@example.com`);
    const mailJson = (await mailRes.json()) as {
      items: Array<{ purpose: string; action_url: string }>;
    };
    const resetMail = mailJson.items.find((i) => i.purpose === 'reset_password')!;
    const resetToken = new URL(resetMail.action_url).searchParams.get('token');

    const confirmRes = await fetch(`${baseUrl}/v1/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: resetToken, new_password: 'NewStrongPassword456!' }),
    });
    expect(confirmRes.status).toBe(200);

    // Existing refresh token must now be invalid (FR-104)
    const oldRefresh = await fetch(`${baseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: sessionCookie, 'X-Requested-With': 'IntelliData-AI' },
    });
    expect(oldRefresh.status).toBe(401);
  });

  it('supports first-run admin claim bootstrap and locks afterward', async () => {
    const status1 = await (await fetch(`${baseUrl}/v1/auth/admin-bootstrap-status`)).json();
    expect(status1.needs_bootstrap).toBe(true);

    const claim = await fetch(`${baseUrl}/v1/auth/admin-bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@example.com',
        password: 'AdminPassword789!',
        display_name: 'Primary Admin',
      }),
    });
    expect(claim.status).toBe(201);

    const status2 = await (await fetch(`${baseUrl}/v1/auth/admin-bootstrap-status`)).json();
    expect(status2.needs_bootstrap).toBe(false);

    const secondClaim = await fetch(`${baseUrl}/v1/auth/admin-bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'attacker@example.com',
        password: 'AttackerPassword789!',
      }),
    });
    expect(secondClaim.status).toBe(403);
  });
});
