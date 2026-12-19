import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';

const PROFILE_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

const USER_ACTIVE = {
  id: '11111111-1111-4111-8111-111111110001',
  name: 'Ridho Faiq',
  email: 'ridho@example.com',
  role: 'STANDARD',
  is_active: true,
  preferences: { theme: 'system' },
};

const USER_INACTIVE = {
  id: '22222222-2222-4222-8222-222222220002',
  name: 'Nonaktif',
  email: 'inactive@example.com',
  role: 'STANDARD',
  is_active: false,
  preferences: {},
};

function createMockRepos() {
  const users = new Map([
    [USER_ACTIVE.id, { ...USER_ACTIVE }],
    [USER_INACTIVE.id, { ...USER_INACTIVE }],
  ]);

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const profileRepository = {
    async getByUserId(userId) {
      const u = users.get(userId);
      if (!u || !u.is_active) return null;
      return { id: u.id, name: u.name, email: u.email, role: u.role, preferences: u.preferences };
    },
    async updateByUserId(userId, { hasName, name, hasPreferences, preferences }) {
      const u = users.get(userId);
      if (!u || !u.is_active) return null;
      if (hasName) u.name = name;
      if (hasPreferences) u.preferences = preferences;
      return { id: u.id, name: u.name, email: u.email, role: u.role, preferences: u.preferences };
    },
  };

  return { authRepository, profileRepository, users };
}

async function withServer(app, callback) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('GET dan PATCH /api/profile menangani baca profil, update valid, validasi email/role/preferences, unauthenticated, dan akun nonaktif', async () => {
  const config = loadConfig(PROFILE_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenActive = signAccessToken({ userId: USER_ACTIVE.id, role: USER_ACTIVE.role }, config.auth);
  const tokenInactive = signAccessToken({ userId: USER_INACTIVE.id, role: USER_INACTIVE.role }, config.auth);
  const headersActive = { 'content-type': 'application/json', authorization: `Bearer ${tokenActive}` };

  await withServer(app, async (baseUrl) => {
    // 1. Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/api/profile`);
    assert.equal(unauthRes.status, 401);

    // 2. Akun nonaktif -> 401
    const inactiveRes = await fetch(`${baseUrl}/api/profile`, {
      headers: { authorization: `Bearer ${tokenInactive}` },
    });
    assert.equal(inactiveRes.status, 401);

    // 3. GET profil sendiri -> 200 tanpa password_hash
    const getRes = await fetch(`${baseUrl}/api/profile`, { headers: headersActive });
    const getJson = await getRes.json();
    assert.equal(getRes.status, 200);
    assert.equal(getJson.data.id, USER_ACTIVE.id);
    assert.equal(getJson.data.email, USER_ACTIVE.email);
    assert.equal(getJson.data.role, 'STANDARD');
    assert.equal(Object.hasOwn(getJson.data, 'password_hash'), false);

    // 4. PATCH valid (name + preferences) -> 200
    const patchOk = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: headersActive,
      body: JSON.stringify({ name: '  Ridho Faiq Ahmad  ', preferences: { theme: 'dark', currency: 'IDR' } }),
    });
    const patchOkJson = await patchOk.json();
    assert.equal(patchOk.status, 200);
    assert.equal(patchOkJson.data.name, 'Ridho Faiq Ahmad');
    assert.deepEqual(patchOkJson.data.preferences, { theme: 'dark', currency: 'IDR' });

    // 5. PATCH mencoba ubah email / role -> 422 VALIDATION_ERROR
    const patchReadonly = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: headersActive,
      body: JSON.stringify({ name: 'Ridho', email: 'baru@example.com', role: 'PRO' }),
    });
    const patchReadonlyJson = await patchReadonly.json();
    assert.equal(patchReadonly.status, 422);
    assert.equal(patchReadonlyJson.error.code, 'VALIDATION_ERROR');
    assert.ok(patchReadonlyJson.error.fields.email);
    assert.ok(patchReadonlyJson.error.fields.role);

    // 6. PATCH preferences bukan object (array) dan nama kosong -> 422
    const patchBad = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: headersActive,
      body: JSON.stringify({ name: '   ', preferences: ['not-an-object'] }),
    });
    const patchBadJson = await patchBad.json();
    assert.equal(patchBad.status, 422);
    assert.ok(patchBadJson.error.fields.name);
    assert.ok(patchBadJson.error.fields.preferences);

    // 7. PATCH body kosong {} -> 422
    const patchEmpty = await fetch(`${baseUrl}/api/profile`, {
      method: 'PATCH',
      headers: headersActive,
      body: JSON.stringify({}),
    });
    assert.equal(patchEmpty.status, 422);
  });
});
