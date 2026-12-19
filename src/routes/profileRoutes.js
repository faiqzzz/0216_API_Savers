import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import { validateProfilePatch } from '../validators/profileValidator.js';

export function createProfileRouter({ authConfig, authRepository, profileRepository }) {
  const router = Router();
  router.use(authenticateAccessToken(authConfig), requireActiveUser(authRepository));

  router.get('/', asyncHandler(async (req, res) => {
    const profile = await profileRepository.getByUserId(req.currentUser.id);
    if (!profile) {
      throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
    }
    return sendSuccess(res, profile, 200);
  }));

  router.patch('/', asyncHandler(async (req, res) => {
    const input = validateProfilePatch(req.body);
    const updated = await profileRepository.updateByUserId(req.currentUser.id, input);
    return sendSuccess(res, updated, 200);
  }));

  return router;
}
