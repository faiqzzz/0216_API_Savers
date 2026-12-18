import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { AppError } from '../src/utils/appError.js';
import { hashRefreshToken, signAccessToken, verifyAccessToken } from '../src/utils/token.js';
import {
  validateLoginPayload,
  validateRegisterPayload,
} from '../src/validators/authValidator.js';
import {
  authenticateAccessToken,
  requireActiveUser,
  requireProRole,
} from '../src/middleware/authMiddleware.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const AUTH_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  AUTH_RATE_LIMIT_MAX: '50',
  AUTH_RATE_LIMIT_WINDOW_SECONDS: '60',
  ENABLE_PLAN_SIMULATION: 'false',
};

/**
 * In-memory transactional repository untuk pengujian integrasi alur auth
 * tanpa memerlukan koneksi PostgreSQL cloud aktual.
 */
function createInMemoryAuthRepository() {
  const usersById = new Map();
  const usersByEmail = new Map();
  const tokensByHash = new Map();

  return {
    usersById,
    tokensByHash,

    async createUserWithRefreshToken({ name, email, passwordHash, tokenHash, expiresAt }) {
      if (usersByEmail.has(email)) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Email sudah terdaftar.');
      }

      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        password_hash: passwordHash,
        role: 'STANDARD',
        is_active: true,
      };

      usersById.set(user.id, user);
      usersByEmail.set(email, user);
      tokensByHash.set(tokenHash, {
        id: crypto.randomUUID(),
        user_id: user.id,
        token_hash: tokenHash,
        expires_at: expiresAt,
        revoked_at: null,
      });

      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
      };
    },

    async findUserByEmail(email) {
      return usersByEmail.get(email) || null;
    },

    async findUserById(userId) {
      const user = usersById.get(userId);
      if (!user) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        is_active: user.is_active,
      };
    },

    async insertRefreshToken({ userId, tokenHash, expiresAt }) {
      tokensByHash.set(tokenHash, {
        id: crypto.randomUUID(),
        user_id: userId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        revoked_at: null,
      });
    },

    async rotateRefreshToken({ currentTokenHash, nextTokenHash, nextExpiresAt }) {
      const existing = tokensByHash.get(currentTokenHash);
      if (!existing) {
        return { status: 'NOT_FOUND' };
      }

      if (existing.revoked_at !== null) {
        const now = new Date();
        for (const token of tokensByHash.values()) {
          if (token.user_id === existing.user_id && token.revoked_at === null) {
            token.revoked_at = now;
          }
        }
        return { status: 'REPLAY_DETECTED' };
      }

      if (existing.expires_at.getTime() <= Date.now()) {
        return { status: 'EXPIRED' };
      }

      const user = usersById.get(existing.user_id);
      if (!user || !user.is_active) {
        return { status: 'USER_INACTIVE' };
      }

      existing.revoked_at = new Date();
      tokensByHash.set(nextTokenHash, {
        id: crypto.randomUUID(),
        user_id: user.id,
        token_hash: nextTokenHash,
        expires_at: nextExpiresAt,
        revoked_at: null,
      });

      return {
        status: 'ROTATED',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          is_active: user.is_active,
        },
      };
    },

    async revokeRefreshTokenByHash(tokenHash) {
      const existing = tokensByHash.get(tokenHash);
      if (existing && existing.revoked_at === null) {
        existing.revoked_at = new Date();
      }
    },

    async switchUserPlanWithSessionRotation({ userId, targetRole, nextTokenHash, nextExpiresAt }) {
      const user = usersById.get(userId);
      if (!user || !user.is_active) {
        return { status: 'USER_INACTIVE' };
      }

      user.role = targetRole;
      const now = new Date();
      for (const token of tokensByHash.values()) {
        if (token.user_id === userId && token.revoked_at === null) {
          token.revoked_at = now;
        }
      }

      tokensByHash.set(nextTokenHash, {
        id: crypto.randomUUID(),
        user_id: userId,
        token_hash: nextTokenHash,
        expires_at: nextExpiresAt,
        revoked_at: null,
      });

      return {
        status: 'UPDATED',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          is_active: user.is_active,
        },
      };
    },
  };
}

async function withServer(app, callback) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

async function postJson(baseUrl, pathname, payload, headers = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  const body = await response.json();
  return { status: response.status, headers: response.headers, body };
}

