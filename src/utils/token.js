import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from './appError.js';

/**
 * Menghasilkan refresh token opaque acak kriptografis 256-bit (64 karakter hex).
 */
export function generateOpaqueRefreshToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Menghitung hash SHA-256 dari refresh token untuk disimpan di PostgreSQL.
 */
export function hashRefreshToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Menandatangani Access Token JWT HS256 (default TTL 15 menit = 900 detik).
 */
export function signAccessToken({ userId, role }, authConfig) {
  return jwt.sign(
    {
      user_id: userId,
      role,
    },
    authConfig.jwtAccessSecret,
    {
      algorithm: 'HS256',
      expiresIn: authConfig.jwtAccessTtlSeconds,
      subject: userId,
    },
  );
}

/**
 * Memverifikasi Access Token JWT dan mengembalikan klaim dasar sesi.
 */
export function verifyAccessToken(token, authConfig) {
  try {
    const decoded = jwt.verify(token, authConfig.jwtAccessSecret, {
      algorithms: ['HS256'],
    });

    if (!decoded || typeof decoded !== 'object' || !decoded.user_id || !decoded.role) {
      throw new AppError(401, 'UNAUTHORIZED', 'Token akses tidak valid.');
    }

    return {
      userId: String(decoded.user_id),
      role: String(decoded.role),
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(401, 'UNAUTHORIZED', 'Sesi tidak valid atau telah kedaluwarsa.');
  }
}
