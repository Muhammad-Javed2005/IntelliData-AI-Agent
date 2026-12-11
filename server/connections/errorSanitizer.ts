import { AppError } from '../core/errors.js';

export function sanitizeDriverError(err: unknown, secretsToStrip: string[] = []): AppError {
  if (err instanceof AppError) return err;

  let raw = err instanceof Error ? err.message : String(err);
  for (const s of secretsToStrip) {
    if (s && s.length >= 2) {
      raw = raw.split(s).join('[REDACTED]');
    }
  }
  raw = raw
    .replace(/(postgres|postgresql|mysql|mssql|sqlserver):\/\/[^\s'"]+/gi, '[REDACTED_DSN]')
    .replace(/password\s*[:=]\s*[^\s;'"]+/gi, 'password=[REDACTED]');

  const lower = raw.toLowerCase();

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout')) {
    return new AppError({
      code: 'db.timeout',
      message: 'Database operation timed out.',
      statusCode: 504,
      retryable: true,
    });
  }

  if (
    lower.includes('password authentication failed') ||
    lower.includes('access denied for user') ||
    lower.includes('login failed')
  ) {
    return new AppError({
      code: 'db.auth_failed',
      message: 'Database authentication failed. Check the username and password.',
      statusCode: 400,
    });
  }

  if (lower.includes('permission denied') || lower.includes('read-only') || lower.includes('readonly')) {
    return new AppError({
      code: 'db.permission_denied',
      message: 'The database user lacks permission for the requested operation.',
      statusCode: 403,
    });
  }

  if (lower.includes('syntax error') || lower.includes('no such table') || lower.includes('no such column')) {
    return new AppError({
      code: 'db.syntax_error',
      message: `Database query error: ${raw.slice(0, 220)}`,
      statusCode: 400,
    });
  }

  if (lower.includes('constraint') || lower.includes('foreign key') || lower.includes('unique')) {
    return new AppError({
      code: 'db.constraint_error',
      message: 'Operation violated a database constraint and was rolled back.',
      statusCode: 409,
    });
  }

  return new AppError({
    code: 'db.connection_failed',
    message: 'Could not reach the target database server.',
    statusCode: 502,
    retryable: true,
  });
}
