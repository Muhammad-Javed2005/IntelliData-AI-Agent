import type { DatabaseSync } from 'node:sqlite';

export class PlatformSettingsRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  getAll(): Record<string, unknown> {
    const rows = this.db
      .prepare('SELECT key, value_json FROM platform_settings ORDER BY key ASC')
      .all() as Array<{ key: string; value_json: string }>;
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

  get<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare('SELECT value_json FROM platform_settings WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown, actorId: string): void {
    this.db
      .prepare(
        `INSERT INTO platform_settings (key, value_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), actorId, new Date().toISOString());
  }
}
