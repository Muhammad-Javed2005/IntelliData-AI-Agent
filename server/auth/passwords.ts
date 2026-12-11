import crypto from 'node:crypto';
import { AppError } from '../core/errors.ts';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      KEY_LEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, key) => {
        if (err) reject(err);
        else resolve(key);
      }
    );
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!n || !r || !p || !salt || !expectedHex) return false;

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expectedBuf.length, { N: n, r, p }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });

  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

// Constant-time dummy work for enumeration-resistant login/reset timing (ER-003)
export async function dummyPasswordWork(): Promise<void> {
  await verifyPassword(
    'dummy-constant-timing-input',
    'scrypt$16384$8$1$00112233445566778899aabbccddeeff$' + '00'.repeat(64)
  );
}

export function validatePasswordPolicy(password: string, minLength = 12): void {
  if (typeof password !== 'string' || password.length < minLength) {
    throw new AppError({
      code: 'validation.invalid_field',
      field: 'password',
      message: `Password must be at least ${minLength} characters long.`,
      statusCode: 400,
    });
  }
  if (password.length > 128) {
    throw new AppError({
      code: 'validation.invalid_field',
      field: 'password',
      message: 'Password must not exceed 128 characters.',
      statusCode: 400,
    });
  }
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigitOrSymbol = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]/.test(password);
  if (!hasLetter || !hasDigitOrSymbol) {
    throw new AppError({
      code: 'validation.invalid_field',
      field: 'password',
      message: 'Password must include both letters and at least one number or symbol.',
      statusCode: 400,
    });
  }
}
