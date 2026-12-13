import { Router } from 'express';
import { createHealthRouter } from './healthRoutes.js';

/**
 * Router utama di bawah prefix /api.
 * Pada tahap kerangka dasar ini baru endpoint health check yang aktif.
 */
export function createApiRouter(config) {
  const router = Router();

  router.use('/health', createHealthRouter(config));

  return router;
}
