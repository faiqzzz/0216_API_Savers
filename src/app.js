import express from 'express';
import { createApiRouter } from './routes/index.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import { errorHandler } from './middleware/errorHandler.js';

export function createApp(config) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: config.http.jsonBodyLimit }));

  app.use('/api', createApiRouter(config));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
