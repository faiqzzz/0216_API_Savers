import bcrypt from 'bcryptjs';
import { AppError } from '../utils/appError.js';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from '../utils/token.js';
import {
  validateLoginPayload,
  validateRefreshTokenPayload,
  validateRegisterPayload,
  validateSwitchPlanPayload,
} from '../validators/authValidator.js';

function buildSessionPayload(user, refreshToken, refreshExpiresAt, authConfig) {
  const accessToken = signAccessToken(
    { userId: user.id, role: user.role },
    authConfig,
  );

  return {
    access_token: accessToken,
    access_token_expires_in: authConfig.jwtAccessTtlSeconds,
    refresh_token: refreshToken,
    refresh_token_expires_at: refreshExpiresAt.toISOString(),
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  };
}

function computeRefreshExpiry(ttlDays) {
  return new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
}

export function createAuthService({ config, authRepository }) {
  const authConfig = config.auth;

  return {
    async register(body) {
      const { name, email, password } = validateRegisterPayload(body);

      const passwordHash = await bcrypt.hash(password, authConfig.bcryptCost);
      const refreshToken = generateOpaqueRefreshToken();
      const refreshTokenHash = hashRefreshToken(refreshToken);
      const refreshExpiresAt = computeRefreshExpiry(authConfig.refreshTokenTtlDays);

      const user = await authRepository.createUserWithRefreshToken({
        name,
        email,
        passwordHash,
        tokenHash: refreshTokenHash,
        expiresAt: refreshExpiresAt,
      });

      return buildSessionPayload(user, refreshToken, refreshExpiresAt, authConfig);
    },

    async login(body) {
      const { email, password } = validateLoginPayload(body);

      const user = await authRepository.findUserByEmail(email);
      if (!user || !user.is_active) {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Email atau kata sandi tidak valid.');
      }

      const isPasswordMatch = await bcrypt.compare(password, user.password_hash);
      if (!isPasswordMatch) {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Email atau kata sandi tidak valid.');
      }

      const refreshToken = generateOpaqueRefreshToken();
      const refreshTokenHash = hashRefreshToken(refreshToken);
      const refreshExpiresAt = computeRefreshExpiry(authConfig.refreshTokenTtlDays);

      await authRepository.insertRefreshToken({
        userId: user.id,
        tokenHash: refreshTokenHash,
        expiresAt: refreshExpiresAt,
      });

      return buildSessionPayload(user, refreshToken, refreshExpiresAt, authConfig);
    },

    async refresh(body) {
      const { refreshToken } = validateRefreshTokenPayload(body);
      const currentTokenHash = hashRefreshToken(refreshToken);

      const nextRefreshToken = generateOpaqueRefreshToken();
      const nextTokenHash = hashRefreshToken(nextRefreshToken);
      const nextExpiresAt = computeRefreshExpiry(authConfig.refreshTokenTtlDays);

      const result = await authRepository.rotateRefreshToken({
        currentTokenHash,
        nextTokenHash,
        nextExpiresAt,
      });

      if (result.status === 'USER_INACTIVE') {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
      }

      if (result.status !== 'ROTATED') {
        throw new AppError(
          401,
          'REFRESH_TOKEN_INVALID',
          'Refresh token tidak valid, kedaluwarsa, atau telah dicabut.',
        );
      }

      return buildSessionPayload(result.user, nextRefreshToken, nextExpiresAt, authConfig);
    },

    async logout(body) {
      const { refreshToken } = validateRefreshTokenPayload(body);
      const tokenHash = hashRefreshToken(refreshToken);

      // Logout idempoten (API Contract v0.5 Bagian 4.4):
      // token tidak dikenal, kedaluwarsa, atau sudah dicabut tetap menghasilkan 200.
      await authRepository.revokeRefreshTokenByHash(tokenHash);
      return { logged_out: true };
    },

    async switchPlan(userId, body) {
      if (config.nodeEnv === 'production' || !config.features.enablePlanSimulation) {
        throw new AppError(
          403,
          'PLAN_SIMULATION_DISABLED',
          'Simulasi perubahan paket dinonaktifkan pada environment ini.',
        );
      }

      const { targetRole } = validateSwitchPlanPayload(body);

      const nextRefreshToken = generateOpaqueRefreshToken();
      const nextTokenHash = hashRefreshToken(nextRefreshToken);
      const nextExpiresAt = computeRefreshExpiry(authConfig.refreshTokenTtlDays);

      const result = await authRepository.switchUserPlanWithSessionRotation({
        userId,
        targetRole,
        nextTokenHash,
        nextExpiresAt,
      });

      if (result.status !== 'UPDATED') {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
      }

      return buildSessionPayload(result.user, nextRefreshToken, nextExpiresAt, authConfig);
    },
  };
}
