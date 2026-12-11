import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { EmailAdapter } from '../adapters/email.js';
import { getSettings } from '../core/config.js';
import { AppError } from '../core/errors.js';
import { rateLimitMiddleware } from '../core/rateLimit.js';
import { getAppDb } from '../db/database.js';
import { AuthService } from './authService.js';
import { requireAuth, verifyCookieCsrf, type AuthenticatedRequest } from './middleware.js';

const REFRESH_COOKIE_NAME = 'intellidata_refresh';

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/v1/auth',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/v1/auth',
  });
}

function parseBody<T>(schema: z.ZodSchema<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new AppError({
      code: 'validation.invalid_field',
      field: first?.path.join('.') || undefined,
      message: first?.message || 'Invalid request payload.',
      statusCode: 400,
    });
  }
  return parsed.data;
}

export function createAuthRouter(): express.Router {
  const router = express.Router();
  const authLimiter = rateLimitMiddleware('auth', 30, 60_000);

  router.post('/register', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(
        z.object({
          email: z.string().min(3),
          password: z.string().min(1),
          display_name: z.string().max(80).optional(),
        }),
        req.body
      );
      const service = new AuthService(getAppDb());
      const result = await service.register({
        email: body.email,
        password: body.password,
        displayName: body.display_name,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/verify', authLimiter, (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(z.object({ token: z.string().min(1) }), req.body);
      const service = new AuthService(getAppDb());
      res.json(service.verifyEmail(body.token));
    } catch (err) {
      next(err);
    }
  });

  router.post('/resend-verification', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(z.object({ email: z.string().min(3) }), req.body);
      const service = new AuthService(getAppDb());
      res.json(await service.resendVerification(body.email));
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(
        z.object({
          email: z.string().min(3),
          password: z.string().min(1),
        }),
        req.body
      );
      const service = new AuthService(getAppDb());
      const result = await service.login(body);
      setRefreshCookie(res, result.refresh_token);
      res.json({
        access_token: result.access_token,
        user: result.user,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', verifyCookieCsrf, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      const service = new AuthService(getAppDb());
      const result = await service.refresh(rawRefresh);
      setRefreshCookie(res, result.refresh_token);
      res.json({
        access_token: result.access_token,
        user: result.user,
      });
    } catch (err) {
      clearRefreshCookie(res);
      next(err);
    }
  });

  router.post('/logout', verifyCookieCsrf, (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      const service = new AuthService(getAppDb());
      service.logout(rawRefresh);
      clearRefreshCookie(res);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.post('/password-reset', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(z.object({ email: z.string().min(3) }), req.body);
      const service = new AuthService(getAppDb());
      res.json(await service.requestPasswordReset(body.email));
    } catch (err) {
      next(err);
    }
  });

  router.post('/password-reset/confirm', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(
        z.object({
          token: z.string().min(1),
          new_password: z.string().min(1),
        }),
        req.body
      );
      const service = new AuthService(getAppDb());
      res.json(await service.confirmPasswordReset({ token: body.token, newPassword: body.new_password }));
    } catch (err) {
      next(err);
    }
  });

  router.get('/admin-bootstrap-status', (_req: Request, res: Response) => {
    const service = new AuthService(getAppDb());
    res.json(service.getAdminBootstrapStatus());
  });

  router.post('/admin-bootstrap', authLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = parseBody(
        z.object({
          email: z.string().min(3),
          password: z.string().min(1),
          display_name: z.string().max(80).optional(),
          passcode: z.string().optional(),
        }),
        req.body
      );
      const service = new AuthService(getAppDb());
      res.status(201).json(
        await service.bootstrapAdmin({
          email: body.email,
          password: body.password,
          displayName: body.display_name,
          passcode: body.passcode,
        })
      );
    } catch (err) {
      next(err);
    }
  });

  // Dev mail-catcher endpoint (non-production only) for local verification/reset testing
  router.get('/dev-mail', (req: Request, res: Response, next: NextFunction) => {
    try {
      if (getSettings().nodeEnv === 'production') {
        throw new AppError({
          code: 'resource.not_found',
          message: 'Not found.',
          statusCode: 404,
        });
      }
      const email = typeof req.query.email === 'string' ? req.query.email : undefined;
      const adapter = new EmailAdapter(getAppDb());
      res.json({ items: adapter.listDevOutbox(email) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createUsersRouter(): express.Router {
  const router = express.Router();

  router.get('/', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      user: {
        id: req.user!.id,
        email: req.user!.email_normalized,
        display_name: req.user!.display_name,
        role: req.user!.role,
        status: req.user!.status,
        email_verified: Boolean(req.user!.email_verified_at),
        email_verified_at: req.user!.email_verified_at,
        created_at: req.user!.created_at,
      },
    });
  });

  router.patch('/', requireAuth, (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z.object({ display_name: z.string().trim().min(1).max(80) }).safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          field: 'display_name',
          message: 'Display name must be between 1 and 80 characters.',
          statusCode: 400,
        });
      }
      const db = getAppDb();
      const updated = db
        .prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ? RETURNING *')
        .get(parsed.data.display_name, new Date().toISOString(), req.user!.id) as Record<string, unknown>;
      res.json({
        user: {
          id: updated.id,
          email: updated.email_normalized,
          display_name: updated.display_name,
          role: updated.role,
          status: updated.status,
          email_verified: Boolean(updated.email_verified_at),
          email_verified_at: updated.email_verified_at,
          created_at: updated.created_at,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const parsed = z
        .object({
          current_password: z.string().min(1),
          new_password: z.string().min(1),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        throw new AppError({
          code: 'validation.invalid_field',
          message: 'Current and new passwords are required.',
          statusCode: 400,
        });
      }
      const service = new AuthService(getAppDb());
      const out = await service.changePassword({
        userId: req.user!.id,
        currentPassword: parsed.data.current_password,
        newPassword: parsed.data.new_password,
      });
      res.json(out);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
