import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getSettings } from '../core/config.ts';
import { logger } from '../core/logger.ts';
import { runMigrations } from './migrations.ts';

let appDb: DatabaseSync | null = null;
let currentDbPath: string | null = null;

function openAndMigrateDb(targetPath: string): DatabaseSync {
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  runMigrations(db);
  return db;
}

export function getAppDb(customPath?: string): DatabaseSync {
  const settings = getSettings();
  const primaryPath = customPath ?? path.join(settings.dataDir, 'intellidata.db');

  if (appDb && currentDbPath === primaryPath) {
    return appDb;
  }

  if (appDb) {
    appDb.close();
    appDb = null;
    currentDbPath = null;
  }

  let db: DatabaseSync;
  let resolvedPath = primaryPath;

  try {
    db = openAndMigrateDb(primaryPath);
  } catch (err) {
    if (customPath) {
      throw err;
    }
    const fallbackDir = path.join(os.tmpdir(), 'intellidata-data');
    const fallbackPath = path.join(fallbackDir, 'intellidata.db');
    logger.warn('primary_data_dir_unwritable_using_tmp', {
      primaryDir: settings.dataDir,
      fallbackDir,
      reason: err instanceof Error ? err.message : String(err),
    });
    settings.dataDir = fallbackDir;
    resolvedPath = fallbackPath;
    db = openAndMigrateDb(fallbackPath);
  }

  appDb = db;
  currentDbPath = resolvedPath;
  return db;
}

export function closeAppDb(): void {
  if (appDb) {
    appDb.close();
    appDb = null;
    currentDbPath = null;
  }
}
