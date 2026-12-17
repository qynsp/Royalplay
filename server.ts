import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { checkDbHealth, closeDatabase, initDatabase } from './src/db/index.ts';
import { ensureEnvAdminSeeded } from './src/server/core/auth.ts';
import { initSocketServer } from './src/server/socket.ts';
import { coreRouter } from './src/server/routes/coreRoutes.ts';
import { internalWalletRouter } from './src/server/routes/internalWalletRoutes.ts';
import { bingoRouter } from './src/server/routes/bingoRoutes.ts';
import { kenoRouter } from './src/server/routes/kenoRoutes.ts';
import { ludoRouter } from './src/server/routes/ludoRoutes.ts';
import { adminRouter } from './src/server/routes/adminRoutes.ts';

async function startServer() {
  await initDatabase();
  await ensureEnvAdminSeeded();

  const app = express();
  app.set('trust proxy', 1);
  app.use(compression());
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 240,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const authLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/api/health', async (_req, res) => {
    const db = await checkDbHealth();
    res.status(db.ok ? 200 : 503).json({
      status: db.ok ? 'ok' : 'degraded',
      platform: 'Axum Games',
      database: db.driver,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authLimiter);
  app.use('/api/admin/auth', authLimiter);
  app.use('/api', apiLimiter);

  // Axum Games Core & Shared Wallet APIs
  app.use('/api', coreRouter);
  app.use('/api/internal/wallet', internalWalletRouter);

  // Connected Game Modules
  app.use('/api/bingo', bingoRouter);
  app.use('/api/keno', kenoRouter);
  app.use('/api/ludo', ludoRouter);

  // Unified Admin Dashboard API
  app.use('/api/admin', adminRouter);

  const httpServer = http.createServer(app);
  await initSocketServer(httpServer);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Frontend build not found.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Axum Games platform listening on http://0.0.0.0:${port}`);
  });

  const shutdown = async () => {
    await closeDatabase();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Fatal Axum Games startup failure:', err);
  process.exit(1);
});
