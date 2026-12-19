import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';
import { EXPECTED_CATEGORY_TYPE } from '../src/validators/transactionValidator.js';

const TRX_TEST_ENV = {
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

const CAT_SAVING = { id: 'c0000000-0000-4000-8000-000000000001', user_id: null, name: 'Dana Darurat', type: 'SAVING' };
const CAT_INCOME = { id: 'c0000000-0000-4000-8000-000000000002', user_id: null, name: 'Gaji', type: 'INCOME' };
const CAT_EXPENSE = { id: 'c0000000-0000-4000-8000-000000000003', user_id: null, name: 'Makan', type: 'EXPENSE' };

const TARGET_A1 = {
  id: 'd1111111-1111-4111-8111-111111110001',
  user_id: USER_A.id,
  title: 'Target A1',
  target_amount: '1000000.00',
  current_amount: '0.00',
  status: 'ACTIVE',
};

const TARGET_A2 = {
  id: 'd1111111-1111-4111-8111-111111110002',
  user_id: USER_A.id,
  title: 'Target A2',
  target_amount: '500000.00',
  current_amount: '0.00',
  status: 'ACTIVE',
};

const TARGET_B1 = {
  id: 'd2222222-2222-4222-8222-222222220001',
  user_id: USER_B.id,
  title: 'Target Rahasia B',
  target_amount: '9000000.00',
  current_amount: '0.00',
  status: 'ACTIVE',
};

function toCents(val) {
  const [w, f = ''] = String(val).split('.');
  return BigInt(w) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2));
}

function centsToDecimal(cents) {
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, '0');
  return `${whole}.${frac}`;
}

