import { Router } from 'express';
import { authenticateAccessToken, requireActiveUser } from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import {
  validateTransactionCreate,
  validateTransactionListQuery,
  validateTransactionUpdate,
} from '../validators/transactionValidator.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateId(id) {
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(400, 'INVALID_ID', 'ID transaksi harus berupa UUID yang valid.');
  }
}

export function createTransactionRouter({ authConfig, authRepository, transactionRepository }) {
  const router = Router();
  router.use(authenticateAccessToken(authConfig), requireActiveUser(authRepository));

  router.get('/', asyncHandler(async (req, res) => {
    const query = validateTransactionListQuery(req.query);
    const page = await transactionRepository.listForUser({ userId: req.currentUser.id, ...query });
    return sendSuccess(res, page.items, 200, {
      count: page.items.length,
      limit: query.limit,
      offset: query.offset,
      total_count: page.totalCount,
    });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const input = validateTransactionCreate(req.body);
    const { transaction, idempotentReplay } = await transactionRepository.createForUser(req.currentUser.id, input);
    return sendSuccess(res, transaction, idempotentReplay ? 200 : 201);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const transaction = await transactionRepository.getForUser(req.currentUser.id, req.params.id);
    if (!transaction) {
      const exists = await transactionRepository.existsById(req.params.id);
      if (exists) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke transaksi ini.');
      }
      throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaksi tidak ditemukan.');
    }
    return sendSuccess(res, transaction);
  }));

  router.put('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const input = validateTransactionUpdate(req.body);
    const updated = await transactionRepository.updateForUser(req.currentUser.id, req.params.id, input);
    return sendSuccess(res, updated, 200);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const result = await transactionRepository.deleteForUser(req.currentUser.id, req.params.id);
    return sendSuccess(res, result, 200);
  }));

  return router;
}
