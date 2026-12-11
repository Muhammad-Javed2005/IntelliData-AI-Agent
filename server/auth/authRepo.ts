import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export interface UserRow {
  id: string;
  email_normalized: string;
  display_name: string;
  password_hash: string;
  status: 'active' | 'suspended' | 'deactivated';
  email_verified_at: string | null;
  role: 'user' | 'admin';
  created_at: string;
  updated_at: string;
}

export interface EmailTokenRow {
  id: string;
  user_id: string;
  purpose: 'verify_email' | 'reset_password';
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  replaced_by: string | null;
  created_at: string;
}

export class AuthRepository {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  findUserByEmail(emailNormalized: string): UserRow | undefined {
    return this.db
      .prepare('SELECT * FROM users WHERE email_normalized = ?')
      .get(emailNormalized) as unknown as UserRow | undefined;
  }

  findUserById(id: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow | undefined;
  }

  countAdmins(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'")
      .get() as { cnt: number };
    return row.cnt;
  }

  createUser(params: {
    id: string;
    emailNormalized: string;
    displayName: string;
    passwordHash: string;
    role: 'user' | 'admin';
    emailVerifiedAt?: string | null;
  }): UserRow {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO users
         (id, email_normalized, display_name, password_hash, status, email_verified_at, role, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`
      )
      .run(
        params.id,
        params.emailNormalized,
        params.displayName,
        params.passwordHash,
        params.emailVerifiedAt ?? null,
        params.role,
        now,
        now
      );
    return this.findUserById(params.id)!;
  }

  markEmailVerified(userId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?')
      .run(now, now, userId);
  }

  updatePasswordHash(userId: string, passwordHash: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, now, userId);
  }

  updateProfile(userId: string, displayName: string): UserRow {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?')
      .run(displayName, now, userId);
    return this.findUserById(userId)!;
  }

  updateUserStatus(userId: string, status: 'active' | 'suspended' | 'deactivated'): UserRow | undefined {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, userId);
    return this.findUserById(userId);
  }

  listUsers(limit = 100, offset = 0): UserRow[] {
    return this.db
      .prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(limit, offset) as unknown as UserRow[];
  }

  createEmailToken(params: {
    userId: string;
    purpose: 'verify_email' | 'reset_password';
    tokenHash: string;
    expiresAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        crypto.randomUUID(),
        params.userId,
        params.purpose,
        params.tokenHash,
        params.expiresAt,
        new Date().toISOString()
      );
  }

  consumeEmailToken(
    tokenHash: string,
    purpose: 'verify_email' | 'reset_password'
  ): EmailTokenRow | null {
    const now = new Date().toISOString();
    const row = this.db
      .prepare(
        `SELECT * FROM email_tokens
         WHERE token_hash = ? AND purpose = ? AND consumed_at IS NULL AND expires_at > ?`
      )
      .get(tokenHash, purpose, now) as unknown as EmailTokenRow | undefined;
    if (!row) return null;

    const result = this.db
      .prepare('UPDATE email_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL')
      .run(now, row.id);
    if (result.changes !== 1) return null;
    return row;
  }

  invalidateEmailTokens(userId: string, purpose: 'verify_email' | 'reset_password'): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE email_tokens SET consumed_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL'
      )
      .run(now, userId, purpose);
  }

  createRefreshToken(params: {
    id: string;
    userId: string;
    familyId: string;
    tokenHash: string;
    expiresAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, revoked_at, replaced_by, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`
      )
      .run(
        params.id,
        params.userId,
        params.familyId,
        params.tokenHash,
        params.expiresAt,
        new Date().toISOString()
      );
  }

  findRefreshTokenByHash(tokenHash: string): RefreshTokenRow | undefined {
    return this.db
      .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?')
      .get(tokenHash) as unknown as RefreshTokenRow | undefined;
  }

  rotateRefreshToken(oldId: string, newId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? WHERE id = ?')
      .run(now, newId, oldId);
  }

  revokeRefreshFamily(familyId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?')
      .run(now, familyId);
  }

  revokeAllRefreshTokensForUser(userId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?')
      .run(now, userId);
  }
}
