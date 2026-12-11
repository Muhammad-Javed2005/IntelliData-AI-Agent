import type { DatabaseSync } from 'node:sqlite';
import { deleteObject } from '../adapters/storage.ts';
import { logger } from '../core/logger.ts';
import { TasksService } from '../tasks/tasksService.ts';

export interface RetentionSweepSummary {
  expiredArtifactsRemoved: number;
  expiredFilesCleaned: number;
  expiredSessionsMarked: number;
  stuckTasksExpired: number;
}

/**
 * Sweeps expired result artifacts, uploaded files, stale upload sessions, and stuck tasks.
 * Never deletes active files still referenced by non-expired records.
 */
export function sweepExpiredResources(db: DatabaseSync): RetentionSweepSummary {
  const nowIso = new Date().toISOString();
  let expiredArtifactsRemoved = 0;
  let expiredFilesCleaned = 0;
  let expiredSessionsMarked = 0;

  // 1. Expired result artifacts -> remove storage object + metadata row
  const expiredArtifacts = db
    .prepare('SELECT id, storage_key FROM result_artifacts WHERE expires_at < ?')
    .all(nowIso) as Array<{ id: string; storage_key: string }>;

  for (const art of expiredArtifacts) {
    try {
      deleteObject(art.storage_key);
    } catch {
      // Continue metadata cleanup even if file is already absent
    }
    db.prepare('DELETE FROM result_artifacts WHERE id = ?').run(art.id);
    expiredArtifactsRemoved += 1;
  }

  // 2. Expired uploaded files -> remove file bytes, null chat_sessions.active_dataset_id, mark expired
  const expiredFiles = db
    .prepare("SELECT id, storage_key FROM uploaded_files WHERE status = 'ready' AND expires_at < ?")
    .all(nowIso) as Array<{ id: string; storage_key: string }>;

  for (const file of expiredFiles) {
    try {
      deleteObject(file.storage_key);
    } catch {
      // Ignore missing physical file
    }
    db.prepare(
      `UPDATE chat_sessions SET active_dataset_id = NULL, updated_at = ?
       WHERE active_dataset_id IN (SELECT id FROM datasets WHERE file_id = ?)`
    ).run(nowIso, file.id);
    db.prepare("UPDATE uploaded_files SET status = 'expired' WHERE id = ?").run(file.id);
    expiredFilesCleaned += 1;
  }

  // 3. Expired open upload sessions -> mark expired
  const sessRes = db
    .prepare("UPDATE upload_sessions SET status = 'expired' WHERE status = 'open' AND expires_at < ?")
    .run(nowIso);
  expiredSessionsMarked = Number(sessRes.changes ?? 0);

  // 4. Stuck non-terminal tasks past max age (30 minutes default)
  const stuckTasksExpired = new TasksService(db).sweepStuck(30 * 60_000);

  if (
    expiredArtifactsRemoved > 0 ||
    expiredFilesCleaned > 0 ||
    expiredSessionsMarked > 0 ||
    stuckTasksExpired > 0
  ) {
    logger.info('retention_sweep_completed', {
      expiredArtifactsRemoved,
      expiredFilesCleaned,
      expiredSessionsMarked,
      stuckTasksExpired,
    });
  }

  return {
    expiredArtifactsRemoved,
    expiredFilesCleaned,
    expiredSessionsMarked,
    stuckTasksExpired,
  };
}
