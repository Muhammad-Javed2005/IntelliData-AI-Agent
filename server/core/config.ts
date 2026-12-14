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
  smtpHost: z.string().optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(465),
  smtpUser: z.string().optional(),
  smtpPass: z.string().optional(),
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

  const rawEnv = overrides?.nodeEnv ?? process.env.NODE_ENV?.trim().toLowerCase();
  const normalizedNodeEnv: 'development' | 'production' | 'test' =
    rawEnv === 'production' || rawEnv === 'test' || rawEnv === 'development'
      ? rawEnv
      : 'development';

  const rawPort = overrides?.port ?? process.env.PORT?.trim();
  const parsedPort = rawPort !== undefined && rawPort !== '' ? Number(rawPort) : 3000;
  const normalizedPort =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 3000;

  const rawSmtpPort = overrides?.smtpPort ?? process.env.SMTP_PORT?.trim();
  const parsedSmtpPort = rawSmtpPort !== undefined && rawSmtpPort !== '' ? Number(rawSmtpPort) : 465;
  const normalizedSmtpPort =
    Number.isInteger(parsedSmtpPort) && parsedSmtpPort >= 1 && parsedSmtpPort <= 65535
      ? parsedSmtpPort
      : 465;

  const rawSmtpUser = overrides?.smtpUser ?? (process.env.SMTP_USER?.trim() || undefined);
  const rawSmtpPass = overrides?.smtpPass ?? (process.env.SMTP_PASS?.trim() || undefined);
  const rawSmtpHost =
    overrides?.smtpHost ??
    (process.env.SMTP_HOST?.trim() || (rawSmtpUser && rawSmtpPass ? 'smtp.gmail.com' : undefined));

  const rawJwtSecret = overrides?.jwtSigningSecret ?? process.env.JWT_SIGNING_SECRET?.trim();
  const rawKekSecret = overrides?.keyEncryptionSecret ?? process.env.KEY_ENCRYPTION_SECRET?.trim();
  const rawPrevKekSecret =
    overrides?.previousKeyEncryptionSecret ?? process.env.PREVIOUS_KEY_ENCRYPTION_SECRET?.trim();
  const rawDataDir = overrides?.dataDir ?? process.env.DATA_DIR?.trim();

  const rawCustomGeminiKey = process.env.CUSTOM_GEMINI_API_KEY?.trim();
  const rawReservedGeminiKey = process.env.GEMINI_API_KEY?.trim();
  const rawGeminiApiKey =
    overrides?.geminiApiKey ?? (rawCustomGeminiKey || rawReservedGeminiKey || undefined);

  const raw = {
    port: normalizedPort,
    nodeEnv: normalizedNodeEnv,
    appUrl: normalizedAppUrl,
    dataDir: rawDataDir || path.resolve(process.cwd(), 'data'),
    geminiApiKey: rawGeminiApiKey,
    resendApiKey: overrides?.resendApiKey ?? (process.env.RESEND_API_KEY?.trim() || undefined),
    emailFrom: overrides?.emailFrom ?? (process.env.EMAIL_FROM?.trim() || undefined),
    smtpHost: rawSmtpHost,
    smtpPort: normalizedSmtpPort,
    smtpUser: rawSmtpUser,
    smtpPass: rawSmtpPass,
    jwtSigningSecret:
      rawJwtSecret && rawJwtSecret.length >= 16 ? rawJwtSecret : EPHEMERAL_JWT_SECRET,
    jwtKeyId: overrides?.jwtKeyId ?? (process.env.JWT_KEY_ID?.trim() || 'key-v1'),
    previousJwtSigningSecret:
      overrides?.previousJwtSigningSecret ??
      (process.env.PREVIOUS_JWT_SIGNING_SECRET?.trim() || undefined),
    keyEncryptionSecret:
      rawKekSecret && rawKekSecret.length >= 16 ? rawKekSecret : EPHEMERAL_KEK_SECRET,
    keyEncryptionKeyId:
      overrides?.keyEncryptionKeyId ?? (process.env.KEY_ENCRYPTION_KEY_ID?.trim() || 'kek-v1'),
    previousKeyEncryptionSecret:
      rawPrevKekSecret && rawPrevKekSecret.length >= 16 ? rawPrevKekSecret : undefined,
    adminPasscode: overrides?.adminPasscode ?? (process.env.ADMIN_PASSCODE?.trim() || undefined),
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
