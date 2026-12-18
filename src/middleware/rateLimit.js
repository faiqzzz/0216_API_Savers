import { AppError } from '../utils/appError.js';

/**
 * Rate limiter per-IP berbasis jendela waktu (default 10 request / 60 detik / IP)
 * sesuai NFR-SEC-4 dan docs/API_CONTRACT_v0.5.md Bagian 4.2 & 8.
 */
export function createIpRateLimiter({ maxRequests = 10, windowSeconds = 60 } = {}) {
  const windowMs = windowSeconds * 1000;
  const buckets = new Map();

  return function ipRateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const current = buckets.get(key);

    if (!current || now >= current.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (current.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSeconds));
      return next(
        new AppError(
          429,
          'RATE_LIMIT_EXCEEDED',
          'Terlalu banyak permintaan autentikasi. Silakan coba lagi beberapa saat lagi.',
        ),
      );
    }

    current.count += 1;
    return next();
  };
}
