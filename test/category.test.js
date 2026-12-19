import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';

const CAT_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

const USER_A = { id: '11111111-1111-4111-8111-111111110001', name: 'Akun A', email: 'a@example.com', role: 'STANDARD', is_active: true };
const USER_B = { id: '22222222-2222-4222-8222-222222220002', name: 'Akun B', email: 'b@example.com', role: 'PRO', is_active: true };

const DEFAULT_CAT = {
  id: 'c0000000-0000-4000-8000-000000000001',
  user_id: null,
  name: 'Dana Darurat',
  type: 'SAVING',
  icon: 'shield',
  color_hex: '#0F766E',
  metadata: {},
  created_at: '2026-12-19T00:00:00.000Z',
};

const PRIVATE_B = {
  id: 'c2222222-2222-4222-8222-222222220001',
  user_id: USER_B.id,
  name: 'Kategori Rahasia B',
  type: 'EXPENSE',
  icon: null,
  color_hex: null,
  metadata: {},
  created_at: '2026-12-19T01:00:00.000Z',
};

function createMockRepos() {
  const users = new Map([[USER_A.id, USER_A], [USER_B.id, USER_B]]);
  const categories = new Map([
    [DEFAULT_CAT.id, { ...DEFAULT_CAT }],
    [PRIVATE_B.id, { ...PRIVATE_B }],
  ]);
  const referencedIds = new Set();

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const categoryRepository = {
    async listForUser({ userId, q, type, limit, offset }) {
      let items = Array.from(categories.values()).filter((c) => c.user_id === null || c.user_id === userId);
      if (q) items = items.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
      if (type) items = items.filter((c) => c.type === type);
      return { items: items.slice(offset, offset + limit), totalCount: items.length };
    },
    async getForUser(userId, id) {
      const cat = categories.get(id);
      if (!cat || (cat.user_id !== null && cat.user_id !== userId)) return null;
      return cat;
    },
    async existsById(id) {
      return categories.has(id);
    },
    async createForUser(userId, input) {
      const row = {
        id: crypto.randomUUID(),
        user_id: userId,
        name: input.name,
        type: input.type,
        icon: input.icon,
        color_hex: input.colorHex,
        metadata: input.metadata,
        created_at: new Date().toISOString(),
      };
      categories.set(row.id, row);
      return row;
    },
    async updateForUser(userId, id, input) {
      const existing = categories.get(id);
      if (!existing) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
      if (existing.user_id === null) throw new AppError(403, 'DEFAULT_CATEGORY_READONLY', 'Kategori bawaan baca-saja.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      if (existing.type !== input.type && referencedIds.has(id)) {
        throw new AppError(409, 'CATEGORY_IN_USE', 'Tipe kategori tidak dapat diubah karena masih digunakan.');
      }
      const updated = {
        ...existing,
        name: input.name,
        type: input.type,
        icon: input.icon,
        color_hex: input.colorHex,
        metadata: input.metadata,
      };
      categories.set(id, updated);
      return updated;
    },
    async deleteForUser(userId, id) {
      const existing = categories.get(id);
      if (!existing) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
      if (existing.user_id === null) throw new AppError(403, 'DEFAULT_CATEGORY_READONLY', 'Kategori bawaan baca-saja.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      if (referencedIds.has(id)) {
        throw new AppError(409, 'CATEGORY_IN_USE', 'Kategori tidak dapat dihapus karena masih digunakan.');
      }
      categories.delete(id);
      return { id, deleted: true };
    },
  };

  return { authRepository, categoryRepository, categories, referencedIds };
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

test('CRUD kategori pribadi: create, read/search, update, delete, proteksi kategori bawaan/akun lain, validasi, dan konflik FK 409', async () => {
  const config = loadConfig(CAT_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headersA = { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` };

  await withServer(app, async (baseUrl) => {
    // 1. Create kategori pribadi valid -> 201
    const createRes = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Liburan Jepang', type: 'SAVING', color_hex: '#0f766e', metadata: { catatan: '2027' } }),
    });
    const created = (await createRes.json()).data;
    assert.equal(createRes.status, 201);
    assert.equal(created.user_id, USER_A.id);
    assert.equal(created.color_hex, '#0F766E');

    // 2. Validasi input tidak valid (nama kosong, warna salah, tipe salah) -> 422
    const badRes = await fetch(`${baseUrl}/api/categories`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: '   ', type: 'INVALID', color_hex: 'merah' }),
    });
    const badJson = await badRes.json();
    assert.equal(badRes.status, 422);
    assert.equal(badJson.error.code, 'VALIDATION_ERROR');
    assert.ok(badJson.error.fields.name);
    assert.ok(badJson.error.fields.type);
    assert.ok(badJson.error.fields.color_hex);

    // 3. Read & search hanya mengembalikan bawaan + milik A (tidak ada PRIVATE_B)
    const listRes = await fetch(`${baseUrl}/api/categories?q=Liburan&type=SAVING`, { headers: headersA });
    const listJson = await listRes.json();
    assert.equal(listRes.status, 200);
    assert.equal(listJson.data.length, 1);
    assert.equal(listJson.data[0].id, created.id);

    // 4. Kategori bawaan bersifat read-only -> PUT & DELETE ditolak 403
    const editDefault = await fetch(`${baseUrl}/api/categories/${DEFAULT_CAT.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ name: 'Ubah Bawaan', type: 'SAVING' }),
    });
    assert.equal(editDefault.status, 403);
    const delDefault = await fetch(`${baseUrl}/api/categories/${DEFAULT_CAT.id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assert.equal(delDefault.status, 403);

    // 5. Kategori milik akun lain -> GET/PUT/DELETE ditolak 403 tanpa bocoran
    const getOther = await fetch(`${baseUrl}/api/categories/${PRIVATE_B.id}`, { headers: headersA });
    const getOtherText = await getOther.text();
    assert.equal(getOther.status, 403);
    assert.equal(getOtherText.includes(PRIVATE_B.name), false);

    const delOther = await fetch(`${baseUrl}/api/categories/${PRIVATE_B.id}`, { method: 'DELETE', headers: headersA });
    assert.equal(delOther.status, 403);

    // 6. Konflik FK (direferensikan): ubah type -> 409, hapus -> 409, ubah nama saja tetap -> 200
    repos.referencedIds.add(created.id);
    const changeTypeConflict = await fetch(`${baseUrl}/api/categories/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ name: 'Liburan Jepang', type: 'EXPENSE' }),
    });
    assert.equal(changeTypeConflict.status, 409);
    assert.equal((await changeTypeConflict.json()).error.code, 'CATEGORY_IN_USE');

    const delConflict = await fetch(`${baseUrl}/api/categories/${created.id}`, { method: 'DELETE', headers: headersA });
    assert.equal(delConflict.status, 409);
    assert.equal((await delConflict.json()).error.code, 'CATEGORY_IN_USE');

    const renameOk = await fetch(`${baseUrl}/api/categories/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ name: 'Liburan Musim Semi', type: 'SAVING' }),
    });
    assert.equal(renameOk.status, 200);
    assert.equal((await renameOk.json()).data.name, 'Liburan Musim Semi');

    // 7. Setelah tidak direferensikan, DELETE -> 200
    repos.referencedIds.delete(created.id);
    const delOk = await fetch(`${baseUrl}/api/categories/${created.id}`, { method: 'DELETE', headers: headersA });
    assert.equal(delOk.status, 200);
    assert.deepEqual((await delOk.json()).data, { id: created.id, deleted: true });

    // 8. ID tidak ada -> 404
    const missing = await fetch(`${baseUrl}/api/categories/c9999999-9999-4999-8999-999999999999`, { method: 'DELETE', headers: headersA });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'CATEGORY_NOT_FOUND');
  });
});
