import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const correlationStore = new AsyncLocalStorage<{ correlationId: string }>();

export function getCorrelationId(): string {
  return correlationStore.getStore()?.correlationId ?? 'system';
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('X-Correlation-Id');
  const correlationId =
    incoming && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Correlation-Id', correlationId);
  (req as Request & { correlationId: string }).correlationId = correlationId;
  correlationStore.run({ correlationId }, () => next());
}
