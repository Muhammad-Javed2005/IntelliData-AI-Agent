import crypto from 'node:crypto';
import { upsertFirebaseUser } from '../../src/db/users.ts';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import { EmailAdapter, type EmailDeliveryResult } from '../adapters/email.ts';
import { AuditRepository } from '../audit/auditRepo.ts';
import { getSettings } from '../core/config.ts';
import { AppError } from '../core/errors.ts';
import { PlatformSettingsRepository } from '../core/settingsRepo.ts';
import type { AppDb } from '../db/database.ts';
import { AuthRepository, type UserRow } from './authRepo.ts';
import {
  dummyPasswordWork,
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from './passwords.ts';
import { generateOpaqueToken, hashOpaqueToken, signAccessToken } from './tokens.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

export function serializeUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email_normalized,
    display_name: user.display_name,
    role: user.role,
    status: user.status,
    email_verified: Boolean(user.email_verified_at),
    email_verified_at: user.email_verified_at,
    created_at: user.created_at,
  };
}

export function normalizeEmail(email: string): string {
  const normalized = (email || '').trim().toLowerCase();
  if (!EMAIL_REGEX.test(normalized) || normalized.length > 254) {
    throw new AppError({
      code: 'validation.invalid_field',
      field: 'email',
      message: 'Please enter a valid email address.',
      statusCode: 400,
    });
  }
  return normalized;
}

export class AuthService {
  private readonly db: AppDb;
  private readonly repo: AuthRepository;
  private readonly audit: AuditRepository;
  private readonly emailAdapter: EmailAdapter;
  private readonly settingsRepo: PlatformSettingsRepository;

  constructor(db: AppDb) {
    this.db = db;
    this.repo = new AuthRepository(db);
    this.audit = new AuditRepository(db);
    this.emailAdapter = new EmailAdapter(db);
    this.settingsRepo = new PlatformSettingsRepository(db);
  }

  private async getMinPasswordLen(): Promise<number> {
    return this.settingsRepo.get<number>('min_password_length', 12);
  }

  private async sendVerificationEmail(user: UserRow): Promise<EmailDeliveryResult> {
    const rawToken = generateOpaqueToken();
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAt = new Date(Date.now() + VERIFY_TTL_MS).toISOString();
    await this.repo.invalidateEmailTokens(user.id, 'verify_email');
    await this.repo.createEmailToken({
      userId: user.id,
      purpose: 'verify_email',
      tokenHash,
      expiresAt,
    });
    const appUrl = getSettings().appUrl.replace(/\/+$/, '');
    const actionUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    return this.emailAdapter.sendTransactionalEmail({
      to: user.email_normalized,
      subject: 'Verify your IntelliData-AI email address',
      bodyText: `Verify your IntelliData-AI account by visiting: ${actionUrl} (expires in 24 hours).`,
      actionUrl,
      purpose: 'verify_email',
    });
  }

  async register(input: { email: string; password: string; displayName?: string }) {
    const email = normalizeEmail(input.email);
    validatePasswordPolicy(input.password, await this.getMinPasswordLen());

    const existing = await this.repo.findUserByEmail(email);
    if (existing) {
      throw new AppError({
        code: 'validation.invalid_field',
        field: 'email',
        message: 'An account with this email address cannot be registered.',
        statusCode: 400,
      });
    }

    const passwordHash = await hashPassword(input.password);
    const user = await this.repo.createUser({
      id: crypto.randomUUID(),
      emailNormalized: email,
      displayName: (input.displayName || email.split('@')[0]).trim().slice(0, 80),
      passwordHash,
      role: 'user',
      emailVerifiedAt: null,
    });

    const delivery = await this.sendVerificationEmail(user);
    await this.audit.record({
      actorId: user.id,
      action: 'auth.register',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'success',
    });

    return {
      message: delivery.delivered
        ? 'Account created. Please check your email for a verification link.'
        : 'Account created, but email delivery failed in this environment.',
      user: serializeUser(user),
      email_delivery: delivery,
    };
  }

