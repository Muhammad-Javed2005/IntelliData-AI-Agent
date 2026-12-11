import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AuditRepository } from '../audit/auditRepo.ts';

export const AI_PROCESSING_SCOPE = 'ai_data_processing';
export const CURRENT_POLICY_VERSION = '2026-01';

export interface ConsentRow {
  id: string;
  user_id: string;
  scope: string;
  policy_version: string;
  provider_scope: string;
  granted_at: string;
  withdrawn_at: string | null;
}

export class ConsentsRepository {
  private readonly db: DatabaseSync;
  private readonly auditRepo: AuditRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.auditRepo = new AuditRepository(db);
  }

  getActiveConsent(userId: string, scope = AI_PROCESSING_SCOPE): ConsentRow | null {
    const row = this.db
      .prepare(
        `SELECT * FROM consents
         WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL
         ORDER BY granted_at DESC LIMIT 1`
      )
      .get(userId, scope) as ConsentRow | undefined;
    return row ?? null;
  }

  listByUser(userId: string): ConsentRow[] {
    return this.db
      .prepare('SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC')
      .all(userId) as unknown as ConsentRow[];
  }

  grantConsent(params: {
    userId: string;
    scope?: string;
    policyVersion?: string;
    providerScope?: string;
    correlationId?: string;
  }): ConsentRow {
    const scope = params.scope ?? AI_PROCESSING_SCOPE;
    const policyVersion = params.policyVersion ?? CURRENT_POLICY_VERSION;
    const providerScope = params.providerScope ?? 'external_llm_providers';
    const now = new Date().toISOString();

    const existing = this.getActiveConsent(params.userId, scope);
    if (existing && existing.policy_version === policyVersion && existing.provider_scope === providerScope) {
      return existing;
    }

    const id = crypto.randomUUID();
    this.db.exec('BEGIN;');
    try {
      this.db
        .prepare('UPDATE consents SET withdrawn_at = ? WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL')
        .run(now, params.userId, scope);

      this.db
        .prepare(
          `INSERT INTO consents (id, user_id, scope, policy_version, provider_scope, granted_at, withdrawn_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(id, params.userId, scope, policyVersion, providerScope, now);

      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.auditRepo.record({
      actorId: params.userId,
      action: 'consent.granted',
      resourceType: 'consent',
      resourceId: id,
      outcome: 'success',
      metadata: { scope, policy_version: policyVersion, provider_scope: providerScope },
    });

    return this.db.prepare('SELECT * FROM consents WHERE id = ?').get(id) as unknown as ConsentRow;
  }

  withdrawConsent(userId: string, scope = AI_PROCESSING_SCOPE): number {
    const now = new Date().toISOString();
    const res = this.db
      .prepare('UPDATE consents SET withdrawn_at = ? WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL')
      .run(now, userId, scope);

    if (res.changes > 0) {
      this.auditRepo.record({
        actorId: userId,
        action: 'consent.withdrawn',
        resourceType: 'consent',
        resourceId: scope,
        outcome: 'success',
        metadata: { scope },
      });
    }
    return Number(res.changes);
  }
}
