import crypto from 'node:crypto';
import { AuditRepository } from '../audit/auditRepo.ts';
import type { AppDb } from '../db/database.ts';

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
  private readonly db: AppDb;
  private readonly auditRepo: AuditRepository;

  constructor(db: AppDb) {
    this.db = db;
    this.auditRepo = new AuditRepository(db);
  }

  async getActiveConsent(userId: string, scope = AI_PROCESSING_SCOPE): Promise<ConsentRow | null> {
    const row = await this.db.get<ConsentRow>(
      `SELECT * FROM consents
       WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL
       ORDER BY granted_at DESC LIMIT 1`,
      userId,
      scope
    );
    return row ?? null;
  }

  async listByUser(userId: string): Promise<ConsentRow[]> {
    return this.db.all<ConsentRow>(
      'SELECT * FROM consents WHERE user_id = ? ORDER BY granted_at DESC',
      userId
    );
  }

  async grantConsent(params: {
    userId: string;
    scope?: string;
    policyVersion?: string;
    providerScope?: string;
    correlationId?: string;
  }): Promise<ConsentRow> {
    const scope = params.scope ?? AI_PROCESSING_SCOPE;
    const policyVersion = params.policyVersion ?? CURRENT_POLICY_VERSION;
    const providerScope = params.providerScope ?? 'external_llm_providers';
    const now = new Date().toISOString();

    const existing = await this.getActiveConsent(params.userId, scope);
    if (
      existing &&
      existing.policy_version === policyVersion &&
      existing.provider_scope === providerScope
    ) {
      return existing;
    }

    const id = crypto.randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.run(
        'UPDATE consents SET withdrawn_at = ? WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL',
        now,
        params.userId,
        scope
      );

      await tx.run(
        `INSERT INTO consents (id, user_id, scope, policy_version, provider_scope, granted_at, withdrawn_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        id,
        params.userId,
        scope,
        policyVersion,
        providerScope,
        now
      );
    });

    await this.auditRepo.record({
      actorId: params.userId,
      action: 'consent.granted',
      resourceType: 'consent',
      resourceId: id,
      outcome: 'success',
      metadata: { scope, policy_version: policyVersion, provider_scope: providerScope },
    });

    return (await this.db.get<ConsentRow>('SELECT * FROM consents WHERE id = ?', id))!;
  }

  async withdrawConsent(userId: string, scope = AI_PROCESSING_SCOPE): Promise<number> {
    const now = new Date().toISOString();
    const res = await this.db.run(
      'UPDATE consents SET withdrawn_at = ? WHERE user_id = ? AND scope = ? AND withdrawn_at IS NULL',
      now,
      userId,
      scope
    );

    if (res.changes > 0) {
      await this.auditRepo.record({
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
