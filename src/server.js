import { loadConfig } from './config/env.js';
import { createDatabasePool, closeDatabasePool } from './db/pool.js';
import { createApp } from './app.js';

function startServer() {
  const config = loadConfig();
  const pool = createDatabasePool(config.db);
  const app = createApp(config, { pool });

  const server = app.listen(config.http.port, () => {
    console.log(
      `[${config.serviceName}] Server aktif di port ${config.http.port} (environment: ${config.nodeEnv})`,
    );
  });

  let isShuttingDown = false;

  async function shutdown(signal) {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    console.log(`[${config.serviceName}] Menerima ${signal}, menutup server...`);

    server.close(async (closeError) => {
      if (closeError) {
        console.error(`[${config.serviceName}] Gagal menutup HTTP server:`, closeError.name);
      }

      try {
        await closeDatabasePool(pool);
      } catch (poolError) {
        console.error(`[${config.serviceName}] Gagal menutup pool database:`, poolError.name);
      }

      process.exit(closeError ? 1 : 0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

try {
  startServer();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
