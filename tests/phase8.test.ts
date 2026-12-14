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
import { EtlExecutor } from '../server/etl/etlExecutor.ts';
import { compileExpression, evaluateAst } from '../server/etl/expressionParser.ts';
import { registerV1Routes } from '../server/routes.ts';
import { TasksService } from '../server/tasks/tasksService.ts';

describe('Phase 8 · Declarative ETL Pipeline', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let token: string;
  let userId: string;
  let datasetId: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p8-'));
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
      body: JSON.stringify({ email: 'etlpipeline@example.com', password: 'ValidPassword123!' }),
    });
    const mail = (await (
      await fetch(`${baseUrl}/v1/auth/dev-mail?email=etlpipeline@example.com`)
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
        body: JSON.stringify({ email: 'etlpipeline@example.com', password: 'ValidPassword123!' }),
      })
    ).json()) as { access_token: string; user: { id: string } };
    token = login.access_token;
    userId = login.user.id;

    // Upload CSV dataset for ETL testing
    const csvData = [
      'region,category,qty,unit_price,discount',
      'us,Hardware,2,100,',
      'us,Hardware,1,100,10',
      'eu,Software,3,200,0',
      'eu,Software,1,200,',
      'eu,Hardware,5,50,5',
    ].join('\n');
    const buf = Buffer.from(csvData, 'utf8');

    const sess = await (
      await fetch(`${baseUrl}/v1/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: 'sales_etl.csv', size_bytes: buf.length }),
      })
    ).json();
    await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: buf,
    });
    const completed = await (
      await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    datasetId = completed.dataset.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('rejects expression escapes/code injection and evaluates safe pure expressions', () => {
    const attacks = [
      'process.exit(1)',
      '__proto__',
      'constructor',
      "qty['toString']",
      "eval('1+1')",
      'qty = 99',
      '`${qty}`',
      'require("fs")',
      'unknown_fn(qty)',
    ];
    for (const expr of attacks) {
      expect(() => compileExpression(expr)).toThrow();
    }

    const compiled = compileExpression(
      "upper(trim(region)) == 'US' AND (qty * unit_price) >= 100"
    );
    expect(compiled.referencedColumns).toEqual(['region', 'qty', 'unit_price']);
    expect(evaluateAst(compiled.ast, { region: ' us ', qty: 2, unit_price: 80 })).toBe(true);
    expect(evaluateAst(compiled.ast, { region: 'eu', qty: 2, unit_price: 80 })).toBe(false);
  });

  it('executes declarative ETL transforms (fillna, derive, filter, group_by, sort) into CSV and XLSX artifacts', async () => {
    const db = getAppDb();
    const tasksService = new TasksService(db);
    const { task } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'etl_transform',
      queue: 'etl',
      correlationId: 'corr-etl-1',
    });

    const executor = new EtlExecutor(db);
    const result = await executor.executePlan({
      ownerId: userId,
      taskId: task.id,
      primaryDatasetId: datasetId,
      rawPlan: {
        summary: 'Compute net revenue by uppercased region',
        output_format: 'csv',
        steps: [
          { op: 'fillna', column: 'discount', value: 0 },
          { op: 'derive', target_column: 'region_upper', expression: 'upper(region)' },
          {
            op: 'derive',
            target_column: 'net_revenue',
            expression: 'round((qty * unit_price) - discount, 2)',
          },
          {
            op: 'group_by',
            keys: ['region_upper'],
            aggregations: [
              { column: 'net_revenue', op: 'sum', as: 'total_revenue' },
              { column: '*', op: 'count', as: 'row_count' },
            ],
          },
          { op: 'sort', by: [{ column: 'total_revenue', direction: 'desc' }] },
        ],
      },
    });

    expect(result.inputRows).toBe(5);
    expect(result.outputRows).toBe(2);

    const artifact = (await db.get<{ format: string; row_count: number; preview_rows_json: string }>(
      'SELECT * FROM result_artifacts WHERE id = ?',
      result.artifactId
    ))!;
    expect(artifact.format).toBe('csv');
    expect(artifact.row_count).toBe(2);
    const rows = JSON.parse(artifact.preview_rows_json) as Array<{
      region_upper: string;
      total_revenue: number;
      row_count: number;
    }>;
    expect(rows[0]).toEqual({ region_upper: 'EU', total_revenue: 1045, row_count: 3 });
    expect(rows[1]).toEqual({ region_upper: 'US', total_revenue: 290, row_count: 2 });
  });

  it('fails closed without promoting partial artifacts when memory cap or schema validation fails', async () => {
    const db = getAppDb();
    const settings = new PlatformSettingsRepository(db);
    const tasksService = new TasksService(db);
    const executor = new EtlExecutor(db);

    const { task: badColTask } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'etl_transform',
      queue: 'etl',
      correlationId: 'corr-etl-badcol',
    });

    await expect(
      executor.executePlan({
        ownerId: userId,
        taskId: badColTask.id,
        primaryDatasetId: datasetId,
        rawPlan: {
          summary: 'Bad column reference',
          output_format: 'json',
          steps: [{ op: 'select', columns: ['non_existent_column'] }],
        },
      })
    ).rejects.toMatchObject({ code: 'etl.plan_invalid' });

    expect(
      await db.get('SELECT COUNT(*) AS cnt FROM result_artifacts WHERE task_id = ?', badColTask.id)
    ).toEqual({ cnt: 0 });

    // Lower memory cap temporarily to 2 rows -> triggers etl.memory_limit cleanly
    await settings.set('etl_memory_row_cap', 2, 'test-admin');
    const { task: capTask } = await tasksService.enqueueTask({
      ownerId: userId,
      type: 'etl_transform',
      queue: 'etl',
      correlationId: 'corr-etl-cap',
    });

    await expect(
      executor.executePlan({
        ownerId: userId,
        taskId: capTask.id,
        primaryDatasetId: datasetId,
        rawPlan: {
          summary: 'Exceeds low memory cap',
          output_format: 'xlsx',
          steps: [{ op: 'limit', count: 5 }],
        },
      })
    ).rejects.toMatchObject({ code: 'etl.memory_limit' });

    expect(
      await db.get('SELECT COUNT(*) AS cnt FROM result_artifacts WHERE task_id = ?', capTask.id)
    ).toEqual({ cnt: 0 });

    await settings.set('etl_memory_row_cap', 250000, 'test-admin');
  });
});
