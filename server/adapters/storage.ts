import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from '../core/config.js';
import { AppError } from '../core/errors.js';

export interface StoredObjectMeta {
  storageKey: string;
  sizeBytes: number;
  checksum: string;
}

function getStorageRoot(): string {
  const settings = getSettings();
  const root = path.resolve(settings.dataDir, 'storage');
  fs.mkdirSync(root, { recursive: true });
  return root;
}

export function resolveSafeStoragePath(storageKey: string): string {
  const root = getStorageRoot();
  const normalizedKey = storageKey.replace(/^\/+/, '');
  const resolved = path.resolve(root, normalizedKey);
  if (!resolved.startsWith(root + path.sep)) {
    throw new AppError({
      code: 'auth.forbidden',
      message: 'Invalid storage path.',
      statusCode: 403,
    });
  }
  return resolved;
}

export function buildOwnerFileKey(ownerId: string, fileId: string, safeName: string): string {
  const cleanName = path.basename(safeName).replace(/[^a-zA-Z0-9._-]/g, '_') || 'dataset';
  return `tenant/${ownerId}/files/${fileId}/${cleanName}`;
}

export function buildOwnerArtifactKey(ownerId: string, artifactId: string, format: string): string {
  return `tenant/${ownerId}/artifacts/${artifactId}/result.${format}`;
}

export function writeObjectBuffer(storageKey: string, data: Buffer): StoredObjectMeta {
  const fullPath = resolveSafeStoragePath(storageKey);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, data);
  const checksum = crypto.createHash('sha256').update(data).digest('hex');
  return {
    storageKey,
    sizeBytes: data.length,
    checksum,
  };
}

export function readObjectBuffer(storageKey: string): Buffer {
  const fullPath = resolveSafeStoragePath(storageKey);
  if (!fs.existsSync(fullPath)) {
    throw new AppError({
      code: 'resource.not_found',
      message: 'Requested object could not be found.',
      statusCode: 404,
    });
  }
  return fs.readFileSync(fullPath);
}

export function deleteObject(storageKey: string): void {
  const fullPath = resolveSafeStoragePath(storageKey);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

export function objectExists(storageKey: string): boolean {
  try {
    const fullPath = resolveSafeStoragePath(storageKey);
    return fs.existsSync(fullPath);
  } catch {
    return false;
  }
}

export function createExpiringDownloadToken(params: {
  ownerId: string;
  resourceType: 'file' | 'artifact';
  resourceId: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: string } {
  const ttl = params.ttlSeconds ?? 300;
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload = Buffer.from(
    JSON.stringify({
      o: params.ownerId,
      t: params.resourceType,
      r: params.resourceId,
      exp,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSettings().jwtSigningSecret)
    .update(payload)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyExpiringDownloadToken(token: string): {
  ownerId: string;
  resourceType: 'file' | 'artifact';
  resourceId: string;
} {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new AppError({
      code: 'auth.token_invalid',
      message: 'Invalid download token.',
      statusCode: 403,
    });
  }
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSettings().jwtSigningSecret)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new AppError({
      code: 'auth.token_invalid',
      message: 'Invalid download signature.',
      statusCode: 403,
    });
  }

  let parsed: { o: string; t: 'file' | 'artifact'; r: string; exp: number };
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw new AppError({
      code: 'auth.token_invalid',
      message: 'Malformed download token.',
      statusCode: 403,
    });
  }

  if (!parsed.exp || Math.floor(Date.now() / 1000) > parsed.exp) {
    throw new AppError({
      code: 'auth.token_expired',
      message: 'Download link has expired.',
      statusCode: 403,
    });
  }

  return {
    ownerId: parsed.o,
    resourceType: parsed.t,
    resourceId: parsed.r,
  };
}
