import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import { registerV1Routes } from '../server/routes.ts';
import { clearRateLimits } from '../server/core/rateLimit.ts';
import { requireAuth, requireVerified } from '../server/auth/middleware.ts';
import { EmailAdapter } from '../server/adapters/email.ts';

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
    const userRow = (await db.get<{
      email_normalized: string;
      password_hash: string;
      email_verified_at: string | null;
    }>('SELECT email_normalized, password_hash, email_verified_at FROM users WHERE email_normalized = ?', 'alice@example.com'))!;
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

  it('sends transactional email via Resend, normalizes consumer domains to onboarding@resend.dev, and falls back on unverified custom domain', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({
        url: String(url),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: parsedBody,
      });
      if (parsedBody.from === 'Team <noreply@unverified-custom.example>') {
        return new Response(
          JSON.stringify({ message: 'Domain is not verified.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ id: 're_test_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const prevKey = process.env.RESEND_API_KEY;
    const prevFrom = process.env.EMAIL_FROM;
    try {
      // Case 1: gmail.com EMAIL_FROM skips doomed 403 call and sends cleanly via onboarding@resend.dev
      process.env.RESEND_API_KEY = 're_test_key_12345';
      process.env.EMAIL_FROM = 'Muhammad Javed <muhammadjaved.tech5@gmail.com>';
      resetSettingsCache();

      const adapter = new EmailAdapter(getAppDb(), mockFetch);
      await adapter.sendTransactionalEmail({
        to: 'muhammadjaved.tech5@gmail.com',
        subject: 'Verify your IntelliData-AI email address',
        bodyText: 'Verify link: https://example.com/verify-email?token=abc',
        actionUrl: 'https://example.com/verify-email?token=abc',
        purpose: 'verify_email',
      });

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.resend.com/emails');
      expect(calls[0].headers.Authorization).toBe('Bearer re_test_key_12345');
      expect(calls[0].body.from).toBe('Muhammad Javed <onboarding@resend.dev>');
      expect(calls[0].body.to).toEqual(['muhammadjaved.tech5@gmail.com']);

      // Case 2: unverified custom domain falls back to onboarding@resend.dev
      process.env.EMAIL_FROM = 'Team <noreply@unverified-custom.example>';
      resetSettingsCache();
      await adapter.sendTransactionalEmail({
        to: 'muhammadjaved.tech5@gmail.com',
        subject: 'Reset password',
        bodyText: 'Reset link: https://example.com/reset-password?token=xyz',
        actionUrl: 'https://example.com/reset-password?token=xyz',
        purpose: 'reset_password',
      });

      expect(calls).toHaveLength(3);
      expect(calls[1].body.from).toBe('Team <noreply@unverified-custom.example>');
      expect(calls[2].body.from).toBe('IntelliData-AI <onboarding@resend.dev>');
    } finally {
      if (prevKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevKey;
      if (prevFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevFrom;
      resetSettingsCache();
    }
  });

  it('sends transactional email to any recipient via SMTP when SMTP_USER and SMTP_PASS are configured', async () => {
    const sentMails: Array<{ from: string; to: string; subject: string }> = [];
    const mockSmtp = {
      async sendMail(mail: { from: string; to: string; subject: string }) {
        sentMails.push({ from: mail.from, to: mail.to, subject: mail.subject });
        return { messageId: 'smtp_msg_1' };
      },
    };

    const prevUser = process.env.SMTP_USER;
    const prevPass = process.env.SMTP_PASS;
    const prevFrom = process.env.EMAIL_FROM;
    try {
      process.env.SMTP_USER = 'muhammadjaved.tech5@gmail.com';
      process.env.SMTP_PASS = 'abcdefghijklmnop';
      process.env.EMAIL_FROM = 'IntelliData-AI <onboarding@resend.dev>';
      resetSettingsCache();

      const adapter = new EmailAdapter(getAppDb(), undefined, mockSmtp);
      const res = await adapter.sendTransactionalEmail({
        to: 'another.user@gmail.com',
        subject: 'Verify your IntelliData-AI email address',
        bodyText: 'Verify link: https://example.com/verify-email?token=abc',
        actionUrl: 'https://example.com/verify-email?token=abc',
        purpose: 'verify_email',
      });

      expect(res.delivered).toBe(true);
      expect(res.mode).toBe('smtp');
      expect(sentMails).toHaveLength(1);
      expect(sentMails[0].from).toBe('IntelliData-AI <muhammadjaved.tech5@gmail.com>');
      expect(sentMails[0].to).toBe('another.user@gmail.com');
    } finally {
      if (prevUser === undefined) delete process.env.SMTP_USER;
      else process.env.SMTP_USER = prevUser;
      if (prevPass === undefined) delete process.env.SMTP_PASS;
      else process.env.SMTP_PASS = prevPass;
      if (prevFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevFrom;
      resetSettingsCache();
    }
  });

  it('serves public Firebase web config from environment variables without hardcoded keys', async () => {
    const prevKey = process.env.FIREBASE_API_KEY;
    const prevDomain = process.env.FIREBASE_AUTH_DOMAIN;
    const prevProject = process.env.FIREBASE_PROJECT_ID;
    try {
      delete process.env.FIREBASE_API_KEY;
      const disabledRes = await fetch(`${baseUrl}/v1/auth/firebase-config`);
      expect(disabledRes.status).toBe(200);
      const disabledJson = (await disabledRes.json()) as { enabled: boolean; apiKey: string };
      expect(disabledJson.enabled).toBe(false);
      expect(disabledJson.apiKey).toBe('');

      process.env.FIREBASE_API_KEY = 'test-firebase-web-key';
      process.env.FIREBASE_AUTH_DOMAIN = 'example-proj.firebaseapp.com';
      process.env.FIREBASE_PROJECT_ID = 'example-proj';
      const enabledRes = await fetch(`${baseUrl}/v1/auth/firebase-config`);
      expect(enabledRes.status).toBe(200);
      const enabledJson = (await enabledRes.json()) as {
        enabled: boolean;
        apiKey: string;
        authDomain: string;
        projectId: string;
      };
      expect(enabledJson.enabled).toBe(true);
      expect(enabledJson.apiKey).toBe('test-firebase-web-key');
      expect(enabledJson.authDomain).toBe('example-proj.firebaseapp.com');
      expect(enabledJson.projectId).toBe('example-proj');
    } finally {
      if (prevKey === undefined) delete process.env.FIREBASE_API_KEY;
      else process.env.FIREBASE_API_KEY = prevKey;
      if (prevDomain === undefined) delete process.env.FIREBASE_AUTH_DOMAIN;
      else process.env.FIREBASE_AUTH_DOMAIN = prevDomain;
      if (prevProject === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = prevProject;
    }
  });
});