test('Validator Register menegakkan minimal 8 karakter Unicode dan maksimal 72 byte UTF-8', () => {
  // 4 emoji = 8 UTF-16 code units, tetapi hanya 4 karakter Unicode -> harus ditolak
  assert.throws(
    () =>
      validateRegisterPayload({
        name: 'Ridho',
        email: 'ridho@example.com',
        password: '😀😀😀😀',
        confirm_password: '😀😀😀😀',
      }),
    (err) => err.statusCode === 422 && Boolean(err.fields?.password),
  );

  // 71 ASCII + 1 'é' (2 byte) = 72 karakter namun 73 byte UTF-8 -> harus ditolak
  const seventyThreeBytes = `${'a'.repeat(71)}é`;
  assert.throws(
    () =>
      validateRegisterPayload({
        name: 'Ridho',
        email: 'ridho@example.com',
        password: seventyThreeBytes,
        confirm_password: seventyThreeBytes,
      }),
    (err) => err.statusCode === 422 && Boolean(err.fields?.password),
  );

  // 70 ASCII + 1 'é' (2 byte) = 72 byte UTF-8 tepat -> harus diterima
  const seventyTwoBytes = `${'a'.repeat(70)}é`;
  const valid = validateRegisterPayload({
    name: '  Ridho Faiq  ',
    email: '  RIDHO@Example.COM ',
    password: seventyTwoBytes,
    confirm_password: seventyTwoBytes,
  });
  assert.equal(valid.name, 'Ridho Faiq');
  assert.equal(valid.email, 'ridho@example.com');
});

test('Validator Login hanya mewajibkan email & password tanpa batas minimum 8 karakter Register', () => {
  const validShort = validateLoginPayload({
    email: 'USER@Example.com',
    password: 'abc',
  });
  assert.equal(validShort.email, 'user@example.com');
  assert.equal(validShort.password, 'abc');

  assert.throws(
    () => validateLoginPayload({ email: 'user@example.com', password: '' }),
    (err) => err.statusCode === 422 && Boolean(err.fields?.password),
  );
});

test('Register atomik, duplikasi email 409, penyimpanan bcrypt + SHA-256, dan Login', async () => {
  const config = loadConfig(AUTH_TEST_ENV);
  const authRepository = createInMemoryAuthRepository();
  const app = createApp(config, { authRepository });

  await withServer(app, async (baseUrl) => {
    const reg = await postJson(baseUrl, '/api/auth/register', {
      name: 'Ridho Faiq',
      email: 'Ridho@Example.com',
      password: 'password-aman-123',
      confirm_password: 'password-aman-123',
    });

    assert.equal(reg.status, 201);
    assert.equal(reg.body.data.access_token_expires_in, 900);
    assert.equal(reg.body.data.user.role, 'STANDARD');
    assert.equal(reg.body.data.user.email, 'ridho@example.com');
    assert.equal(reg.body.data.refresh_token.length, 64);

    // Pastikan password disimpan sebagai hash bcrypt dan refresh token sebagai hash SHA-256
    const storedUser = authRepository.usersById.get(reg.body.data.user.id);
    assert.ok(storedUser.password_hash.startsWith('$2'));
    assert.notEqual(storedUser.password_hash, 'password-aman-123');

    const expectedHash = hashRefreshToken(reg.body.data.refresh_token);
    assert.ok(authRepository.tokensByHash.has(expectedHash));
    assert.equal(authRepository.tokensByHash.has(reg.body.data.refresh_token), false);

    // Duplikasi email (case-insensitive) -> 409
    const dup = await postJson(baseUrl, '/api/auth/register', {
      name: 'Duplikat',
      email: 'ridho@example.com',
      password: 'password-aman-123',
      confirm_password: 'password-aman-123',
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'EMAIL_ALREADY_EXISTS');

    // Login sukses
    const loginOk = await postJson(baseUrl, '/api/auth/login', {
      email: 'RIDHO@example.com',
      password: 'password-aman-123',
    });
    assert.equal(loginOk.status, 200);
    assert.equal(loginOk.body.data.user.id, storedUser.id);

    // Password pendek di Login tetap diproses ke auth (401 generik, bukan 422 batas minimum Register)
    const loginShortWrong = await postJson(baseUrl, '/api/auth/login', {
      email: 'ridho@example.com',
      password: '123',
    });
    assert.equal(loginShortWrong.status, 401);
    assert.equal(loginShortWrong.body.error.code, 'AUTHENTICATION_FAILED');

    // Akun nonaktif -> 401 generik
    storedUser.is_active = false;
    const loginInactive = await postJson(baseUrl, '/api/auth/login', {
      email: 'ridho@example.com',
      password: 'password-aman-123',
    });
    assert.equal(loginInactive.status, 401);
    assert.equal(loginInactive.body.error.code, 'AUTHENTICATION_FAILED');
  });
});

test('Refresh token rotation, replay attack mencabut semua sesi, dan logout idempoten', async () => {
  const config = loadConfig(AUTH_TEST_ENV);
  const authRepository = createInMemoryAuthRepository();
  const app = createApp(config, { authRepository });

  await withServer(app, async (baseUrl) => {
    const reg = await postJson(baseUrl, '/api/auth/register', {
      name: 'Aulia',
      email: 'aulia@example.com',
      password: 'password-aman-123',
      confirm_password: 'password-aman-123',
    });
    const token1 = reg.body.data.refresh_token;

    // Rotasi normal: token1 -> token2
    const rotated = await postJson(baseUrl, '/api/auth/refresh', {
      refresh_token: token1,
    });
    assert.equal(rotated.status, 200);
    const token2 = rotated.body.data.refresh_token;
    assert.notEqual(token2, token1);

    // Replay attack: pakai ulang token1 yang sudah dicabut -> 401 & token2 ikut dicabut!
    const replay = await postJson(baseUrl, '/api/auth/refresh', {
      refresh_token: token1,
    });
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error.code, 'REFRESH_TOKEN_INVALID');

    const afterReplay = await postJson(baseUrl, '/api/auth/refresh', {
      refresh_token: token2,
    });
    assert.equal(afterReplay.status, 401);
    assert.equal(afterReplay.body.error.code, 'REFRESH_TOKEN_INVALID');

    // Logout idempoten: token tidak dikenal / sudah dicabut tetap 200; body kosong 400
    const logoutUnknown = await postJson(baseUrl, '/api/auth/logout', {
      refresh_token: 'token-tidak-dikenal',
    });
    assert.equal(logoutUnknown.status, 200);

    const logoutBad = await postJson(baseUrl, '/api/auth/logout', {});
    assert.equal(logoutBad.status, 400);
  });
});