function createMockEnv() {
  const users = new Map([[USER_A.id, USER_A], [USER_B.id, USER_B]]);
  const categories = new Map([
    [CAT_SAVING.id, CAT_SAVING],
    [CAT_INCOME.id, CAT_INCOME],
    [CAT_EXPENSE.id, CAT_EXPENSE],
  ]);
  const targets = new Map([
    [TARGET_A1.id, { ...TARGET_A1 }],
    [TARGET_A2.id, { ...TARGET_A2 }],
    [TARGET_B1.id, { ...TARGET_B1 }],
  ]);
  const transactions = new Map();

  function reconcileTarget(targetId) {
    const target = targets.get(targetId);
    if (!target) return;
    let sum = 0n;
    for (const tx of transactions.values()) {
      if (tx.type === 'DEPOSIT' && tx.target_id === targetId) {
        sum += toCents(tx.amount);
      }
    }
    const targetCents = toCents(target.target_amount);
    let nextStatus = target.status;
    if (sum >= targetCents) nextStatus = 'COMPLETED';
    else if (target.status === 'COMPLETED' && sum < targetCents) nextStatus = 'PAUSED';
    target.current_amount = centsToDecimal(sum);
    target.status = nextStatus;
  }

  function hydrate(tx) {
    const cat = categories.get(tx.category_id);
    const tgt = tx.target_id ? targets.get(tx.target_id) : null;
    return {
      ...tx,
      category_name: cat?.name || '',
      category_type: cat?.type || '',
      target_title: tgt?.title || null,
    };
  }

  function assertCategory(userId, categoryId, type) {
    const cat = categories.get(categoryId);
    if (!cat || (cat.user_id !== null && cat.user_id !== userId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tidak tersedia.', { category_id: 'Tidak tersedia.' });
    }
    if (cat.type !== EXPECTED_CATEGORY_TYPE[type]) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Tipe kategori tidak sesuai.', { category_id: 'Tipe tidak cocok.' });
    }
  }

  function assertDateNotFuture(iso) {
    if (!iso) return;
    if (new Date(iso).getTime() > Date.now() + 5 * 60 * 1000) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal transaksi tidak boleh berada di masa depan.', {
        transaction_date: 'Melebihi toleransi 5 menit.',
      });
    }
  }

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const transactionRepository = {
    async listForUser({ userId, q, type, categoryId, targetId, from, to, limit, offset }) {
      let items = Array.from(transactions.values()).filter((tx) => tx.user_id === userId);
      if (q) items = items.filter((tx) => (tx.note || '').toLowerCase().includes(q.toLowerCase()));
      if (type) items = items.filter((tx) => tx.type === type);
      if (categoryId) items = items.filter((tx) => tx.category_id === categoryId);
      if (targetId) items = items.filter((tx) => tx.target_id === targetId);
      if (from) items = items.filter((tx) => new Date(tx.transaction_date).getTime() >= new Date(from).getTime());
      if (to) items = items.filter((tx) => new Date(tx.transaction_date).getTime() <= new Date(to).getTime());
      items.sort((a, b) => new Date(b.transaction_date).getTime() - new Date(a.transaction_date).getTime());
      return { items: items.slice(offset, offset + limit).map(hydrate), totalCount: items.length };
    },
    async getForUser(userId, id) {
      const tx = transactions.get(id);
      if (!tx || tx.user_id !== userId) return null;
      return hydrate(tx);
    },
    async existsById(id) {
      return transactions.has(id);
    },
    async createForUser(userId, input) {
      if (input.id && transactions.has(input.id)) {
        const existing = transactions.get(input.id);
        if (existing.user_id !== userId) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'ID transaksi sudah digunakan.');
        }
        const same = existing.type === input.type
          && existing.target_id === input.targetId
          && existing.category_id === input.categoryId
          && toCents(existing.amount) === toCents(input.amount)
          && (existing.note ?? null) === (input.note ?? null);
        if (same) return { transaction: hydrate(existing), idempotentReplay: true };
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'ID transaksi sudah tercatat dengan data berbeda.');
      }
      assertDateNotFuture(input.transactionDate);
      assertCategory(userId, input.categoryId, input.type);
      if (input.type === 'DEPOSIT') {
        const target = targets.get(input.targetId);
        if (!target) throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tidak ditemukan.');
        if (target.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
        if (target.status !== 'ACTIVE') throw new AppError(409, 'TARGET_NOT_ACTIVE', 'Target tidak aktif.');
      }
      const id = input.id || crypto.randomUUID();
      const row = {
        id,
        user_id: userId,
        target_id: input.targetId,
        category_id: input.categoryId,
        type: input.type,
        amount: input.amount,
        note: input.note,
        transaction_date: input.transactionDate || new Date().toISOString(),
        extra_attributes: input.extraAttributes || {},
        created_at: new Date().toISOString(),
      };
      transactions.set(id, row);
      if (input.type === 'DEPOSIT') reconcileTarget(input.targetId);
      return { transaction: hydrate(row), idempotentReplay: false };
    },
    async updateForUser(userId, id, input) {
      const existing = transactions.get(id);
      if (!existing) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaksi tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      assertDateNotFuture(input.transactionDate);
      assertCategory(userId, input.categoryId, input.type);

      const affected = Array.from(new Set([existing.target_id, input.targetId].filter(Boolean))).sort();
      if (input.type === 'DEPOSIT') {
        const target = targets.get(input.targetId);
        if (!target) throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tidak ditemukan.');
        if (target.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
        const sameTarget = existing.type === 'DEPOSIT' && existing.target_id === input.targetId;
        const amountIncreased = toCents(input.amount) > toCents(existing.amount);
        if ((!sameTarget || amountIncreased) && target.status !== 'ACTIVE') {
          throw new AppError(409, 'TARGET_NOT_ACTIVE', 'Target tujuan tidak aktif.');
        }
      }
      const updated = {
        ...existing,
        target_id: input.targetId,
        category_id: input.categoryId,
        type: input.type,
        amount: input.amount,
        note: input.note,
        transaction_date: input.transactionDate || existing.transaction_date,
        extra_attributes: input.extraAttributes || {},
      };
      transactions.set(id, updated);
      for (const tid of affected) reconcileTarget(tid);
      return hydrate(updated);
    },
    async deleteForUser(userId, id) {
      const existing = transactions.get(id);
      if (!existing) throw new AppError(404, 'TRANSACTION_NOT_FOUND', 'Transaksi tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      transactions.delete(id);
      if (existing.type === 'DEPOSIT' && existing.target_id) reconcileTarget(existing.target_id);
      return { id, deleted: true };
    },
  };

  return { authRepository, transactionRepository, targets, transactions };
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

test('POST /api/transactions mendukung DEPOSIT, INCOME, EXPENSE, validasi kategori/tanggal/ownership, dan idempotensi', async () => {
  const config = loadConfig(TRX_TEST_ENV);
  const env = createMockEnv();
  const app = createApp(config, env);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const tokenB = signAccessToken({ userId: USER_B.id, role: USER_B.role }, config.auth);
  const headersA = { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` };
  const headersB = { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` };

  await withServer(app, async (baseUrl) => {
    const idempId = 'e1111111-1111-4111-8111-111111110001';
    const depositPayload = {
      id: idempId,
      type: 'DEPOSIT',
      target_id: TARGET_A1.id,
      category_id: CAT_SAVING.id,
      amount: '400000.00',
      note: 'Setoran awal',
    };

    // 1. Create DEPOSIT sukses -> 201 & saldo target bertambah
    const dep1 = await fetch(`${baseUrl}/api/transactions`, { method: 'POST', headers: headersA, body: JSON.stringify(depositPayload) });
    assert.equal(dep1.status, 201);
    assert.equal(env.targets.get(TARGET_A1.id).current_amount, '400000.00');

    // 2. Idempotensi retry payload sama -> 200 tanpa menggandakan saldo
    const depRetry = await fetch(`${baseUrl}/api/transactions`, { method: 'POST', headers: headersA, body: JSON.stringify(depositPayload) });
    assert.equal(depRetry.status, 200);
    assert.equal(env.targets.get(TARGET_A1.id).current_amount, '400000.00');

    // 3. Idempotensi conflict payload berbeda -> 409
    const depConflict = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ ...depositPayload, amount: '500000.00' }),
    });
    assert.equal(depConflict.status, 409);
    assert.equal((await depConflict.json()).error.code, 'IDEMPOTENCY_CONFLICT');

    // 4. ID transaksi milik Akun A dipakai Akun B -> 409 tanpa bocoran data
    const crossUserIdemp = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ ...depositPayload, target_id: TARGET_B1.id }),
    });
    assert.equal(crossUserIdemp.status, 409);

    // 5. INCOME & EXPENSE sukses (target_id = null)
    const incRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'INCOME', category_id: CAT_INCOME.id, amount: '5000000.00', note: 'Gaji bulanan' }),
    });
    assert.equal(incRes.status, 201);

    const expRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'EXPENSE', category_id: CAT_EXPENSE.id, amount: '75000.00', note: 'Makan siang' }),
    });
    assert.equal(expRes.status, 201);

    // 6. Kategori tidak cocok (EXPENSE pakai kategori SAVING) -> 422
    const badCat = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'EXPENSE', category_id: CAT_SAVING.id, amount: '10000.00' }),
    });
    assert.equal(badCat.status, 422);

    // 7. Tanggal masa depan > +5 menit -> 422
    const futureIso = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const futureRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'INCOME', category_id: CAT_INCOME.id, amount: '10000.00', transaction_date: futureIso }),
    });
    assert.equal(futureRes.status, 422);

    // 8. DEPOSIT ke target milik user lain -> 403
    const otherTarget = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'DEPOSIT', target_id: TARGET_B1.id, category_id: CAT_SAVING.id, amount: '10000.00' }),
    });
    assert.equal(otherTarget.status, 403);
  });
});

