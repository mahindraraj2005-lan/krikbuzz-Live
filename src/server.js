import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { hasConfiguredLlm } from './ai.js';
import { config } from './config.js';
import { closeDb, getDbMode, initDb } from './db.js';
import { initPushService } from './push.js';
import { apiRouter } from './routes.js';
import { startDemoSimulator, stopDemoSimulator } from './simulator.js';
import { wsHub } from './wsHub.js';

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      db: getDbMode(),
      redis: wsHub.isRedisConnected(),
      llmConfigured: hasConfiguredLlm(),
      wsClients: wsHub.getConnectionCount(),
      instanceId: config.instanceId,
    });
  });

  app.use('/api', apiRouter);
  app.use(express.static(config.publicDir));

  app.get(['/login', '/signup'], (_req, res) => {
    res.sendFile(path.join(config.publicDir, 'login.html'));
  });

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
      next();
      return;
    }
    res.sendFile(path.join(config.publicDir, 'index.html'));
  });

  return app;
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  initDb()
    .then(async () => {
      initPushService();
      const app = createApp();
      const server = http.createServer(app);
      await wsHub.init(server);
      startDemoSimulator();

      server.listen(config.port, () => {
        console.log(
          `[krikbuzz-live] Running at http://localhost:${config.port} (DB=${getDbMode()}, Redis=${wsHub.isRedisConnected()})`
        );
      });

      const shutdown = async () => {
        stopDemoSimulator();
        await wsHub.close();
        await new Promise((resolve) => server.close(() => resolve()));
        await closeDb();
        process.exit(0);
      };

      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
    })
    .catch((err) => {
      console.error('[krikbuzz-live] Startup error:', err);
      process.exit(1);
    });
}
