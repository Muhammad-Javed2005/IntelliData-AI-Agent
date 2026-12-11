import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import ExcelJS from 'exceljs';
import { createApiApp } from '../server/app.js';
import { resetSettingsCache } from '../server/core/config.js';
import { closeAppDb } from '../server/db/database.js';
import { registerV1Routes } from '../server/routes.js';
import { clearRateLimits } from '../server/core/rateLimit.js';
import { maskPreviewRows } from '../server/files/masking.js';

describe('Phase 4 · File Upload & Dataset Profiling', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let token: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p4-'));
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
      body: JSON.stringify({ email: 'etluser@example.com', password: 'ValidPassword123!' }),
    });
    const mailRes = await fetch(`${baseUrl}/v1/auth/dev-mail?email=etluser@example.com`);
    const mail = (await mailRes.json()) as { items: Array<{ action_url: string }> };
    const verifyTok = new URL(mail.items[0].action_url).searchParams.get('token');
    await fetch(`${baseUrl}/v1/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: verifyTok }),
    });
    const loginRes = await fetch(`${baseUrl}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'etluser@example.com', password: 'ValidPassword123!' }),
    });
    token = ((await loginRes.json()) as { access_token: string }).access_token;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeAppDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
    resetSettingsCache();
  });

  it('uploads and resumes a multi-part CSV file, strips path traversal names, and profiles columns', async () => {
    // Generate > 2 MB CSV to force multi-part upload & resume
    const lines = ['order_id,customer_email,amount,region'];
    for (let i = 1; i <= 55000; i++) {
      lines.push(`${i},user${i}@example.com,${(i * 1.5).toFixed(2)},${i % 2 === 0 ? 'US' : 'EU'}`);
    }
    const csvBuf = Buffer.from(lines.join('\n'), 'utf8');

    const sessRes = await fetch(`${baseUrl}/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_name: '../../evil/sales_data.csv',
        size_bytes: csvBuf.length,
        content_type: 'text/csv',
      }),
    });
    expect(sessRes.status).toBe(201);
    const sess = (await sessRes.json()) as {
      session_id: string;
      chunk_size: number;
      total_parts: number;
    };
    expect(sess.total_parts).toBeGreaterThanOrEqual(2);

    // Upload part 1, simulate interruption, check session status, then upload remaining parts
    const p1 = csvBuf.subarray(0, sess.chunk_size);
    await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: p1,
    });

    const statusCheck = await (
      await fetch(`${baseUrl}/v1/uploads/${sess.session_id}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    expect(statusCheck.uploaded_parts).toEqual([1]);

    for (let part = 2; part <= sess.total_parts; part++) {
      const start = (part - 1) * sess.chunk_size;
      const chunk = csvBuf.subarray(start, Math.min(csvBuf.length, start + sess.chunk_size));
      const putRes = await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/parts/${part}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: chunk,
      });
      expect(putRes.status).toBe(200);
    }

    const completeRes = await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as {
      file: { storage_key: string };
      dataset: { row_count: number; column_count: number; profile: { preview_rows: unknown[] } };
    };
    expect(completed.file.storage_key).not.toContain('..');
    expect(completed.dataset.row_count).toBe(55000);
    expect(completed.dataset.column_count).toBe(4);
    expect(completed.dataset.profile.preview_rows.length).toBe(100);
  });

  it('rejects unsupported, malformed JSON, and encrypted OLE2 files with specific error codes', async () => {
    const badExt = await fetch(`${baseUrl}/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_name: 'script.exe', size_bytes: 100 }),
    });
    expect(badExt.status).toBe(400);
    expect((await badExt.json()).error.code).toBe('file.unsupported_format');

    // Non-array JSON rejected with file.malformed
    const badJsonBuf = Buffer.from('{"not_an_array": true}', 'utf8');
    const s1 = await (
      await fetch(`${baseUrl}/v1/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: 'obj.json', size_bytes: badJsonBuf.length }),
      })
    ).json();
    await fetch(`${baseUrl}/v1/uploads/${s1.session_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: badJsonBuf,
    });
    const c1 = await fetch(`${baseUrl}/v1/uploads/${s1.session_id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(c1.status).toBe(400);
    expect((await c1.json()).error.code).toBe('file.malformed');

    // Encrypted OLE2 magic bytes (.xlsx) rejected with file.encrypted
    const oleHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
    const s2 = await (
      await fetch(`${baseUrl}/v1/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: 'locked.xlsx', size_bytes: oleHeader.length }),
      })
    ).json();
    await fetch(`${baseUrl}/v1/uploads/${s2.session_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: oleHeader,
    });
    const c2 = await fetch(`${baseUrl}/v1/uploads/${s2.session_id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(c2.status).toBe(400);
    expect((await c2.json()).error.code).toBe('file.encrypted');
  });

  it('supports Excel workbooks with worksheet selection and masks sensitive sample values', async () => {
    const wb = new ExcelJS.Workbook();
    const s1 = wb.addWorksheet('Summary');
    s1.addRow(['metric', 'val']);
    s1.addRow(['revenue', 5000]);
    const s2 = wb.addWorksheet('Details');
    s2.addRow(['id', 'item', 'qty']);
    s2.addRow([1, 'Sensor', 10]);
    s2.addRow([2, 'Gateway', 4]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const sess = await (
      await fetch(`${baseUrl}/v1/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_name: 'workbook.xlsx', size_bytes: buf.length }),
      })
    ).json();
    await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: buf,
    });
    const done = await (
      await fetch(`${baseUrl}/v1/uploads/${sess.session_id}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    expect(done.dataset.worksheet).toBe('Summary');
    expect(done.dataset.available_worksheets).toEqual(['Summary', 'Details']);

    const switchRes = await fetch(`${baseUrl}/v1/datasets/${done.dataset.id}/worksheet`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ worksheet: 'Details' }),
    });
    expect(switchRes.status).toBe(200);
    const switched = await switchRes.json();
    expect(switched.dataset.worksheet).toBe('Details');
    expect(switched.dataset.row_count).toBe(2);

    const masked = maskPreviewRows([
      { email: 'alice@company.com', password: 'secret', ssn: '123-45-6789', notes: 'Ref 123-45-6789', city: 'NYC' },
    ]);
    expect(masked[0].password).toBe('[MASKED]');
    expect(masked[0].ssn).toBe('[MASKED]');
    expect(masked[0].notes).toBe('Ref ***-**-****');
    expect(masked[0].email).toBe('al***@company.com');
    expect(masked[0].city).toBe('NYC');
  });
});
