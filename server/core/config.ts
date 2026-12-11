import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

const SettingsSchema = z.object({
  port: z.coerce.number().int().min(1).max(65535).default(3000),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
  appUrl: z.string().default('http://localhost:3000'),
  dataDir: z.string().default(path.resolve(process.cwd(), 'data')),
  geminiApiKey: z.string().optional(),
  resendApiKey: z.string().optional(),
  emailFrom: z.string().optional(),
  jwtSigningSecret: z.string().min(16),
  jwtKeyId: z.string().default('key-v1'),
  previousJwtSigningSecret: z.string().optional(),
  keyEncryptionSecret: z.string().min(16),
  keyEncryptionKeyId: z.string().default('kek-v1'),
  previousKeyEncryptionSecret: z.string().optional(),
  adminPasscode: z.string().optional(),
});

export type AppSettings = z.infer<typeof SettingsSchema>;

// Ephemeral fallback secrets generated once per process if env vars are unset in dev/test
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_KEK_SECRET = crypto
  .createHash('sha256')
  .update(process.env.APP_URL || process.cwd())
  .digest('hex');

let cachedSettings: AppSettings | null = null;

export function getSettings(overrides?: Partial<AppSettings>): AppSettings {
  if (cachedSettings && !overrides) {
    return cachedSettings;
  }

  const rawAppUrl = overrides?.appUrl ?? process.env.APP_URL;
  const normalizedAppUrl =
    rawAppUrl && /^https?:\/\//i.test(rawAppUrl.trim()) ? rawAppUrl.trim() : 'http://localhost:3000';

  const raw = {
    port: overrides?.port ?? process.env.PORT ?? 3000,
    nodeEnv: overrides?.nodeEnv ?? (process.env.NODE_ENV as 'development' | 'production' | 'test' | undefined) ?? 'development',
    appUrl: normalizedAppUrl,
    dataDir: overrides?.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data'),
    geminiApiKey: overrides?.geminiApiKey ?? (process.env.GEMINI_API_KEY || undefined),
    resendApiKey: overrides?.resendApiKey ?? (process.env.RESEND_API_KEY?.trim() || undefined),
    emailFrom: overrides?.emailFrom ?? (process.env.EMAIL_FROM?.trim() || undefined),
    jwtSigningSecret: overrides?.jwtSigningSecret ?? process.env.JWT_SIGNING_SECRET ?? EPHEMERAL_JWT_SECRET,
    jwtKeyId: overrides?.jwtKeyId ?? process.env.JWT_KEY_ID ?? 'key-v1',
    previousJwtSigningSecret: overrides?.previousJwtSigningSecret ?? process.env.PREVIOUS_JWT_SIGNING_SECRET,
    keyEncryptionSecret:
      overrides?.keyEncryptionSecret ??
      (process.env.KEY_ENCRYPTION_SECRET && process.env.KEY_ENCRYPTION_SECRET.length >= 16
        ? process.env.KEY_ENCRYPTION_SECRET
        : EPHEMERAL_KEK_SECRET),
    keyEncryptionKeyId: overrides?.keyEncryptionKeyId ?? process.env.KEY_ENCRYPTION_KEY_ID ?? 'kek-v1',
    previousKeyEncryptionSecret:
      overrides?.previousKeyEncryptionSecret ??
      (process.env.PREVIOUS_KEY_ENCRYPTION_SECRET && process.env.PREVIOUS_KEY_ENCRYPTION_SECRET.length >= 16
        ? process.env.PREVIOUS_KEY_ENCRYPTION_SECRET
        : undefined),
    adminPasscode: overrides?.adminPasscode ?? (process.env.ADMIN_PASSCODE || undefined),
  };

  const parsed = SettingsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid application settings: ${parsed.error.message}`);
  }

  if (!overrides) {
    cachedSettings = parsed.data;
  }
  return parsed.data;
}

export function resetSettingsCache(): void {
  cachedSettings = null;
}
