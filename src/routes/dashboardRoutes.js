import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

export function createDashboardRouter({ authConfig, authRepository, dashboardRepository }) {
  const router = Router();
  router.get(
    '/',
    authenticateAccessToken(authConfig),
    requireActiveUser(authRepository),
    asyncHandler(async (req, res) => {
      const dashboard = await dashboardRepository.getForUser(req.currentUser.id);
      return sendSuccess(res, dashboard);
    }),
  );
  return router;
}