  async verifyEmail(rawToken: string): Promise<{ message: string }> {
    if (!rawToken || rawToken.length < 16) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Verification token is invalid or expired.',
        statusCode: 400,
      });
    }
    const tokenHash = hashOpaqueToken(rawToken);
    const consumed = await this.repo.consumeEmailToken(tokenHash, 'verify_email');
    if (!consumed) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Verification link is invalid, expired, or already used.',
        statusCode: 400,
      });
    }

    await this.repo.markEmailVerified(consumed.user_id);
    await this.audit.record({
      actorId: consumed.user_id,
      action: 'auth.verify_email',
      resourceType: 'user',
      resourceId: consumed.user_id,
      outcome: 'success',
    });
    return { message: 'Email address verified. You may now sign in.' };
  }

  async resendVerification(rawEmail: string): Promise<{ message: string }> {
    const email = normalizeEmail(rawEmail);
    const user = await this.repo.findUserByEmail(email);
    if (!user || user.status !== 'active' || user.email_verified_at) {
      // Uniform timing & response (ER-003)
      await dummyPasswordWork();
    } else {
      await this.sendVerificationEmail(user);
      await this.audit.record({
        actorId: user.id,
        action: 'auth.resend_verification',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'success',
      });
    }
    return {
      message:
        'If an eligible unverified account exists for that email, a verification link has been sent.',
    };
  }

  async issueSessionForUser(user: UserRow) {
    const accessToken = await signAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
    });
    const rawRefresh = generateOpaqueToken();
    const familyId = crypto.randomUUID();
    await this.repo.createRefreshToken({
      id: crypto.randomUUID(),
      userId: user.id,
      familyId,
      tokenHash: hashOpaqueToken(rawRefresh),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS).toISOString(),
    });

    return {
      access_token: accessToken,
      refresh_token: rawRefresh,
      user: serializeUser(user),
    };
  }

  async loginWithFirebaseIdToken(idToken: string) {
    if (!idToken || idToken.trim().length < 20) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Invalid Google sign-in token.',
        statusCode: 401,
      });
    }

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(idToken.trim());
    } catch {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Google sign-in verification failed. Please try again.',
        statusCode: 401,
      });
    }

    if (!decoded.email) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Google account did not provide an email address.',
        statusCode: 400,
      });
    }

    const user = await upsertFirebaseUser({
      uid: decoded.uid,
      email: decoded.email,
      displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
      emailVerified: Boolean(decoded.email_verified),
    });

    if (user.status !== 'active') {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Account is unavailable or suspended.',
        statusCode: 403,
      });
    }

    const session = await this.issueSessionForUser(user);
    await this.audit.record({
      actorId: user.id,
      action: 'auth.firebase_login',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'success',
    });

    return session;
  }

  async login(input: { email: string; password: string }) {
    const email = normalizeEmail(input.email);
    const user = await this.repo.findUserByEmail(email);
    if (!user || user.status !== 'active') {
      await dummyPasswordWork();
      await this.audit.record({
        actorId: user?.id ?? null,
        action: 'auth.login',
        resourceType: 'user',
        resourceId: user?.id ?? null,
        outcome: 'failure',
      });
      throw new AppError({
        code: 'auth.invalid_credentials',
        message: 'Invalid email or password.',
        statusCode: 401,
      });
    }

    if (!user.password_hash) {
      await dummyPasswordWork();
      await this.audit.record({
        actorId: user.id,
        action: 'auth.login',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'failure',
      });
      throw new AppError({
        code: 'auth.invalid_credentials',
        message: 'This account uses Google Sign-In. Please continue with Google.',
        statusCode: 401,
      });
    }

    const ok = await verifyPassword(input.password, user.password_hash);
    if (!ok) {
      await this.audit.record({
        actorId: user.id,
        action: 'auth.login',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'failure',
      });
      throw new AppError({
        code: 'auth.invalid_credentials',
        message: 'Invalid email or password.',
        statusCode: 401,
      });
    }

    const session = await this.issueSessionForUser(user);
    await this.audit.record({
      actorId: user.id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'success',
    });

    return session;
  }

  async refresh(rawRefresh: string | undefined) {
    if (!rawRefresh) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Refresh token missing.',
        statusCode: 401,
      });
    }
    const existing = await this.repo.findRefreshTokenByHash(hashOpaqueToken(rawRefresh));
    if (!existing) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Invalid refresh session.',
        statusCode: 401,
      });
    }

    if (existing.revoked_at) {
      await this.repo.revokeRefreshFamily(existing.family_id);
      await this.audit.record({
        actorId: existing.user_id,
        action: 'auth.refresh_reuse_detected',
        resourceType: 'refresh_family',
        resourceId: existing.family_id,
        outcome: 'blocked',
      });
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Session revoked due to token reuse. Please sign in again.',
        statusCode: 401,
      });
    }

    if (new Date(existing.expires_at).getTime() <= Date.now()) {
      throw new AppError({
        code: 'auth.token_expired',
        message: 'Session expired. Please sign in again.',
        statusCode: 401,
      });
    }

    const user = await this.repo.findUserById(existing.user_id);
    if (!user || user.status !== 'active') {
      await this.repo.revokeRefreshFamily(existing.family_id);
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Account is suspended or deactivated.',
        statusCode: 403,
      });
    }

    const newRefresh = generateOpaqueToken();
    const newId = crypto.randomUUID();
    await this.db.transaction(async (tx) => {
      const txRepo = new AuthRepository(tx);
      await txRepo.createRefreshToken({
        id: newId,
        userId: user.id,
        familyId: existing.family_id,
        tokenHash: hashOpaqueToken(newRefresh),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS).toISOString(),
      });
      await txRepo.rotateRefreshToken(existing.id, newId);
    });

    const accessToken = await signAccessToken({
      sub: user.id,
      role: user.role,
      status: user.status,
    });

    return {
      access_token: accessToken,
      refresh_token: newRefresh,
      user: serializeUser(user),
    };
  }

  async logout(rawRefresh: string | undefined, actorId?: string): Promise<void> {
    if (rawRefresh) {
      const existing = await this.repo.findRefreshTokenByHash(hashOpaqueToken(rawRefresh));
      if (existing) {
        await this.repo.revokeRefreshFamily(existing.family_id);
        await this.audit.record({
          actorId: actorId ?? existing.user_id,
          action: 'auth.logout',
          resourceType: 'refresh_family',
          resourceId: existing.family_id,
          outcome: 'success',
        });
      }
    }
  }

  async requestPasswordReset(rawEmail: string): Promise<{ message: string }> {
    const email = normalizeEmail(rawEmail);
    const user = await this.repo.findUserByEmail(email);
    if (!user || user.status !== 'active') {
      await dummyPasswordWork();
    } else {
      const rawToken = generateOpaqueToken();
      const expiresAt = new Date(Date.now() + RESET_TTL_MS).toISOString();
      await this.repo.invalidateEmailTokens(user.id, 'reset_password');
      await this.repo.createEmailToken({
        userId: user.id,
        purpose: 'reset_password',
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt,
      });
      const appUrl = getSettings().appUrl.replace(/\/+$/, '');
      const actionUrl = `${appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await this.emailAdapter.sendTransactionalEmail({
        to: user.email_normalized,
        subject: 'Reset your IntelliData-AI password',
        bodyText: `Reset your password by visiting: ${actionUrl} (expires in 1 hour).`,
        actionUrl,
        purpose: 'reset_password',
      });
      await this.audit.record({
        actorId: user.id,
        action: 'auth.password_reset_request',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'success',
      });
    }
    return {
      message:
        'If an eligible account exists for that email, a password reset link has been sent.',
    };
  }

  async confirmPasswordReset(input: {
    token: string;
    newPassword: string;
  }): Promise<{ message: string }> {
    validatePasswordPolicy(input.newPassword, await this.getMinPasswordLen());
    if (!input.token || input.token.length < 16) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Password reset token is invalid or expired.',
        statusCode: 400,
      });
    }
    const consumed = await this.repo.consumeEmailToken(
      hashOpaqueToken(input.token),
      'reset_password'
    );
    if (!consumed) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Password reset token is invalid, expired, or already used.',
        statusCode: 400,
      });
    }

    const newHash = await hashPassword(input.newPassword);
    await this.db.transaction(async (tx) => {
      const txRepo = new AuthRepository(tx);
      await txRepo.updatePasswordHash(consumed.user_id, newHash);
      await txRepo.invalidateEmailTokens(consumed.user_id, 'reset_password');
      await txRepo.revokeAllRefreshTokensForUser(consumed.user_id);
    });

    await this.audit.record({
      actorId: consumed.user_id,
      action: 'auth.password_reset_confirm',
      resourceType: 'user',
      resourceId: consumed.user_id,
      outcome: 'success',
    });

    return {
      message: 'Password updated. All existing sessions have been signed out.',
    };
  }

  async changePassword(input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
  }): Promise<{ message: string }> {
    const user = await this.repo.findUserById(input.userId);
    if (!user) {
      throw new AppError({ code: 'resource.not_found', message: 'User not found.', statusCode: 404 });
    }
    const valid = await verifyPassword(input.currentPassword, user.password_hash);
    if (!valid) {
      throw new AppError({
        code: 'auth.invalid_credentials',
        field: 'current_password',
        message: 'Current password is incorrect.',
        statusCode: 401,
      });
    }
    validatePasswordPolicy(input.newPassword, await this.getMinPasswordLen());
    const newHash = await hashPassword(input.newPassword);
    await this.repo.updatePasswordHash(user.id, newHash);
    await this.repo.revokeAllRefreshTokensForUser(user.id);
    await this.audit.record({
      actorId: user.id,
      action: 'auth.change_password',
      resourceType: 'user',
      resourceId: user.id,
      outcome: 'success',
    });
    return { message: 'Password updated successfully.' };
  }

  async getAdminBootstrapStatus(): Promise<{
    needs_bootstrap: boolean;
    passcode_required: boolean;
  }> {
    const adminCount = await this.repo.countAdmins();
    const settings = getSettings();
    return {
      needs_bootstrap: adminCount === 0,
      passcode_required: Boolean(settings.adminPasscode),
    };
  }

  async bootstrapAdmin(input: {
    email: string;
    password: string;
    displayName?: string;
    passcode?: string;
  }) {
    const settings = getSettings();
    const adminCount = await this.repo.countAdmins();
    if (adminCount > 0) {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Initial administrator account has already been claimed.',
        statusCode: 403,
      });
    }
    if (settings.adminPasscode) {
      const provided = input.passcode || '';
      const a = Buffer.from(provided);
      const b = Buffer.from(settings.adminPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new AppError({
          code: 'auth.invalid_credentials',
          field: 'passcode',
          message: 'Invalid administrator setup passcode.',
          statusCode: 403,
        });
      }
    }

    const email = normalizeEmail(input.email);
    validatePasswordPolicy(input.password, await this.getMinPasswordLen());
    const existing = await this.repo.findUserByEmail(email);
    if (existing) {
      throw new AppError({
        code: 'validation.invalid_field',
        field: 'email',
        message: 'An account with this email already exists.',
        statusCode: 400,
      });
    }

    const passwordHash = await hashPassword(input.password);
    const adminUser = await this.repo.createUser({
      id: crypto.randomUUID(),
      emailNormalized: email,
      displayName: (input.displayName || 'Platform Admin').trim().slice(0, 80),
      passwordHash,
      role: 'admin',
      emailVerifiedAt: new Date().toISOString(),
    });

    await this.audit.record({
      actorId: adminUser.id,
      action: 'admin.bootstrap_claimed',
      resourceType: 'user',
      resourceId: adminUser.id,
      outcome: 'success',
    });

    return {
      message: 'Administrator account claimed and verified.',
      user: serializeUser(adminUser),
    };
  }
}
