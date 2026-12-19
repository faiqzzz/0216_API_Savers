import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';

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

function jakartaDateOffset(offsetDays) {
  const todayJakarta = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const date = new Date(`${todayJakarta}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function createMockRepos() {
  const users = new Map([
    [USER_A.id, USER_A],
    [USER_B.id, USER_B],
  ]);
  const targets = new Map([
    [TARGET_A.id, TARGET_A],
    [TARGET_B.id, TARGET_B],
  ]);
  const depositTargetIds = new Set();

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
    async createForUser(userId, input) {
      const user = users.get(userId);
      if (!user || !user.is_active) {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
      }
      if (input.categoryId !== 'c0000000-0000-4000-8000-000000000001') {
        throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tabungan tidak tersedia untuk akun ini.', {
          category_id: 'Pilih kategori tabungan yang tersedia.',
        });
      }
      if (input.deadline < jakartaDateOffset(0)) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Tenggat tidak boleh sebelum tanggal hari ini.', {
          deadline: 'Pilih hari ini atau tanggal berikutnya.',
        });
      }
      const created = {
        ...TARGET_A,
        id: `d1111111-1111-4111-8111-${String(targets.size + 1).padStart(12, '0')}`,
        user_id: userId,
        category_id: input.categoryId,
        title: input.title,
        target_amount: input.targetAmount,
        current_amount: '0.00',
        remaining_amount: input.targetAmount,
        progress_percentage: 0,
        deadline: input.deadline,
        status: 'ACTIVE',
        custom_fields: input.customFields,
      };
      targets.set(created.id, created);
      return created;
    },
    async updateForUser(userId, targetId, input) {
      const user = users.get(userId);
      if (!user || !user.is_active) {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
      }
      const existing = targets.get(targetId);
      if (!existing) {
        throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
      }
      if (existing.user_id !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
      }
      if (input.categoryId !== 'c0000000-0000-4000-8000-000000000001') {
        throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tabungan tidak tersedia untuk akun ini.', {
          category_id: 'Pilih kategori tabungan yang tersedia.',
        });
      }

      const effectiveDeadline = input.deadline ?? existing.deadline;
      if (effectiveDeadline < jakartaDateOffset(0)) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Tenggat tidak boleh sebelum tanggal hari ini.', {
          deadline: 'Pilih hari ini atau tanggal berikutnya.',
        });
      }

      const toCents = (val) => {
        const [w, f = ''] = String(val).split('.');
        return BigInt(w) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2));
      };
      const currentCents = toCents(existing.current_amount);
      const newTargetCents = toCents(input.targetAmount);
      const requestedStatus = input.status ?? existing.status;

      if (input.status === 'COMPLETED' && existing.status !== 'COMPLETED' && currentCents < newTargetCents) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Status target tidak valid.', {
          status: 'Status COMPLETED ditentukan otomatis saat saldo mencapai target.',
        });
      }

      let nextStatus;
      if (currentCents >= newTargetCents) {
        nextStatus = 'COMPLETED';
      } else if (existing.status === 'COMPLETED' && input.status !== 'ACTIVE') {
        nextStatus = 'PAUSED';
      } else {
        nextStatus = requestedStatus === 'COMPLETED' ? 'PAUSED' : requestedStatus;
      }

      if (existing.status !== 'ACTIVE' && nextStatus === 'ACTIVE' && user.role === 'STANDARD') {
        const activeCount = Array.from(targets.values()).filter(
          (t) => t.user_id === userId && t.status === 'ACTIVE',
        ).length;
        if (activeCount >= 3) {
          throw new AppError(
            403,
            'ACTIVE_TARGET_LIMIT_REACHED',
            'Paket STANDARD maksimal memiliki 3 target aktif.',
          );
        }
      }

      const updated = {
        ...existing,
        category_id: input.categoryId,
        title: input.title,
        target_amount: input.targetAmount,
        deadline: effectiveDeadline,
        status: nextStatus,
        custom_fields: input.customFields,
      };
      targets.set(targetId, updated);
      return updated;
    },
    async deleteForUser(userId, targetId) {
      const existing = targets.get(targetId);
      if (!existing) {
        throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
      }
      if (existing.user_id !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
      }
      if (depositTargetIds.has(targetId)) {
        throw new AppError(
          409,
          'TARGET_HAS_DEPOSITS',
          'Target tabungan tidak dapat dihapus karena sudah memiliki riwayat transaksi setoran.',
        );
      }
      targets.delete(targetId);
      return { id: targetId, deleted: true };
    },
  };

  return { authRepository, categoryRepository, targetRepository, targets, depositTargetIds };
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

test('PUT /api/targets/{id} menangani update sukses, ownership 403, 404, validasi 422, dan aturan bisnis status/batas', async () => {
  const config = loadConfig(TARGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` };

  const validBody = {
    category_id: 'c0000000-0000-4000-8000-000000000001',
    title: 'Dana Darurat 2027',
    target_amount: '5500000.00',
    deadline: '2027-12-31',
    status: 'PAUSED',
    custom_fields: { Prioritas: 'Tinggi' },
  };

  await withServer(app, async (baseUrl) => {
    // 1. Update sukses -> 200
    const okRes = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(validBody),
    });
    const okJson = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(okJson.data.title, 'Dana Darurat 2027');
    assert.equal(okJson.data.target_amount, '5500000.00');
    assert.equal(okJson.data.status, 'PAUSED');
    assert.equal(okJson.data.current_amount, '0.00');

    // 2. Target milik akun lain -> 403 FORBIDDEN tanpa bocoran
    const otherRes = await fetch(`${baseUrl}/api/targets/${TARGET_B.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(validBody),
    });
    const otherText = await otherRes.text();
    const otherJson = JSON.parse(otherText);
    assert.equal(otherRes.status, 403);
    assert.equal(otherJson.error.code, 'FORBIDDEN');
    assert.equal(otherText.includes(TARGET_B.title), false);

    // 3. ID tidak ditemukan -> 404 TARGET_NOT_FOUND
    const missingRes = await fetch(`${baseUrl}/api/targets/${MISSING_TARGET_ID}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(validBody),
    });
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).error.code, 'TARGET_NOT_FOUND');

    // 4. Input tidak valid: mencoba mengubah current_amount -> 422
    const currentAmtRes = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...validBody, current_amount: '999999.00' }),
    });
    const currentAmtJson = await currentAmtRes.json();
    assert.equal(currentAmtRes.status, 422);
    assert.equal(currentAmtJson.error.code, 'VALIDATION_ERROR');
    assert.ok(currentAmtJson.error.fields.current_amount);

    // 5. Konflik bisnis: reaktivasi PAUSED -> ACTIVE saat akun STANDARD sudah punya 3 target ACTIVE -> 403
    for (let i = 1; i <= 3; i += 1) {
      const id = `d1111111-1111-4111-8111-11111111010${i}`;
      repos.targets.set(id, { ...TARGET_A, id, status: 'ACTIVE' });
    }
    const reactivateRes = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...validBody, status: 'ACTIVE' }),
    });
    const reactivateJson = await reactivateRes.json();
    assert.equal(reactivateRes.status, 403);
    assert.equal(reactivateJson.error.code, 'ACTIVE_TARGET_LIMIT_REACHED');

    // 6. Konflik/aturan FR-TGT-6: menurunkan target_amount <= current_amount -> COMPLETED,
    // lalu menaikkan target_amount > current_amount pada target COMPLETED -> PAUSED
    const fundedId = 'd1111111-1111-4111-8111-111111110200';
    repos.targets.set(fundedId, {
      ...TARGET_A,
      id: fundedId,
      current_amount: '2000000.00',
      target_amount: '3000000.00',
      status: 'PAUSED',
    });

    const completedRes = await fetch(`${baseUrl}/api/targets/${fundedId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...validBody, target_amount: '2000000.00', status: 'PAUSED' }),
    });
    assert.equal(completedRes.status, 200);
    assert.equal((await completedRes.json()).data.status, 'COMPLETED');

    const raisedRes = await fetch(`${baseUrl}/api/targets/${fundedId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...validBody, target_amount: '5000000.00', status: 'COMPLETED' }),
    });
    assert.equal(raisedRes.status, 200);
    assert.equal((await raisedRes.json()).data.status, 'PAUSED');
  });
});

