import { deleteObject } from '../adapters/storage.ts';
import { logger } from '../core/logger.ts';
import type { AppDb } from '../db/database.ts';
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
export async function sweepExpiredResources(db: AppDb): Promise<RetentionSweepSummary> {
  const nowIso = new Date().toISOString();
  let expiredArtifactsRemoved = 0;
  let expiredFilesCleaned = 0;
  let expiredSessionsMarked = 0;

  // 1. Expired result artifacts -> remove storage object + metadata row
  const expiredArtifacts = await db.all<{ id: string; storage_key: string }>(
    'SELECT id, storage_key FROM result_artifacts WHERE expires_at < ?',
    nowIso
  );

  for (const art of expiredArtifacts) {
    try {
      deleteObject(art.storage_key);
    } catch {
      // Continue metadata cleanup even if file is already absent
    }
    await db.run('DELETE FROM result_artifacts WHERE id = ?', art.id);
    expiredArtifactsRemoved += 1;
  }

  // 2. Expired uploaded files -> remove file bytes, null chat_sessions.active_dataset_id, mark expired
  const expiredFiles = await db.all<{ id: string; storage_key: string }>(
    "SELECT id, storage_key FROM uploaded_files WHERE status = 'ready' AND expires_at < ?",
    nowIso
  );

  for (const file of expiredFiles) {
    try {
      deleteObject(file.storage_key);
    } catch {
      // Ignore missing physical file
    }
    await db.run(
      `UPDATE chat_sessions SET active_dataset_id = NULL, updated_at = ?
       WHERE active_dataset_id IN (SELECT id FROM datasets WHERE file_id = ?)`,
      nowIso,
      file.id
    );
    await db.run("UPDATE uploaded_files SET status = 'expired' WHERE id = ?", file.id);
    expiredFilesCleaned += 1;
  }

  // 3. Expired open upload sessions -> mark expired
  const sessRes = await db.run(
    "UPDATE upload_sessions SET status = 'expired' WHERE status = 'open' AND expires_at < ?",
    nowIso
  );
  expiredSessionsMarked = Number(sessRes.changes ?? 0);

  // 4. Stuck non-terminal tasks past max age (30 minutes default)
  const stuckTasksExpired = await new TasksService(db).sweepStuck(30 * 60_000);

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
