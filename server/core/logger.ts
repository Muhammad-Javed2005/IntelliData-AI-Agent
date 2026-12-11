import { getCorrelationId } from './correlation.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const SENSITIVE_KEYS = new Set([
  'password',
  'password_hash',
  'new_password',
  'current_password',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'secret_ref',
  'api_key',
  'apikey',
  'gemini_api_key',
  'jwt_signing_secret',
  'key_encryption_secret',
  'authorization',
  'cookie',
  'dsn',
  'connection_string',
  'connectionstring',
  'ciphertext',
  'private_key',
]);

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]'],
  [/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED_API_KEY]'],
  [/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED_TOKEN]'],
  [/(postgres|postgresql|mysql|mssql|sqlserver):\/\/[^\s'"]+/gi, '$1://[REDACTED_DSN]'],
  [/password=([^;\s'"]+)/gi, 'password=[REDACTED]'],
];

const registeredRuntimeSecrets = new Set<string>();

export function registerSecretForRedaction(secret: string | undefined): void {
  if (secret && secret.length >= 8) {
    registeredRuntimeSecrets.add(secret);
  }
}

export function redactString(input: string): string {
  let out = input;
  for (const secret of registeredRuntimeSecrets) {
    if (out.includes(secret)) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function formatLogEntry(
  level: LogLevel,
  action: string,
  meta: Record<string, unknown> = {}
): string {
  const safeMeta = redactValue(meta) as Record<string, unknown>;
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'intellidata-api',
    correlation_id: getCorrelationId(),
    action,
    ...safeMeta,
  };
  return JSON.stringify(entry);
}

export const logger = {
  info(action: string, meta?: Record<string, unknown>): void {
    console.log(formatLogEntry('info', action, meta));
  },
  warn(action: string, meta?: Record<string, unknown>): void {
    console.warn(formatLogEntry('warn', action, meta));
  },
  error(action: string, meta?: Record<string, unknown>): void {
    console.error(formatLogEntry('error', action, meta));
  },
};