test('Simulasi switch-plan 403 saat nonaktif, 200 saat aktif dev/demo, dan middleware PRO baca DB langsung', async () => {
  const devConfig = loadConfig({
    ...AUTH_TEST_ENV,
    NODE_ENV: 'development',
    BCRYPT_COST: '10',
    ENABLE_PLAN_SIMULATION: 'true',
  });
  const authRepository = createInMemoryAuthRepository();
  const app = createApp(devConfig, { authRepository });

  let proAccessToken = '';
  await withServer(app, async (baseUrl) => {
    const reg = await postJson(baseUrl, '/api/auth/register', {
      name: 'User Simulasi',
      email: 'simulasi@example.com',
      password: 'password-aman-123',
      confirm_password: 'password-aman-123',
    });
    const standardAccessToken = reg.body.data.access_token;

    // Upgrade STANDARD -> PRO
    const upgraded = await postJson(
      baseUrl,
      '/api/auth/switch-plan',
      { target_role: 'PRO' },
      { authorization: `Bearer ${standardAccessToken}` },
    );
    assert.equal(upgraded.status, 200);
    assert.equal(upgraded.body.data.user.role, 'PRO');
    proAccessToken = upgraded.body.data.access_token;
    assert.equal(verifyAccessToken(proAccessToken, devConfig.auth).role, 'PRO');

    // Downgrade PRO -> STANDARD
    const downgraded = await postJson(
      baseUrl,
      '/api/auth/switch-plan',
      { target_role: 'STANDARD' },
      { authorization: `Bearer ${proAccessToken}` },
    );
    assert.equal(downgraded.status, 200);
    assert.equal(downgraded.body.data.user.role, 'STANDARD');
  });

  // Verifikasi middleware requireProRole langsung membaca DB:
  // token JWT lama yang masih membawa klaim role=PRO harus langsung ditolak 403
  const guardApp = express();
  guardApp.get(
    '/pro-only',
    authenticateAccessToken(devConfig.auth),
    requireActiveUser(authRepository),
    requireProRole(authRepository),
    (_req, res) => res.status(200).json({ data: { pro: true } }),
  );
  guardApp.use(errorHandler);

  await withServer(guardApp, async (baseUrl) => {
    const proGuardRes = await fetch(`${baseUrl}/pro-only`, {
      headers: { authorization: `Bearer ${proAccessToken}` },
    });
    assert.equal(proGuardRes.status, 403);
  });

  // Saat ENABLE_PLAN_SIMULATION=false -> switch-plan wajib 403
  const disabledConfig = loadConfig({ ...AUTH_TEST_ENV, ENABLE_PLAN_SIMULATION: 'false' });
  const disabledApp = createApp(disabledConfig, { authRepository });
  const fakeUser = Array.from(authRepository.usersById.values())[0];
  const validToken = signAccessToken({ userId: fakeUser.id, role: fakeUser.role }, disabledConfig.auth);

  await withServer(disabledApp, async (baseUrl) => {
    const blocked = await postJson(
      baseUrl,
      '/api/auth/switch-plan',
      { target_role: 'PRO' },
      { authorization: `Bearer ${validToken}` },
    );
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, 'PLAN_SIMULATION_DISABLED');
  });
});

test('Rate limiter auth membalas 429 dengan header Retry-After saat batas terlampaui', async () => {
  const limitedConfig = loadConfig({
    ...AUTH_TEST_ENV,
    AUTH_RATE_LIMIT_MAX: '2',
    AUTH_RATE_LIMIT_WINDOW_SECONDS: '60',
  });
  const authRepository = createInMemoryAuthRepository();
  const app = createApp(limitedConfig, { authRepository });

  await withServer(app, async (baseUrl) => {
    await postJson(baseUrl, '/api/auth/login', { email: 'a@b.com', password: 'x' });
    await postJson(baseUrl, '/api/auth/login', { email: 'a@b.com', password: 'x' });
    const third = await postJson(baseUrl, '/api/auth/login', { email: 'a@b.com', password: 'x' });

    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(third.headers.get('retry-after')) >= 1);
  });
});