test('DELETE /api/targets/{id} menangani hapus sukses 200, ownership 403, 404, ID tidak valid 400, dan konflik setoran 409', async () => {
  const config = loadConfig(TARGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headers = { authorization: `Bearer ${tokenA}` };

  const fundedTargetId = 'd1111111-1111-4111-8111-111111110300';
  repos.targets.set(fundedTargetId, {
    ...TARGET_A,
    id: fundedTargetId,
    title: 'Target Punya Setoran',
    current_amount: '500000.00',
  });
  repos.depositTargetIds.add(fundedTargetId);

  await withServer(app, async (baseUrl) => {
    // 1. UUID tidak valid -> 400 INVALID_ID
    const invalidRes = await fetch(`${baseUrl}/api/targets/bukan-uuid`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(invalidRes.status, 400);
    assert.equal((await invalidRes.json()).error.code, 'INVALID_ID');

    // 2. Target milik akun lain -> 403 FORBIDDEN tanpa bocoran dan tidak terhapus
    const otherRes = await fetch(`${baseUrl}/api/targets/${TARGET_B.id}`, {
      method: 'DELETE',
      headers,
    });
    const otherText = await otherRes.text();
    const otherJson = JSON.parse(otherText);
    assert.equal(otherRes.status, 403);
    assert.equal(otherJson.error.code, 'FORBIDDEN');
    assert.equal(otherText.includes(TARGET_B.title), false);
    assert.equal(repos.targets.has(TARGET_B.id), true);

    // 3. ID tidak ditemukan -> 404 TARGET_NOT_FOUND
    const missingRes = await fetch(`${baseUrl}/api/targets/${MISSING_TARGET_ID}`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(missingRes.status, 404);
    assert.equal((await missingRes.json()).error.code, 'TARGET_NOT_FOUND');

    // 4. Target memiliki transaksi DEPOSIT -> 409 TARGET_HAS_DEPOSITS dan tidak terhapus
    const conflictRes = await fetch(`${baseUrl}/api/targets/${fundedTargetId}`, {
      method: 'DELETE',
      headers,
    });
    const conflictJson = await conflictRes.json();
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictJson.error.code, 'TARGET_HAS_DEPOSITS');
    assert.equal(repos.targets.has(fundedTargetId), true);

    // 5. Target milik sendiri tanpa DEPOSIT -> 200 dengan envelope sukses dan terhapus
    const okRes = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, {
      method: 'DELETE',
      headers,
    });
    const okJson = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.deepEqual(okJson.data, { id: TARGET_A.id, deleted: true });
    assert.equal(repos.targets.has(TARGET_A.id), false);
  });
});

test('POST dan PUT /api/targets menolak deadline kemarin (termasuk update tanpa kirim deadline pada target lampau) serta menerima hari ini dan mendatang', async () => {
  const config = loadConfig(TARGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` };

  const yesterday = jakartaDateOffset(-1);
  const today = jakartaDateOffset(0);
  const future = jakartaDateOffset(30);

  const basePayload = {
    category_id: 'c0000000-0000-4000-8000-000000000001',
    title: 'Uji Tenggat Target',
    target_amount: '2500000.00',
    custom_fields: {},
  };

  const pastTargetId = 'd1111111-1111-4111-8111-111111110400';
  repos.targets.set(pastTargetId, {
    ...TARGET_A,
    id: pastTargetId,
    title: 'Target Lama Lampau',
    deadline: yesterday,
  });

  await withServer(app, async (baseUrl) => {
    // 1. Create dengan deadline kemarin -> 422
    const createPast = await fetch(`${baseUrl}/api/targets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: yesterday }),
    });
    const createPastJson = await createPast.json();
    assert.equal(createPast.status, 422);
    assert.equal(createPastJson.error.code, 'VALIDATION_ERROR');
    assert.ok(createPastJson.error.fields.deadline);

    // 2. Create dengan deadline hari ini -> 201
    const createToday = await fetch(`${baseUrl}/api/targets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: today }),
    });
    const createTodayJson = await createToday.json();
    assert.equal(createToday.status, 201);
    assert.equal(createTodayJson.data.deadline, today);

    // 3. Create dengan deadline mendatang -> 201
    const createFuture = await fetch(`${baseUrl}/api/targets`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: future }),
    });
    const createFutureJson = await createFuture.json();
    assert.equal(createFuture.status, 201);
    assert.equal(createFutureJson.data.deadline, future);

    // 4. Update dengan deadline kemarin -> 422
    const updatePast = await fetch(`${baseUrl}/api/targets/${TARGET_A.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: yesterday }),
    });
    const updatePastJson = await updatePast.json();
    assert.equal(updatePast.status, 422);
    assert.equal(updatePastJson.error.code, 'VALIDATION_ERROR');
    assert.ok(updatePastJson.error.fields.deadline);

    // 5. Update tanpa mengirim deadline pada target tersimpan yang memiliki tanggal lampau -> 422
    const updateOmittedPast = await fetch(`${baseUrl}/api/targets/${pastTargetId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(basePayload),
    });
    const updateOmittedPastJson = await updateOmittedPast.json();
    assert.equal(updateOmittedPast.status, 422);
    assert.equal(updateOmittedPastJson.error.code, 'VALIDATION_ERROR');
    assert.ok(updateOmittedPastJson.error.fields.deadline);

    // 6. Update target lampau dengan deadline hari ini -> 200
    const updateToday = await fetch(`${baseUrl}/api/targets/${pastTargetId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: today }),
    });
    const updateTodayJson = await updateToday.json();
    assert.equal(updateToday.status, 200);
    assert.equal(updateTodayJson.data.deadline, today);

    // 7. Update dengan deadline mendatang -> 200
    const updateFuture = await fetch(`${baseUrl}/api/targets/${pastTargetId}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...basePayload, deadline: future }),
    });
    const updateFutureJson = await updateFuture.json();
    assert.equal(updateFuture.status, 200);
    assert.equal(updateFutureJson.data.deadline, future);
  });
});
