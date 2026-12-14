import { AppError } from '../core/errors.ts';
import type { AppDbExecutor } from '../db/database.ts';

/**
 * OwnerScopedRepository enforces mandatory tenant/owner isolation (FR-094, TRD §4.1).
 * Unscoped reads of user-owned resources are rejected; cross-owner access returns `resource.not_found`.
 */
export abstract class OwnerScopedRepository {
  protected readonly db: AppDbExecutor;

  constructor(db: AppDbExecutor) {
    this.db = db;
  }

  protected requireOwnerId(ownerId: string): string {
    if (!ownerId || typeof ownerId !== 'string' || ownerId.trim().length === 0) {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Owner context is required.',
        statusCode: 403,
      });
    }
    return ownerId;
  }

  protected assertFound<T>(row: T | undefined | null, entityName = 'Resource'): T {
    if (!row) {
      throw new AppError({
        code: 'resource.not_found',
        message: `${entityName} was not found.`,
        statusCode: 404,
      });
    }
    return row;
  }
}
