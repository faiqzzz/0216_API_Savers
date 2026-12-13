import { AppError } from '../utils/appError.js';
import { sendError } from '../utils/response.js';

/**
 * Middleware penanganan error terpusat sesuai API_CONTRACT_v0.3.md Bagian 3.
 * Tidak pernah mengembalikan stack trace, query SQL, token, atau detail internal.
 */
export function errorHandler(err, _req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof AppError) {
    return sendError(res, {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      fields: err.fields,
    });
  }

  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400)) {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Format JSON pada body permintaan tidak valid.',
    });
  }

  if (err?.type === 'entity.too.large') {
    return sendError(res, {
      statusCode: 400,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Ukuran body permintaan melebihi batas yang diizinkan.',
    });
  }

  console.error('[http] Kesalahan tidak terduga:', err?.name || 'Error');

  return sendError(res, {
    statusCode: 500,
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Terjadi kesalahan internal pada server.',
  });
}
