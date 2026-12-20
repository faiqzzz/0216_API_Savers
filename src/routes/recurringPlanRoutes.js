import { Router } from 'express';
import {
  authenticateAccessToken,
  requireActiveUser,
  requireProRole,
} from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import {
  validateRecurringPlanListQuery,
  validateRecurringPlanPayload,
} from '../validators/recurringPlanValidator.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateId(id) {
  if (!UUID_PATTERN.test(id)) {
    throw new AppError(400, 'INVALID_ID', 'ID rencana setoran berkala harus berupa UUID yang valid.');
  }
}

export function createRecurringPlanRouter({ authConfig, authRepository, recurringPlanRepository }) {
  const router = Router();
  router.use(
    authenticateAccessToken(authConfig),
    requireActiveUser(authRepository),
    requireProRole(authRepository),
  );

  router.get('/', asyncHandler(async (req, res) => {
    const query = validateRecurringPlanListQuery(req.query);
    const page = await recurringPlanRepository.listForUser({ userId: req.currentUser.id, ...query });
    return sendSuccess(res, page.items, 200, {
      count: page.items.length,
      limit: query.limit,
      offset: query.offset,
      total_count: page.totalCount,
    });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const input = validateRecurringPlanPayload(req.body, { isCreate: true });
    const created = await recurringPlanRepository.createForUser(req.currentUser.id, input);
    return sendSuccess(res, created, 201);
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const plan = await recurringPlanRepository.getForUser(req.currentUser.id, req.params.id);
    if (!plan) {
      const exists = await recurringPlanRepository.existsById(req.params.id);
      if (exists) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke rencana setoran berkala ini.');
      }
      throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana setoran berkala tidak ditemukan.');
    }
    return sendSuccess(res, plan);
  }));

  router.put('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const input = validateRecurringPlanPayload(req.body, { isCreate: false });
    const updated = await recurringPlanRepository.updateForUser(req.currentUser.id, req.params.id, input);
    return sendSuccess(res, updated, 200);
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    validateId(req.params.id);
    const result = await recurringPlanRepository.deleteForUser(req.currentUser.id, req.params.id);
    return sendSuccess(res, result, 200);
  }));

  return router;
}
