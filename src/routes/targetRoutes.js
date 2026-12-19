import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import {
  validateTargetCreate,
  validateTargetListQuery,
  validateTargetUpdate,
} from '../validators/targetValidator.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateId(id) {
  if (!UUID_PATTERN.test(id)) throw new AppError(400, 'INVALID_ID', 'ID target harus berupa UUID yang valid.');
}

export function createTargetRouter({ authConfig, authRepository, targetRepository }) {
  const router = Router();
  router.use(authenticateAccessToken(authConfig), requireActiveUser(authRepository));

  router.get('/', asyncHandler(async (req, res) => {
    const query = validateTargetListQuery(req.query);
    const page = await targetRepository.listForUser({ userId: req.currentUser.id, ...query });
    return sendSuccess(res, page.items, 200, {
      count: page.items.length, limit: query.limit, offset: query.offset, total_count: page.totalCount,
    });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const input = validateTargetCreate(req.body);
    const target = await targetRepository.createForUser(req.currentUser.id, input);
    return sendSuccess(res, target, 201);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const target = await targetRepository.getForUser(req.currentUser.id, req.params.id);
    if (!target) {
      const exists = await targetRepository.existsById(req.params.id);
      if (exists) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
      }
      throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
    }
    return sendSuccess(res, target);
  }));

  router.put('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const input = validateTargetUpdate(req.body);
    const updated = await targetRepository.updateForUser(req.currentUser.id, req.params.id, input);
    return sendSuccess(res, updated, 200);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const result = await targetRepository.deleteForUser(req.currentUser.id, req.params.id);
    return sendSuccess(res, result, 200);
  }));

  return router;
}
