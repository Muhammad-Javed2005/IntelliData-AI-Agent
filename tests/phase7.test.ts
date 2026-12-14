import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { resetSettingsCache } from '../server/core/config.ts';
import { clearRateLimits } from '../server/core/rateLimit.ts';
import { PlatformSettingsRepository } from '../server/core/settingsRepo.ts';
import { closeAppDb, getAppDb } from '../server/db/database.ts';
import { registerV1Routes } from '../server/routes.ts';
import { SqlExecutor } from '../server/sqlops/sqlExecutor.ts';
import { validateSqlAgainstSchema } from '../server/sqlops/sqlValidator.ts';
import { TasksService } from '../server/tasks/tasksService.ts';
import type { SchemaObject } from '../src/types/api.ts';

describe('Phase 7 · SQL Validation & Read/Confirmed Execution', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let token: string;
  let userId: string;
  let connectionId: string;
  let schemaObjects: SchemaObject[];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p7-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'development';
    resetSettingsCache();
    clearRateLimits();

    const app = createApiApp((v1) => registerV1Routes(v1));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    await fetch(`${baseUrl}/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sqluser@example.com', password: 'ValidPassword123!' }),
    });
    const mail = (await (
      await fetch(`${baseUrl}/v1/auth/dev-mail?email=sqluser@example.com`)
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
        body: JSON.stringify({ email: 'sqluser@example.com', password: 'ValidPassword123!' }),
      })
    ).json()) as { access_token: string; user: { id: string } };
    token = login.access_token;
    userId = login.user.id;

    const connRes = await fetch(`${baseUrl}/v1/connections/sample-sqlite`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const connData = (await connRes.json()) as {
      connection: { id: string };
      latest_snapshot: { objects: SchemaObject[] };
    };
    connectionId = connData.connection.id;
    schemaObjects = connData.latest_snapshot.objects;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('rejects stacked statements, DDL, comment-hidden attacks, dangerous functions, and ungrounded tables/columns', () => {
    const prohibitedCases = [
      'SELECT * FROM customers; DROP TABLE orders;',
      '/* bypass */ DROP TABLE customers',
      'ALTER TABLE customers ADD COLUMN hacked TEXT',
      'TRUNCATE TABLE orders',
      'GRANT ALL ON customers TO public',
      'PRAGMA table_info(customers)',
      "ATTACH DATABASE '/tmp/evil.db' AS evil",
      'SELECT pg_sleep(10) FROM customers',
      'SELECT randomblob(1000000) FROM customers',
      'SELECT * FROM non_existent_table',
      'SELECT secret_non_existent_col FROM customers',
      'SELECT name FROM sqlite_master',
      'UPDATE customers SET segment = "Enterprise"', // missing WHERE
      'DELETE FROM orders', // missing WHERE
      "UPDATE customers SET segment = 'Enterprise' WHERE customer_id = 1", // sqlWritesEnabled: false
    ];

    for (const sql of prohibitedCases) {
      expect(() =>
        validateSqlAgainstSchema({
          sql,
          dialect: 'sqlite',
          schemaObjects,
          sqlWritesEnabled: false,
          defaultRowLimit: 500,
          maxRowLimit: 5000,
        })
      ).toThrow();
    }
  });

  it('injects default LIMIT, caps excessive LIMIT, and executes read-only SELECT into result_artifacts', async () => {
    const db = getAppDb();
    const resNoLimit = validateSqlAgainstSchema({
      sql: 'SELECT full_name, segment FROM customers',
      dialect: 'sqlite',
      schemaObjects,
      sqlWritesEnabled: false,
      defaultRowLimit: 500,
      maxRowLimit: 5000,
    });
    expect(resNoLimit.limitApplied).toBe(500);
    expect(resNoLimit.normalizedSql.toUpperCase()).toContain('LIMIT 500');

    const resOverLimit = validateSqlAgainstSchema({
      sql: 'SELECT full_name FROM customers LIMIT 999999',
      dialect: 'sqlite',
      schemaObjects,
      sqlWritesEnabled: false,
      defaultRowLimit: 500,
      maxRowLimit: 5000,
    });
    expect(resOverLimit.limitApplied).toBe(5000);
    expect(resOverLimit.normalizedSql.toUpperCase()).toContain('LIMIT 5000');

    const tasksService = new TasksService(db);
    const { task } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'sql_query',
      correlationId: 'corr-sql-read-1',
    });

    const executor = new SqlExecutor(db);
    const outcome = await executor.processDraftSql({
      ownerId: userId,
      taskId: task.id,
      connectionId,
      sqlText: `
        SELECT c.segment, COUNT(o.order_id) AS total_orders
        FROM customers c
        JOIN orders o ON o.customer_id = c.customer_id
        GROUP BY c.segment
      `,
      explanation: 'Order count grouped by customer segment',
    });

    expect(outcome.status).toBe('succeeded');
    expect(outcome.rowCount).toBe(3);
    expect(outcome.artifactId).toBeTruthy();

    const qRun = (await db.get<Record<string, unknown>>(
      'SELECT * FROM query_runs WHERE task_id = ?',
      task.id
    ))!;
    expect(qRun.status).toBe('succeeded');
    expect(qRun.committed).toBe(0);
    expect(qRun.row_count).toBe(3);
  });

  it('requires hash-verified confirmation for DML writes when sql_writes=true and rolls back failed writes', async () => {
    const db = getAppDb();
    const settings = new PlatformSettingsRepository(db);
    await settings.set('sql_writes', true, 'test-admin');

    const tasksService = new TasksService(db);
    const { task } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'sql_write',
      correlationId: 'corr-sql-write-1',
    });
    await tasksService.transition(task.id, 'running', { summary: 'Planning write' });

    const executor = new SqlExecutor(db);
    const propOutcome = await executor.processDraftSql({
      ownerId: userId,
      taskId: task.id,
      connectionId,
      sqlText: "UPDATE customers SET segment = 'Enterprise' WHERE customer_id = 4",
      explanation: 'Upgrade customer 4 to Enterprise segment',
    });

    expect(propOutcome.status).toBe('awaiting_confirmation');
    await tasksService.transition(task.id, 'awaiting_confirmation', {
      summary: propOutcome.summary,
    });

    // Fetch proposal via API & verify estimated_rows
    const propRes = await fetch(`${baseUrl}/v1/proposals/${propOutcome.proposalId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(propRes.status).toBe(200);
    const propBody = (await propRes.json()) as {
      proposal: { id: string; sql_hash: string; estimated_rows: number; status: string };
    };
    expect(propBody.proposal.estimated_rows).toBe(1);
    expect(propBody.proposal.status).toBe('pending');

    // Hash mismatch rejected
    const badHashRes = await fetch(`${baseUrl}/v1/proposals/${propBody.proposal.id}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql_hash: '0'.repeat(64) }),
    });
    expect(badHashRes.status).toBe(409);
    expect((await badHashRes.json()).error.code).toBe('proposal.hash_mismatch');

    // Valid hash commits write cleanly
    const confirmRes = await fetch(`${baseUrl}/v1/proposals/${propBody.proposal.id}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql_hash: propBody.proposal.sql_hash }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmed = (await confirmRes.json()) as { affected_rows: number };
    expect(confirmed.affected_rows).toBe(1);

    // Verify customer 4 actually updated & task succeeded
    const verifyRead = await executor.processDraftSql({
      ownerId: userId,
      taskId: task.id,
      connectionId,
      sqlText: 'SELECT segment FROM customers WHERE customer_id = 4',
      explanation: 'Verify segment update',
    });
    expect(verifyRead.rowCount).toBe(1);

    // Constraint violation write rolls back cleanly
    const { task: failTask } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'sql_write',
      correlationId: 'corr-sql-write-fail',
    });
    await tasksService.transition(failTask.id, 'running', { summary: 'Running' });
    const badProp = await executor.processDraftSql({
      ownerId: userId,
      taskId: failTask.id,
      connectionId,
      sqlText: "UPDATE customers SET segment = 'InvalidSegmentValue' WHERE customer_id = 4",
      explanation: 'Test CHECK constraint rollback',
    });
    await tasksService.transition(failTask.id, 'awaiting_confirmation', { summary: 'Waiting' });
    const badPropInfo = (await (
      await fetch(`${baseUrl}/v1/proposals/${badProp.proposalId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { proposal: { sql_hash: string } };

    const failConfirm = await fetch(`${baseUrl}/v1/proposals/${badProp.proposalId}/confirm`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql_hash: badPropInfo.proposal.sql_hash }),
    });
    expect(failConfirm.status).toBe(409);
    expect((await failConfirm.json()).error.code).toBe('db.constraint_error');

    const rolledBackRun = (await db.get<{ status: string; committed: number }>(
      'SELECT status, committed FROM query_runs WHERE proposal_id = ?',
      badProp.proposalId
    ))!;
    expect(rolledBackRun.status).toBe('rolled_back');
    expect(rolledBackRun.committed).toBe(0);

    await settings.set('sql_writes', false, 'test-admin');
  });
});
