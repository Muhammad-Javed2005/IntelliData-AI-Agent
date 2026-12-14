import crypto from 'node:crypto';
import type { AppDbExecutor } from '../db/database.ts';

export interface UserRow {
  id: string;
  firebase_uid?: string | null;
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
  private readonly db: AppDbExecutor;

  constructor(db: AppDbExecutor) {
    this.db = db;
  }

  async findUserByEmail(emailNormalized: string): Promise<UserRow | undefined> {
    return this.db.get<UserRow>(
      'SELECT * FROM users WHERE email_normalized = ?',
      emailNormalized
    );
  }

  async findUserById(id: string): Promise<UserRow | undefined> {
    return this.db.get<UserRow>('SELECT * FROM users WHERE id = ?', id);
  }

  async findUserByFirebaseUid(uid: string): Promise<UserRow | undefined> {
    return this.db.get<UserRow>('SELECT * FROM users WHERE firebase_uid = ?', uid);
  }

  async countAdmins(): Promise<number> {
    const row = await this.db.get<{ cnt: number | string }>(
      "SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'"
    );
    return Number(row?.cnt ?? 0);
  }

  async createUser(params: {
    id: string;
    emailNormalized: string;
    displayName: string;
    passwordHash: string;
    role: 'user' | 'admin';
    emailVerifiedAt?: string | null;
    firebaseUid?: string | null;
  }): Promise<UserRow> {
    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO users
       (id, firebase_uid, email_normalized, display_name, password_hash, status, email_verified_at, role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
      params.id,
      params.firebaseUid ?? null,
      params.emailNormalized,
      params.displayName,
      params.passwordHash,
      params.emailVerifiedAt ?? null,
      params.role,
      now,
      now
    );
    return (await this.findUserById(params.id))!;
  }

  async markEmailVerified(userId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?',
      now,
      now,
      userId
    );
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
      passwordHash,
      now,
      userId
    );
  }

  async updateProfile(userId: string, displayName: string): Promise<UserRow> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?',
      displayName,
      now,
      userId
    );
    return (await this.findUserById(userId))!;
  }

  async updateUserStatus(
    userId: string,
    status: 'active' | 'suspended' | 'deactivated'
  ): Promise<UserRow | undefined> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE users SET status = ?, updated_at = ? WHERE id = ?',
      status,
      now,
      userId
    );
    return this.findUserById(userId);
  }

  async listUsers(limit = 100, offset = 0): Promise<UserRow[]> {
    return this.db.all<UserRow>(
      'SELECT * FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?',
      limit,
      offset
    );
  }

  async createEmailToken(params: {
    userId: string;
    purpose: 'verify_email' | 'reset_password';
    tokenHash: string;
    expiresAt: string;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      crypto.randomUUID(),
      params.userId,
      params.purpose,
      params.tokenHash,
      params.expiresAt,
      new Date().toISOString()
    );
  }

  async consumeEmailToken(
    tokenHash: string,
    purpose: 'verify_email' | 'reset_password'
  ): Promise<EmailTokenRow | null> {
    const now = new Date().toISOString();
    const row = await this.db.get<EmailTokenRow>(
      `SELECT * FROM email_tokens
       WHERE token_hash = ? AND purpose = ? AND consumed_at IS NULL AND expires_at > ?`,
      tokenHash,
      purpose,
      now
    );
    if (!row) return null;

    const result = await this.db.run(
      'UPDATE email_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL',
      now,
      row.id
    );
    if (result.changes !== 1) return null;
    return row;
  }

  async invalidateEmailTokens(
    userId: string,
    purpose: 'verify_email' | 'reset_password'
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE email_tokens SET consumed_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL',
      now,
      userId,
      purpose
    );
  }

  async createRefreshToken(params: {
    id: string;
    userId: string;
    familyId: string;
    tokenHash: string;
    expiresAt: string;
  }): Promise<void> {
    await this.db.run(
      `INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, expires_at, revoked_at, replaced_by, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
      params.id,
      params.userId,
      params.familyId,
      params.tokenHash,
      params.expiresAt,
      new Date().toISOString()
    );
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRow | undefined> {
    return this.db.get<RefreshTokenRow>(
      'SELECT * FROM refresh_tokens WHERE token_hash = ?',
      tokenHash
    );
  }

  async rotateRefreshToken(oldId: string, newId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? WHERE id = ?',
      now,
      newId,
      oldId
    );
  }

  async revokeRefreshFamily(familyId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?',
      now,
      familyId
    );
  }

  async revokeAllRefreshTokensForUser(userId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      'UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?',
      now,
      userId
    );
  }
}
