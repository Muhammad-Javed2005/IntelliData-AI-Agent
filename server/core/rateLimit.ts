import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || now >= existing.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function rateLimitMiddleware(scope: string, maxRequests: number, windowMs: number) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const userPart = (req as Request & { user?: { id: string } }).user?.id || 'anon';
    const key = `${scope}:${ip}:${userPart}`;
    if (!checkRateLimit(key, maxRequests, windowMs)) {
      next(
        new AppError({
          code: 'rate_limit.exceeded',
          message: 'Too many requests. Please wait briefly and try again.',
          statusCode: 429,
          retryable: true,
        })
      );
      return;
    }
    next();
  };
}

export function clearRateLimits(): void {
  buckets.clear();
}
