import type { NextFunction, Request, Response } from 'express';
import { upsertFirebaseUser } from '../../src/db/users.ts';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import { AppError } from '../core/errors.ts';
import { getAppDb } from '../db/database.ts';
import { AuthRepository, type UserRow } from './authRepo.ts';
import { verifyAccessToken } from './tokens.ts';

export interface AuthenticatedRequest extends Request {
  user?: UserRow;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.header('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Authentication required.',
        statusCode: 401,
      });
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError({
        code: 'auth.token_invalid',
        message: 'Authentication required.',
        statusCode: 401,
      });
    }

    const repo = new AuthRepository(getAppDb());
    let user: UserRow | undefined;

    try {
      const claims = await verifyAccessToken(token);
      user = await repo.findUserById(claims.sub);
    } catch (jwtErr) {
      // Fall back to verifying a Firebase ID token directly if provided as Bearer token
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        if (decoded.email) {
          user = await upsertFirebaseUser({
            uid: decoded.uid,
            email: decoded.email,
            displayName: typeof decoded.name === 'string' ? decoded.name : undefined,
            emailVerified: Boolean(decoded.email_verified),
          });
        }
      } catch {
        throw jwtErr;
      }
    }

    if (!user || user.status !== 'active') {
      throw new AppError({
        code: 'auth.forbidden',
        message: 'Account is unavailable or suspended.',
        statusCode: 403,
      });
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireVerified(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    next(
      new AppError({
        code: 'auth.token_invalid',
        message: 'Authentication required.',
        statusCode: 401,
      })
    );
    return;
  }
  if (!req.user.email_verified_at) {
    next(
      new AppError({
        code: 'auth.email_unverified',
        message: 'Please verify your email address before accessing workspace resources.',
        statusCode: 403,
      })
    );
    return;
  }
  next();
}

export function requireAdmin(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): void {
  if (!req.user || req.user.role !== 'admin') {
    next(
      new AppError({
        code: 'auth.forbidden',
        message: 'Administrator privileges are required.',
        statusCode: 403,
      })
    );
    return;
  }
  next();
}

export function verifyCookieCsrf(req: Request, _res: Response, next: NextFunction): void {
  const hasCustomHeader = req.header('X-Requested-With') === 'IntelliData-AI';
  const origin = req.header('Origin');
  const host = req.header('X-Forwarded-Host') || req.header('Host');
  let originMatchesHost = false;
  if (origin && host) {
    try {
      originMatchesHost = new URL(origin).host === host;
    } catch {
      originMatchesHost = false;
    }
  }
  if (!hasCustomHeader && !originMatchesHost) {
    next(
      new AppError({
        code: 'auth.forbidden',
        message: 'Missing required CSRF verification header or matching origin.',
        statusCode: 403,
      })
    );
    return;
  }
  next();
}
