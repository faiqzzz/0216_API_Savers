import { Router } from 'express';
import {
  authenticateAccessToken,
  requireActiveUser,
} from '../middleware/authMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';
import { AppError } from '../utils/appError.js';
import { validateReportSummaryQuery } from '../validators/reportValidator.js';

const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024;

export function createReportRouter({ authConfig, authRepository, reportRepository }) {
  const router = Router();
  router.use(
    authenticateAccessToken(authConfig),
    requireActiveUser(authRepository),
  );

  router.get('/summary', asyncHandler(async (req, res) => {
    const { from, to, format } = validateReportSummaryQuery(req.query);

    if (format === 'pdf' && req.currentUser.role !== 'PRO') {
      throw new AppError(
        403,
        'PRO_REQUIRED',
        'Ekspor laporan PDF hanya tersedia untuk pengguna paket PRO.',
      );
    }

    const report = await reportRepository.getSummaryForUser({
      userId: req.currentUser.id,
      from,
      to,
      format,
    });

    const payloadBytes = Buffer.byteLength(JSON.stringify({ data: report }), 'utf8');
    if (payloadBytes > MAX_PAYLOAD_BYTES) {
      throw new AppError(
        422,
        'REPORT_TOO_LARGE',
        'Ukuran data laporan melebihi batas maksimal 10 MB. Persempit rentang tanggal.',
      );
    }

    return sendSuccess(res, report, 200);
  }));

  return router;
}
