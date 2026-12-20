import dotenv from 'dotenv';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';
import { createApp } from './app.js';

dotenv.config({ quiet: true });

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const pool = createPool(config.databaseUrl);
  await migrate(pool);

  const app = createApp({ pool, config });
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`[tracker] listening on 0.0.0.0:${config.port}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[tracker] ${signal} received, shutting down`);
    server.close(() => {
      void pool
        .end()
        .catch(() => undefined)
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'unknown error';
  console.error(`[tracker] failed to start: ${message}`);
  process.exit(1);
});
