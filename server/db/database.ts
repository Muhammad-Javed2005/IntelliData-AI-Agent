import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from '../core/config.js';
import { runMigrations } from './migrations.js';

let appDb: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function getAppDb(customPath?: string): DatabaseSync {
  const settings = getSettings();
  const targetPath = customPath ?? path.join(settings.dataDir, 'intellidata.db');

  if (appDb && currentDbPath === targetPath) {
    return appDb;
  }

  if (appDb) {
    appDb.close();
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  runMigrations(db);

  appDb = db;
  currentDbPath = targetPath;
  return db;
}

export function closeAppDb(): void {
  if (appDb) {
    appDb.close();
    appDb = null;
    currentDbPath = null;
  }
}
