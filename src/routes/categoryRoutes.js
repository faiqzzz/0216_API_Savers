import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import {
  validateCategoryListQuery,
  validateCategoryPayload,
} from '../validators/categoryValidator.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateId(id) {
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(400, 'INVALID_ID', 'ID kategori harus berupa UUID yang valid.');
  }
}

export function createCategoryRouter({ authConfig, authRepository, categoryRepository }) {
  const router = Router();
  router.use(authenticateAccessToken(authConfig), requireActiveUser(authRepository));

  router.get('/', asyncHandler(async (req, res) => {
    const query = validateCategoryListQuery(req.query);
    const page = await categoryRepository.listForUser({ userId: req.currentUser.id, ...query });
    return sendSuccess(res, page.items, 200, {
      count: page.items.length,
      limit: query.limit,
      offset: query.offset,
      total_count: page.totalCount,
    });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const input = validateCategoryPayload(req.body);
    const created = await categoryRepository.createForUser(req.currentUser.id, input);
    return sendSuccess(res, created, 201);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const category = await categoryRepository.getForUser(req.currentUser.id, req.params.id);
    if (!category) {
      const exists = await categoryRepository.existsById(req.params.id);
      if (exists) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke kategori ini.');
      }
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
    }
    return sendSuccess(res, category);
  }));

  router.put('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const input = validateCategoryPayload(req.body);
    const updated = await categoryRepository.updateForUser(req.currentUser.id, req.params.id, input);
    return sendSuccess(res, updated, 200);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const result = await categoryRepository.deleteForUser(req.currentUser.id, req.params.id);
    return sendSuccess(res, result, 200);
  }));

  return router;
}
