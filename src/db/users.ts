import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { getAppDb, isCloudSqlConfigured } from '../../server/db/database.ts';
import type { UserRow } from '../../server/auth/authRepo.ts';
import { db } from './index.ts';
import { users } from './schema.ts';

export async function upsertFirebaseUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}): Promise<UserRow> {
  const emailNormalized = params.email.trim().toLowerCase();
  const now = new Date().toISOString();
  const displayName = (params.displayName || emailNormalized.split('@')[0] || 'User')
    .trim()
    .slice(0, 80);
  const verifiedAt = params.emailVerified ? now : null;

  if (!isCloudSqlConfigured()) {
    const appDb = getAppDb();
    const byUid = await appDb.get<UserRow>(
      'SELECT * FROM users WHERE firebase_uid = ?',
      params.uid
    );
    if (byUid) {
      await appDb.run(
        `UPDATE users
         SET email_normalized = ?,
             display_name = ?,
             email_verified_at = COALESCE(email_verified_at, ?),
             updated_at = ?
         WHERE id = ?`,
        emailNormalized,
        displayName,
        verifiedAt,
        now,
        byUid.id
      );
      return (await appDb.get<UserRow>('SELECT * FROM users WHERE id = ?', byUid.id))!;
    }

    const byEmail = await appDb.get<UserRow>(
      'SELECT * FROM users WHERE email_normalized = ?',
      emailNormalized
    );
    if (byEmail) {
      await appDb.run(
        `UPDATE users
         SET firebase_uid = ?,
             email_verified_at = COALESCE(email_verified_at, ?),
             updated_at = ?
         WHERE id = ?`,
        params.uid,
        verifiedAt,
        now,
        byEmail.id
      );
      return (await appDb.get<UserRow>('SELECT * FROM users WHERE id = ?', byEmail.id))!;
    }

    const id = crypto.randomUUID();
    await appDb.run(
      `INSERT INTO users
       (id, firebase_uid, email_normalized, display_name, password_hash, status, email_verified_at, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', 'active', ?, 'user', ?, ?)`,
      id,
      params.uid,
      emailNormalized,
      displayName,
      verifiedAt,
      now,
      now
    );
    return (await appDb.get<UserRow>('SELECT * FROM users WHERE id = ?', id))!;
  }

  try {
    // Link existing email/password account if email matches and firebase_uid isn't attached yet
    const existingByEmail = await db
      .select()
      .from(users)
      .where(eq(users.email_normalized, emailNormalized))
      .limit(1);

    if (existingByEmail[0] && !existingByEmail[0].firebase_uid) {
      const updated = await db
        .update(users)
        .set({
          firebase_uid: params.uid,
          email_verified_at: existingByEmail[0].email_verified_at ?? verifiedAt,
          updated_at: now,
        })
        .where(eq(users.id, existingByEmail[0].id))
        .returning();
      return updated[0] as UserRow;
    }

    const result = await db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        firebase_uid: params.uid,
        email_normalized: emailNormalized,
        display_name: displayName,
        password_hash: '',
        status: 'active',
        email_verified_at: verifiedAt,
        role: 'user',
        created_at: now,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: users.firebase_uid,
        set: {
          email_normalized: emailNormalized,
          display_name: displayName,
          email_verified_at: verifiedAt,
          updated_at: now,
        },
      })
      .returning();

    return result[0] as UserRow;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
