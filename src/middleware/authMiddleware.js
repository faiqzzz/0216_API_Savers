import { AppError } from '../utils/appError.js';
import { verifyAccessToken } from '../utils/token.js';

/**
 * Memverifikasi header Authorization: Bearer <access_token> dan melampirkan req.auth.
 */
export function authenticateAccessToken(authConfig) {
  return function accessTokenMiddleware(req, _res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') {
      return next(new AppError(401, 'UNAUTHORIZED', 'Token akses diperlukan.'));
    }

    const [scheme, token] = authHeader.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Format Authorization header tidak valid.'));
    }

    try {
      req.auth = verifyAccessToken(token, authConfig);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Memeriksa status akun aktif langsung di PostgreSQL dan melampirkan req.currentUser.
 */
export function requireActiveUser(authRepository) {
  return async function activeUserMiddleware(req, _res, next) {
    try {
      if (!req.auth?.userId) {
        return next(new AppError(401, 'UNAUTHORIZED', 'Sesi autentikasi tidak ditemukan.'));
      }

      const user = await authRepository.findUserById(req.auth.userId);
      if (!user || !user.is_active) {
        return next(
          new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.'),
        );
      }

      req.currentUser = user;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/**
 * Memeriksa hak akses fitur PRO langsung terhadap PostgreSQL (FR-AUTH-5).
 * Tidak pernah mempercayai klaim role pada JWT saja agar downgrade PRO langsung berlaku.
 */
export function requireProRole(authRepository) {
  return async function proRoleMiddleware(req, _res, next) {
    try {
      if (!req.auth?.userId) {
        return next(new AppError(401, 'UNAUTHORIZED', 'Sesi autentikasi tidak ditemukan.'));
      }

      const user = req.currentUser || (await authRepository.findUserById(req.auth.userId));
      if (!user || !user.is_active) {
        return next(
          new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.'),
        );
      }

      req.currentUser = user;

      if (user.role !== 'PRO') {
        return next(
          new AppError(
            403,
            'PRO_REQUIRED',
            'Fitur ini hanya tersedia untuk pengguna paket PRO.',
          ),
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
