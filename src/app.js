import express from 'express';
import { createApiRouter } from './routes/index.js';
import { createAuthRepository } from './repositories/authRepository.js';
import { createDashboardRepository } from './repositories/dashboardRepository.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import { errorHandler } from './middleware/errorHandler.js';

export function createApp(config, {
  pool = null,
  authRepository = null,
  dashboardRepository = null,
} = {}) {
  const app = express();
  const resolvedAuthRepository = authRepository || (pool ? createAuthRepository(pool) : null);
  const resolvedDashboardRepository = dashboardRepository || (pool ? createDashboardRepository(pool) : null);

  app.disable('x-powered-by');
  app.use(express.json({ limit: config.http.jsonBodyLimit }));
  app.use('/api', createApiRouter(config, {
    authRepository: resolvedAuthRepository,
    dashboardRepository: resolvedDashboardRepository,
  }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
