import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

export function createCategoryRouter({ authConfig, authRepository, categoryRepository }) {
  const router = Router();
  router.get('/', authenticateAccessToken(authConfig), requireActiveUser(authRepository), asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const type = typeof req.query.type === 'string' ? req.query.type.toUpperCase() : undefined;
    if (q.length > 80) return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'Kata pencarian maksimal 80 karakter.', fields: { q: 'Kata pencarian maksimal 80 karakter.' } } });
    if (type && !['INCOME', 'EXPENSE', 'SAVING'].includes(type)) return res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Jenis kategori tidak valid.', fields: { type: 'Gunakan INCOME, EXPENSE, atau SAVING.' } } });
    const limit = req.query.limit === undefined ? 100 : Number(req.query.limit);
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) return res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Parameter pagination tidak valid.', fields: { limit: 'limit 1–100; offset bilangan bulat nonnegatif.' } } });
    const page = await categoryRepository.listForUser({ userId: req.currentUser.id, q, type, limit, offset });
    return sendSuccess(res, page.items, 200, { count: page.items.length, limit, offset, total_count: page.totalCount });
  }));
  return router;
}
