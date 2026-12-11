import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import { formatLogEntry, registerSecretForRedaction } from '../server/core/logger.ts';
import {
  buildOwnerFileKey,
  createExpiringDownloadToken,
  resolveSafeStoragePath,
  verifyExpiringDownloadToken,
  writeObjectBuffer,
} from '../server/adapters/storage.ts';

describe('Phase 1 · Platform Foundation', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p1-'));
    process.env.DATA_DIR = tmpDir;
    resetSettingsCache();
    const app = createApiApp();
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

  it('serves /health and /ready with X-Correlation-Id and standard error envelope on 404', async () => {
    const hRes = await fetch(`${baseUrl}/health`);
    expect(hRes.status).toBe(200);
    expect(hRes.headers.get('X-Correlation-Id')).toBeTruthy();

    const rRes = await fetch(`${baseUrl}/ready`);
    expect(rRes.status).toBe(200);
    const rJson = (await rRes.json()) as { status: string; checks: Record<string, string> };
    expect(rJson.status).toBe('ready');
    expect(rJson.checks.database).toBe('ok');

    const nfRes = await fetch(`${baseUrl}/v1/nonexistent`);
    expect(nfRes.status).toBe(404);
    const nfJson = (await nfRes.json()) as { error: { code: string; correlation_id: string } };
    expect(nfJson.error.code).toBe('resource.not_found');
    expect(nfJson.error.correlation_id).toBeTruthy();
  });

  it('redacts sensitive fields, DSNs, and registered runtime secrets from logs', () => {
    registerSecretForRedaction('SUPER_SECRET_RUNTIME_TOKEN_987654');
    const line = formatLogEntry('info', 'test_redaction', {
      password: 'my-secret-password',
      dsn: 'postgres://admin:secretpass@db.example.com:5432/prod',
      note: 'Saw key AIzaSyFakeKeyForTesting1234567890 and SUPER_SECRET_RUNTIME_TOKEN_987654',
    });
    expect(line).not.toContain('my-secret-password');
    expect(line).not.toContain('secretpass');
    expect(line).not.toContain('AIzaSyFakeKeyForTesting');
    expect(line).not.toContain('SUPER_SECRET_RUNTIME_TOKEN_987654');
  });

  it('enforces append-only triggers on audit_events', () => {
    const db = getAppDb();
    db.prepare(
      `INSERT INTO audit_events (id, actor_id, action, resource_type, resource_id, outcome, correlation_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('aud_1', null, 'test.event', 'system', '1', 'success', 'corr-1', '{}', new Date().toISOString());

    expect(() => db.prepare("UPDATE audit_events SET outcome = 'modified' WHERE id = 'aud_1'").run()).toThrow(
      /append-only/
    );
    expect(() => db.prepare("DELETE FROM audit_events WHERE id = 'aud_1'").run()).toThrow(/append-only/);
  });

  it('prevents path traversal in object storage and validates expiring download tokens', () => {
    expect(() => resolveSafeStoragePath('../../etc/passwd')).toThrow();
    const key = buildOwnerFileKey('user_1', 'file_1', '../evil/report.csv');
    expect(key).toBe('tenant/user_1/files/file_1/report.csv');

    const meta = writeObjectBuffer(key, Buffer.from('a,b\n1,2\n'));
    expect(meta.sizeBytes).toBe(8);

    const { token } = createExpiringDownloadToken({
      ownerId: 'user_1',
      resourceType: 'file',
      resourceId: 'file_1',
      ttlSeconds: 60,
    });
    const decoded = verifyExpiringDownloadToken(token);
    expect(decoded.ownerId).toBe('user_1');
    expect(decoded.resourceId).toBe('file_1');
  });
});
