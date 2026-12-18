import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { createIpRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter({ config, authService, authRepository }) {
  const router = Router();

  const authRateLimiter = createIpRateLimiter({
    maxRequests: config.auth.rateLimitMax,
    windowSeconds: config.auth.rateLimitWindowSeconds,
  });

  router.post(
    '/register',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const session = await authService.register(req.body);
      return sendSuccess(res, session, 201);
    }),
  );

  router.post(
    '/login',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const session = await authService.login(req.body);
      return sendSuccess(res, session, 200);
    }),
  );

  router.post(
    '/refresh',
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const session = await authService.refresh(req.body);
      return sendSuccess(res, session, 200);
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const result = await authService.logout(req.body);
      return sendSuccess(res, result, 200);
    }),
  );

  router.post(
    '/switch-plan',
    authenticateAccessToken(config.auth),
    requireActiveUser(authRepository),
    asyncHandler(async (req, res) => {
      const session = await authService.switchPlan(req.currentUser.id, req.body);
      return sendSuccess(res, session, 200);
    }),
  );

  return router;
}