test('Transaksi DEPOSIT menuju COMPLETED, penolakan target penuh 409, update pindah target, dan delete mengubah COMPLETED -> PAUSED', async () => {
  const config = loadConfig(TRX_TEST_ENV);
  const env = createMockEnv();
  const app = createApp(config, env);
  const tokenA = signAccessToken({ userId: USER_A.id, role: USER_A.role }, config.auth);
  const tokenB = signAccessToken({ userId: USER_B.id, role: USER_B.role }, config.auth);
  const headersA = { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` };
  const headersB = { authorization: `Bearer ${tokenB}` };

  await withServer(app, async (baseUrl) => {
    // 1. Setor penuh 1.000.000 ke TARGET_A1 -> status otomatis COMPLETED
    const createRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'DEPOSIT', target_id: TARGET_A1.id, category_id: CAT_SAVING.id, amount: '1000000.00', note: 'Lunas' }),
    });
    const created = (await createRes.json()).data;
    assert.equal(createRes.status, 201);
    assert.equal(env.targets.get(TARGET_A1.id).status, 'COMPLETED');
    assert.equal(env.targets.get(TARGET_A1.id).current_amount, '1000000.00');

    // 2. Setor lagi ke target COMPLETED -> ditolak 409 TARGET_NOT_ACTIVE
    const overRes = await fetch(`${baseUrl}/api/transactions`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ type: 'DEPOSIT', target_id: TARGET_A1.id, category_id: CAT_SAVING.id, amount: '10000.00' }),
    });
    assert.equal(overRes.status, 409);
    assert.equal((await overRes.json()).error.code, 'TARGET_NOT_ACTIVE');

    // 3. User B mencoba baca/hapus transaksi milik User A -> 403 tanpa bocoran
    const readOther = await fetch(`${baseUrl}/api/transactions/${created.id}`, { headers: headersB });
    assert.equal(readOther.status, 403);
    const delOther = await fetch(`${baseUrl}/api/transactions/${created.id}`, { method: 'DELETE', headers: headersB });
    assert.equal(delOther.status, 403);

    // 4. Update DEPOSIT pindah dari TARGET_A1 (COMPLETED) ke TARGET_A2 (ACTIVE, target 500.000) nominal 500.000
    // TARGET_A1 turun ke 0 -> PAUSED (bukan ACTIVE), TARGET_A2 naik ke 500.000 -> COMPLETED
    const moveRes = await fetch(`${baseUrl}/api/transactions/${created.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ type: 'DEPOSIT', target_id: TARGET_A2.id, category_id: CAT_SAVING.id, amount: '500000.00', note: 'Pindah target' }),
    });
    assert.equal(moveRes.status, 200);
    assert.equal(env.targets.get(TARGET_A1.id).current_amount, '0.00');
    assert.equal(env.targets.get(TARGET_A1.id).status, 'PAUSED');
    assert.equal(env.targets.get(TARGET_A2.id).current_amount, '500000.00');
    assert.equal(env.targets.get(TARGET_A2.id).status, 'COMPLETED');

    // 5. Delete transaksi pada TARGET_A2 -> saldo kembali 0.00 (tidak negatif) dan status COMPLETED -> PAUSED
    const delRes = await fetch(`${baseUrl}/api/transactions/${created.id}`, { method: 'DELETE', headers: headersA });
    assert.equal(delRes.status, 200);
    assert.deepEqual((await delRes.json()).data, { id: created.id, deleted: true });
    assert.equal(env.targets.get(TARGET_A2.id).current_amount, '0.00');
    assert.equal(env.targets.get(TARGET_A2.id).status, 'PAUSED');

    // 6. Query pagination tidak valid pada GET /api/transactions -> 400 INVALID_QUERY
    const badPage = await fetch(`${baseUrl}/api/transactions?limit=0`, { headers: headersA });
    assert.equal(badPage.status, 400);
    assert.equal((await badPage.json()).error.code, 'INVALID_QUERY');
  });
});
