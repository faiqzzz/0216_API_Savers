import { Router } from 'express';
import { getHealthStatus } from '../services/healthService.js';
import { sendSuccess } from '../utils/response.js';

export function createHealthRouter(config) {
  const router = Router();

  router.get('/', (_req, res) => {
    const status = getHealthStatus(config);
    return sendSuccess(res, status, 200);
  });

  return router;
}
