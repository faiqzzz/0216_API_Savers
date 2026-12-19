import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';

const TARGET_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

const USER_A = {
  id: '11111111-1111-4111-8111-111111110001',
  name: 'Akun A',
  email: 'a@example.com',
  role: 'STANDARD',
  is_active: true,
};

const USER_B = {
  id: '22222222-2222-4222-8222-222222220002',
  name: 'Akun B',
  email: 'b@example.com',
  role: 'STANDARD',
  is_active: true,
};

const TARGET_A = {
  id: 'd1111111-1111-4111-8111-111111110001',
  user_id: USER_A.id,
  category_id: 'c0000000-0000-4000-8000-000000000001',
  category_name: 'Dana Darurat',
  title: 'Dana Darurat A',
  target_amount: '4000000.00',
  current_amount: '0.00',
  remaining_amount: '4000000.00',
  progress_percentage: 0,
  deadline: '2027-12-31',
  status: 'ACTIVE',
  custom_fields: {},
  created_at: '2026-12-19T10:00:00.000Z',
};

const TARGET_B = {
  id: 'd2222222-2222-4222-8222-222222220002',
  user_id: USER_B.id,
  category_id: 'c0000000-0000-4000-8000-000000000001',
  category_name: 'Dana Darurat',
  title: 'Rahasia Finansial B',
  target_amount: '95000000.00',
  current_amount: '25000000.00',
  remaining_amount: '70000000.00',
  progress_percentage: 26.32,
  deadline: '2027-12-31',
  status: 'ACTIVE',
  custom_fields: {},
  created_at: '2026-12-19T10:05:00.000Z',
};

const MISSING_TARGET_ID = 'd9999999-9999-4999-8999-999999999999';

function createMockRepos() {
  const users = new Map([
    [USER_A.id, USER_A],
    [USER_B.id, USER_B],
  ]);
  const targets = new Map([
    [TARGET_A.id, TARGET_A],
    [TARGET_B.id, TARGET_B],
  ]);

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const categoryRepository = {
    async listForUser() {
      return { items: [], totalCount: 0 };
    },
  };

  const targetRepository = {
    async listForUser({ userId }) {
      const items = Array.from(targets.values()).filter((item) => item.user_id === userId);
      return { items, totalCount: items.length };
    },
    async getForUser(userId, targetId) {
      const target = targets.get(targetId);
      if (!target || target.user_id !== userId) return null;
      return target;
    },
    async existsById(targetId) {
      return targets.has(targetId);
    },
  };

  return { authRepository, categoryRepository, targetRepository };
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

test('GET /api/targets/{id} mengembalikan 200 milik sendiri, 403 milik akun lain tanpa bocoran, dan 404 jika tidak ada', async () => {
  const config = loadConfig(TARGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headers = { authorization: `Bearer ${tokenA}` };

  await withServer(app, async (baseUrl) => {
    // 1. Target milik sendiri -> 200
    const ownRes = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, { headers });
    const ownBody = await ownRes.json();
    assert.equal(ownRes.status, 200);
    assert.equal(ownBody.data.id, TARGET_A.id);
    assert.equal(ownBody.data.title, TARGET_A.title);

    // 2. Target milik akun lain -> 403 FORBIDDEN tanpa bocoran data finansial/pemilik
    const otherRes = await fetch(`${baseUrl}/api/targets/${TARGET_B.id}`, { headers });
    const otherText = await otherRes.text();
    const otherBody = JSON.parse(otherText);
    assert.equal(otherRes.status, 403);
    assert.equal(otherBody.error.code, 'FORBIDDEN');
    assert.equal(typeof otherBody.error.message, 'string');
    assert.equal(otherText.includes(TARGET_B.title), false);
    assert.equal(otherText.includes(TARGET_B.target_amount), false);
    assert.equal(otherText.includes(USER_B.id), false);

    // 3. ID valid yang tidak ada -> 404 TARGET_NOT_FOUND
    const missingRes = await fetch(`${baseUrl}/api/targets/${MISSING_TARGET_ID}`, { headers });
    const missingBody = await missingRes.json();
    assert.equal(missingRes.status, 404);
    assert.equal(missingBody.error.code, 'TARGET_NOT_FOUND');
  });
});

test('GET /api/targets dan /api/categories konsisten membalas 400 INVALID_QUERY untuk pagination tidak valid', async () => {
  const config = loadConfig(TARGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headers = { authorization: `Bearer ${tokenA}` };

  await withServer(app, async (baseUrl) => {
    const invalidQueries = [
      'limit=0',
      'limit=101',
      'limit=abc',
      'limit=',
      'offset=-1',
      'offset=1.5',
      'offset=abc',
      'offset=',
    ];

    for (const qs of invalidQueries) {
      const targetRes = await fetch(`${baseUrl}/api/targets?${qs}`, { headers });
      const targetBody = await targetRes.json();
      assert.equal(targetRes.status, 400, `Expected 400 for /api/targets?${qs}`);
      assert.equal(targetBody.error.code, 'INVALID_QUERY');
      assert.ok(targetBody.error.fields && Object.keys(targetBody.error.fields).length > 0);
    }

    // Bandingkan konsistensi dengan /api/categories
    const catRes = await fetch(`${baseUrl}/api/categories?limit=0`, { headers });
    const catBody = await catRes.json();
    assert.equal(catRes.status, 400);
    assert.equal(catBody.error.code, 'INVALID_QUERY');
  });
});
