import type { AppDbExecutor } from '../db/database.ts';

export class PlatformSettingsRepository {
  private readonly db: AppDbExecutor;

  constructor(db: AppDbExecutor) {
    this.db = db;
  }

  async getAll(): Promise<Record<string, unknown>> {
    const rows = await this.db.all<{ key: string; value_json: string }>(
      'SELECT key, value_json FROM platform_settings ORDER BY key ASC'
    );
    const result: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        result[row.key] = JSON.parse(row.value_json);
      } catch {
        result[row.key] = row.value_json;
      }
    }
    return result;
  }

  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.get<{ value_json: string }>(
      'SELECT value_json FROM platform_settings WHERE key = ?',
      key
    );
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  async set(key: string, value: unknown, actorId: string): Promise<void> {
    await this.db.run(
      `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      key,
      JSON.stringify(value),
      actorId,
      new Date().toISOString()
    );
  }
}
