import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureSampleSqliteDb } from '../server/fixtures/sampleDb.js';

describe('Phase 0 · Decision Gate & Setup', () => {
  it('creates and seeds the sample SQLite fixture with valid schema and views', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'intellidata-p0-'));
    const dbPath = path.join(tmpDir, 'sample.db');
    ensureSampleSqliteDb(dbPath);

    const db = new DatabaseSync(dbPath, { readOnly: true });
    const tables = db
      .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name")
      .all() as Array<{ name: string; type: string }>;
    const names = tables.map((t) => t.name);
    expect(names).toContain('customers');
    expect(names).toContain('orders');
    expect(names).toContain('products');
    expect(names).toContain('order_items');
    expect(names).toContain('customer_lifetime_value');

    const count = db.prepare('SELECT COUNT(*) as cnt FROM orders').get() as { cnt: number };
    expect(count.cnt).toBe(7);
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
