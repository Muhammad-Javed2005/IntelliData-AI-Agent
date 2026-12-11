import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiApp } from './server/app.ts';
import { getSettings } from './server/core/config.ts';
import { logger } from './server/core/logger.ts';
import { getAppDb } from './server/db/database.ts';
import { sweepExpiredResources } from './server/files/retention.ts';
import { registerV1Routes } from './server/routes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const settings = getSettings();
  const app = createApiApp((v1) => {
    registerV1Routes(v1);
  });

  if (settings.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(settings.port, '0.0.0.0', () => {
    logger.info('server_started', {
      port: settings.port,
      nodeEnv: settings.nodeEnv,
    });

    setImmediate(() => {
      try {
        sweepExpiredResources(getAppDb());
      } catch (err) {
        logger.warn('initial_retention_sweep_failed', { error: String(err) });
      }
    });
  });

  const sweepTimer = setInterval(() => {
    try {
      sweepExpiredResources(getAppDb());
    } catch (err) {
      logger.warn('periodic_retention_sweep_failed', { error: String(err) });
    }
  }, 5 * 60_000);
  sweepTimer.unref();
}

startServer().catch((err) => {
  logger.error('server_startup_failed', { error: err });
  process.exit(1);
});
