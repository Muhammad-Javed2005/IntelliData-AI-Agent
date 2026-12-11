import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from '../core/config.ts';
import { AppError } from '../core/errors.ts';

export interface EncryptedEnvelope {
  ciphertext: string;
  wrappedDek: string;
  iv: string;
  authTag: string;
  dekIv: string;
  dekAuthTag: string;
  keyId: string;
  algorithm: string;
}

function deriveKek(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSecretEnvelopeWithKey(
  plaintext: string,
  kekSecret: string,
  keyId: string
): EncryptedEnvelope {
  const kek = deriveKek(kekSecret);
  const dek = crypto.randomBytes(32);

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const dekIv = crypto.randomBytes(12);
  const dekCipher = crypto.createCipheriv('aes-256-gcm', kek, dekIv);
  const wrappedDek = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
  const dekAuthTag = dekCipher.getAuthTag();

  return {
    ciphertext: ciphertext.toString('base64'),
    wrappedDek: wrappedDek.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    dekIv: dekIv.toString('base64'),
    dekAuthTag: dekAuthTag.toString('base64'),
    keyId,
    algorithm: 'aes-256-gcm',
  };
}

export function encryptSecretEnvelope(plaintext: string): EncryptedEnvelope {
  const settings = getSettings();
  return encryptSecretEnvelopeWithKey(
    plaintext,
    settings.keyEncryptionSecret,
    settings.keyEncryptionKeyId
  );
}

function decryptWithSecret(envelope: EncryptedEnvelope, kekSecret: string): string {
  const kek = deriveKek(kekSecret);
  const dekDecipher = crypto.createDecipheriv(
    'aes-256-gcm',
    kek,
    Buffer.from(envelope.dekIv, 'base64')
  );
  dekDecipher.setAuthTag(Buffer.from(envelope.dekAuthTag, 'base64'));
  const dek = Buffer.concat([
    dekDecipher.update(Buffer.from(envelope.wrappedDek, 'base64')),
    dekDecipher.final(),
  ]);

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    dek,
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]);

  return plaintext.toString('utf8');
}

export function decryptSecretEnvelope(envelope: EncryptedEnvelope): string {
  const settings = getSettings();
  const candidates = [settings.keyEncryptionSecret];
  if (settings.previousKeyEncryptionSecret) {
    candidates.push(settings.previousKeyEncryptionSecret);
  }

  for (const secret of candidates) {
    try {
      return decryptWithSecret(envelope, secret);
    } catch {
      // Try fallback KEK
    }
  }

  throw new AppError({
    code: 'internal.error',
    message: 'Stored connection credentials could not be decrypted.',
    statusCode: 500,
  });
}

/**
 * Re-wraps all stored connection secrets using a freshly generated DEK under the active KEK
 * (`settings.keyEncryptionSecret` / `settings.keyEncryptionKeyId`).
 * Supports zero-downtime key rotation when `PREVIOUS_KEY_ENCRYPTION_SECRET` (or `oldKekSecretOverride`) is set.
 */
export function rewrapAllConnectionSecrets(
  db: DatabaseSync,
  oldKekSecretOverride?: string
): { rotated: number; total: number; keyId: string } {
  const settings = getSettings();
  const rows = db.prepare('SELECT * FROM connection_secrets').all() as Array<{
    id: string;
    connection_id: string;
    ciphertext: string;
    wrapped_dek: string;
    iv: string;
    auth_tag: string;
    dek_iv: string;
    dek_auth_tag: string;
    key_id: string;
    algorithm: string;
  }>;

  const now = new Date().toISOString();
  let rotated = 0;

  db.exec('BEGIN;');
  try {
    const updateStmt = db.prepare(
      `UPDATE connection_secrets
       SET ciphertext = ?, wrapped_dek = ?, iv = ?, auth_tag = ?, dek_iv = ?, dek_auth_tag = ?, key_id = ?, updated_at = ?
       WHERE id = ?`
    );

    for (const row of rows) {
      const envelope: EncryptedEnvelope = {
        ciphertext: row.ciphertext,
        wrappedDek: row.wrapped_dek,
        iv: row.iv,
        authTag: row.auth_tag,
        dekIv: row.dek_iv,
        dekAuthTag: row.dek_auth_tag,
        keyId: row.key_id,
        algorithm: row.algorithm,
      };

      let plaintext: string;
      if (oldKekSecretOverride) {
        try {
          plaintext = decryptWithSecret(envelope, oldKekSecretOverride);
        } catch {
          plaintext = decryptSecretEnvelope(envelope);
        }
      } else {
        plaintext = decryptSecretEnvelope(envelope);
      }

      const fresh = encryptSecretEnvelopeWithKey(
        plaintext,
        settings.keyEncryptionSecret,
        settings.keyEncryptionKeyId
      );
      updateStmt.run(
        fresh.ciphertext,
        fresh.wrappedDek,
        fresh.iv,
        fresh.authTag,
        fresh.dekIv,
        fresh.dekAuthTag,
        fresh.keyId,
        now,
        row.id
      );
      rotated += 1;
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    rotated,
    total: rows.length,
    keyId: settings.keyEncryptionKeyId,
  };
}
