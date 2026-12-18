import { Router } from 'express';
import { createHealthRouter } from './healthRoutes.js';
import { createAuthRouter } from './authRoutes.js';
import { createAuthService } from '../services/authService.js';

/**
 * Router utama di bawah prefix /api.
 */
export function createApiRouter(config, { authRepository } = {}) {
  const router = Router();

  router.use('/health', createHealthRouter(config));

  if (authRepository) {
    const authService = createAuthService({ config, authRepository });
    router.use('/auth', createAuthRouter({ config, authService, authRepository }));
  }

  return router;
}
