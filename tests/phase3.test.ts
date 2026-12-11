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
import { validateDatabaseDestination } from '../server/connections/destinationPolicy.js';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
} from '../server/connections/cryptoEnvelope.js';
import { sanitizeDriverError } from '../server/connections/errorSanitizer.js';

describe('Phase 3 · Database Connections, SSRF Policy & Schema Discovery', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let userAToken: string;
  let userBToken: string;

  async function createVerifiedUser(email: string): Promise<string> {
    await fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'ValidPassword123!' }),
    });
    const mailRes = await fetch(`${baseUrl}/v1/auth/dev-mail?email=${encodeURIComponent(email)}`);
    const mail = (await mailRes.json()) as { items: Array<{ action_url: string }> };
    const token = new URL(mail.items[0].action_url).searchParams.get('token');
    await fetch(`${baseUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'ValidPassword123!' }),
    });
    const loginJson = (await loginRes.json()) as { access_token: string };
    return loginJson.access_token;
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p3-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    resetSettingsCache();
    clearRateLimits();

    const app = createApiApp((v1) => registerV1Routes(v1));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    userAToken = await createVerifiedUser('usera@example.com');
    userBToken = await createVerifiedUser('userb@example.com');
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('blocks all SSRF vectors: loopback, private CIDRs, metadata, encoded IPs, URL schemes, and DNS rebinding', async () => {
    const db = getAppDb();
    const blockedHosts = [
      '127.0.0.1',
      'localhost',
      '169.254.169.254',
      '10.0.0.5',
      '172.16.4.2',
      '192.168.1.10',
      '2130706433', // decimal 127.0.0.1
      '0x7f.0.0.1', // hex 127.0.0.1
      '0177.0.0.1', // octal 127.0.0.1
      'postgresql://user:pass@public.example.com/db',
      '::1',
    ];

    for (const host of blockedHosts) {
      await expect(
        validateDatabaseDestination(db, { dbType: 'postgresql', host, port: 5432 })
      ).rejects.toThrow(/policy|hostname/i);
    }

    // DNS rebinding / resolution pointing to private IP must also block before socket open
    await expect(
      validateDatabaseDestination(
        db,
        { dbType: 'postgresql', host: 'rebind.attacker.example', port: 5432 },
        async () => [{ address: '169.254.169.254', family: 4 }]
      )
    ).rejects.toThrow(/policy/i);

    // Public IP passes and returns pinnedAddress
    const ok = await validateDatabaseDestination(
      db,
      { dbType: 'postgresql', host: 'db.public.example', port: 5432 },
      async () => [{ address: '93.184.216.34', family: 4 }]
    );
    expect(ok.pinnedAddress).toBe('93.184.216.34');
  });

  it('envelope-encrypts credentials and sanitizes driver error messages', () => {
    const env = encryptSecretEnvelope('SuperSecretDbPass!99');
    expect(env.ciphertext).not.toContain('SuperSecretDbPass');
    expect(decryptSecretEnvelope(env)).toBe('SuperSecretDbPass!99');

    const sanitized = sanitizeDriverError(
      new Error('password authentication failed for user "svc" on postgres://svc:SuperSecretDbPass!99@db.host/app'),
      ['SuperSecretDbPass!99', 'svc']
    );
    expect(sanitized.code).toBe('db.auth_failed');
    expect(sanitized.message).not.toContain('SuperSecretDbPass!99');
    expect(sanitized.message).not.toContain('postgres://');
  });

  it('provisions SQLite connection, discovers schema snapshots with versioning, and enforces cross-owner isolation', async () => {
    const createRes = await fetch(`${baseUrl}/v1/connections/sample-sqlite`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      connection: { id: string };
      latest_snapshot: { version: number; object_count: number };
    };
    expect(created.latest_snapshot.version).toBe(1);
    expect(created.latest_snapshot.object_count).toBeGreaterThanOrEqual(5);

    // Refresh increments snapshot version to 2
    const refreshRes = await fetch(
      `${baseUrl}/v1/connections/${created.connection.id}/schema-refresh`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userAToken}` },
      }
    );
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as { snapshot: { version: number } };
    expect(refreshed.snapshot.version).toBe(2);

    // Cross-user access returns resource.not_found (404)
    const crossRes = await fetch(`${baseUrl}/v1/connections/${created.connection.id}`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    expect(crossRes.status).toBe(404);
    const crossErr = (await crossRes.json()) as { error: { code: string } };
    expect(crossErr.error.code).toBe('resource.not_found');
  });
});
