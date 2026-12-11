import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { getSettings } from '../core/config.ts';
import { AppError } from '../core/errors.ts';

const ISSUER = 'intellidata-ai';
const AUDIENCE = 'intellidata-web';
const ACCESS_TTL_SECONDS = 15 * 60; // 15 minutes

export interface AccessTokenClaims {
  sub: string;
  role: 'user' | 'admin';
  status: 'active' | 'suspended' | 'deactivated';
  jti: string;
}

export async function signAccessToken(claims: Omit<AccessTokenClaims, 'jti'>): Promise<string> {
  const settings = getSettings();
  const key = new TextEncoder().encode(settings.jwtSigningSecret);
  const jti = crypto.randomUUID();
  return new SignJWT({
    role: claims.role,
    status: claims.status,
  })
    .setProtectedHeader({ alg: 'HS256', kid: settings.jwtKeyId })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SECONDS}s`)
    .sign(key);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims> {
  const settings = getSettings();
  const primaryKey = new TextEncoder().encode(settings.jwtSigningSecret);

  const tryVerify = async (key: Uint8Array) => {
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (!payload.sub || !payload.jti) {
      throw new Error('Missing claims');
    }
    return {
      sub: payload.sub,
      role: (payload.role as 'user' | 'admin') ?? 'user',
      status: (payload.status as 'active' | 'suspended' | 'deactivated') ?? 'active',
      jti: payload.jti,
    };
  };

  try {
    return await tryVerify(primaryKey);
  } catch (err) {
    if (settings.previousJwtSigningSecret) {
      try {
        const prevKey = new TextEncoder().encode(settings.previousJwtSigningSecret);
        return await tryVerify(prevKey);
      } catch {
        // Fall through to throw
      }
    }
    const isExpired = err instanceof Error && err.name === 'JWTExpired';
    throw new AppError({
      code: isExpired ? 'auth.token_expired' : 'auth.token_invalid',
      message: isExpired ? 'Session expired. Please sign in again.' : 'Invalid authentication token.',
      statusCode: 401,
    });
  }
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
