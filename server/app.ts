import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './core/config.ts';
import { correlationMiddleware, getCorrelationId } from './core/correlation.ts';
import { AppError, type ErrorEnvelope } from './core/errors.ts';
import { logger, registerSecretForRedaction } from './core/logger.ts';
import { recordHttpMetric } from './core/metrics.ts';
import { getAppDb } from './db/database.ts';

export interface AppRouterRegistrar {
  (v1: express.Router): void;
}

export function createApiApp(registerV1Routes?: AppRouterRegistrar): express.Express {
  const settings = getSettings();
  registerSecretForRedaction(settings.geminiApiKey);
  registerSecretForRedaction(process.env.CUSTOM_GEMINI_API_KEY?.trim());
  registerSecretForRedaction(process.env.GEMINI_API_KEY?.trim());
  registerSecretForRedaction(process.env.FIREBASE_API_KEY?.trim());
  registerSecretForRedaction(process.env.VITE_FIREBASE_API_KEY?.trim());
  registerSecretForRedaction(settings.resendApiKey);
  registerSecretForRedaction(settings.smtpPass);
  registerSecretForRedaction(settings.jwtSigningSecret);
  registerSecretForRedaction(settings.keyEncryptionSecret);
  registerSecretForRedaction(settings.previousKeyEncryptionSecret);
  registerSecretForRedaction(settings.adminPasscode);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(correlationMiddleware);
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    next();
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = performance.now();
    res.on('finish', () => {
      if (req.path.startsWith('/v1')) {
        recordHttpMetric(res.statusCode, performance.now() - started);
      }
    });
    next();
  });
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));

  // Health & readiness checks (NFR-036, P1.1) — /health never touches DB
  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'intellidata-api', timestamp: new Date().toISOString() });
  });

  app.get('/ready', async (_req: Request, res: Response) => {
    try {
      await getAppDb().get('SELECT 1');
      const storageDir = path.resolve(settings.dataDir, 'storage');
      fs.mkdirSync(storageDir, { recursive: true });
      res.json({
        status: 'ready',
        checks: {
          database: 'ok',
          storage: 'ok',
          config: 'ok',
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('readiness_check_failed', { error: err });
      res.status(503).json({
        status: 'not_ready',
        checks: { database: 'error' },
      });
    }
  });

  // Mount /v1 REST API router
  const v1 = express.Router();
  v1.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', version: 'v1' });
  });

  if (registerV1Routes) {
    registerV1Routes(v1);
  }

  app.use('/v1', v1);

  // 404 for unmatched /v1 API paths
  app.use('/v1', (_req: Request, _res: Response, next: NextFunction) => {
    next(
      new AppError({
        code: 'resource.not_found',
        message: 'API endpoint not found.',
        statusCode: 404,
      })
    );
  });

  // Global error envelope handler (ER-001, ER-005)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const correlationId = getCorrelationId();

    if (err instanceof AppError) {
      const body: ErrorEnvelope = {
        error: {
          code: err.code,
          message: err.message,
          ...(err.field ? { field: err.field } : {}),
          correlation_id: correlationId,
          retryable: err.retryable,
        },
      };
      res.status(err.statusCode).json(body);
      return;
    }

    logger.error('unhandled_api_error', { error: err });
    const body: ErrorEnvelope = {
      error: {
        code: 'internal.error',
        message: 'An unexpected error occurred. Use the correlation ID if reporting this issue.',
        correlation_id: correlationId,
        retryable: false,
      },
    };
    res.status(500).json(body);
  });

  return app;
}
