import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';

const REC_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

const USER_PRO = { id: '11111111-1111-4111-8111-111111110001', name: 'Akun PRO', email: 'pro@example.com', role: 'PRO', is_active: true };
const USER_STD = { id: '22222222-2222-4222-8222-222222220002', name: 'Akun STD', email: 'std@example.com', role: 'STANDARD', is_active: true };
const USER_PRO_2 = { id: '33333333-3333-4333-8333-333333330003', name: 'Akun PRO 2', email: 'pro2@example.com', role: 'PRO', is_active: true };

const TARGET_PRO = { id: 'd1111111-1111-4111-8111-111111110001', user_id: USER_PRO.id, title: 'Dana Darurat', status: 'ACTIVE', category_id: 'c0000000-0000-4000-8000-000000000001' };
const TARGET_OTHER = { id: 'd3333333-3333-4333-8333-333333330003', user_id: USER_PRO_2.id, title: 'Target Lain', status: 'ACTIVE', category_id: 'c0000000-0000-4000-8000-000000000001' };

function jakartaOffset(days) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const d = new Date(`${today}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function createMockRepos() {
  const users = new Map([
    [USER_PRO.id, { ...USER_PRO }],
    [USER_STD.id, { ...USER_STD }],
    [USER_PRO_2.id, { ...USER_PRO_2 }],
  ]);
  const targets = new Map([
    [TARGET_PRO.id, { ...TARGET_PRO }],
    [TARGET_OTHER.id, { ...TARGET_OTHER }],
  ]);
  const plans = new Map();

  function hydrate(plan) {
    const tgt = targets.get(plan.target_id);
    return {
      ...plan,
      target_title: tgt?.title || '',
      target_status: tgt?.status || 'ACTIVE',
      target_category_id: tgt?.category_id || '',
    };
  }

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const recurringPlanRepository = {
    async listForUser({ userId, q, frequency, isActive, limit, offset }) {
      let items = Array.from(plans.values()).filter((p) => p.user_id === userId);
      if (q) items = items.filter((p) => p.title.toLowerCase().includes(q.toLowerCase()));
      if (frequency) items = items.filter((p) => p.frequency === frequency);
      if (isActive !== undefined) items = items.filter((p) => p.is_active === isActive);
      return { items: items.slice(offset, offset + limit).map(hydrate), totalCount: items.length };
    },
    async getForUser(userId, id) {
      const p = plans.get(id);
      if (!p || p.user_id !== userId) return null;
      return hydrate(p);
    },
    async existsById(id) {
      return plans.has(id);
    },
    async createForUser(userId, input) {
      const target = targets.get(input.targetId);
      if (!target) throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tidak ditemukan.');
      if (target.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Target bukan milik Anda.');
      const row = {
        id: crypto.randomUUID(),
        user_id: userId,
        target_id: input.targetId,
        title: input.title,
        amount: input.amount,
        frequency: input.frequency,
        next_run_date: input.nextRunDate,
        is_active: input.isActive,
        schedule_config: input.scheduleConfig,
        created_at: new Date().toISOString(),
      };
      plans.set(row.id, row);
      return hydrate(row);
    },
    async updateForUser(userId, id, input) {
      const existing = plans.get(id);
      if (!existing) throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      const target = targets.get(input.targetId);
      if (!target) throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tidak ditemukan.');
      if (target.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Target bukan milik Anda.');
      const updated = {
        ...existing,
        target_id: input.targetId,
        title: input.title,
        amount: input.amount,
        frequency: input.frequency,
        next_run_date: input.nextRunDate,
        is_active: input.isActive !== undefined ? input.isActive : existing.is_active,
        schedule_config: input.scheduleConfig,
      };
      plans.set(id, updated);
      return hydrate(updated);
    },
    async deleteForUser(userId, id) {
      const existing = plans.get(id);
      if (!existing) throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      plans.delete(id);
      return { id, deleted: true };
    },
  };

  return { authRepository, recurringPlanRepository, users, plans };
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

test('CRUDS /api/recurring-plans menegakkan role PRO dari DB, validasi frekuensi/tanggal, ownership, search/pagination, dan downgrade', async () => {
  const config = loadConfig(REC_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);
  const tokenPro = signAccessToken({ userId: USER_PRO.id, role: 'PRO' }, config.auth);
  const tokenPro2 = signAccessToken({ userId: USER_PRO_2.id, role: 'PRO' }, config.auth);
  // Token STD yang mengklaim PRO secara usang tetap harus ditolak 403 karena DB adalah STANDARD
  const staleProTokenForStd = signAccessToken({ userId: USER_STD.id, role: 'PRO' }, config.auth);
  const headersPro = { 'content-type': 'application/json', authorization: `Bearer ${tokenPro}` };
  const headersPro2 = { 'content-type': 'application/json', authorization: `Bearer ${tokenPro2}` };
  const headersStd = { 'content-type': 'application/json', authorization: `Bearer ${staleProTokenForStd}` };

  const today = jakartaOffset(0);
  const yesterday = jakartaOffset(-1);
  const nextMonth31 = '2027-01-31';

  await withServer(app, async (baseUrl) => {
    // 1. Akun STANDARD (meski JWT lama mengklaim PRO) ditolak 403 PRO_REQUIRED
    const stdList = await fetch(`${baseUrl}/api/recurring-plans`, { headers: headersStd });
    assert.equal(stdList.status, 403);
    assert.equal((await stdList.json()).error.code, 'PRO_REQUIRED');

    // 2. Create MONTHLY valid -> 201, anchor_day otomatis 31 & remind_time default 08:00
    const createRes = await fetch(`${baseUrl}/api/recurring-plans`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        target_id: TARGET_PRO.id,
        title: 'Nabung Bulanan',
        amount: '500000.00',
        frequency: 'MONTHLY',
        next_run_date: nextMonth31,
      }),
    });
    const created = (await createRes.json()).data;
    assert.equal(createRes.status, 201);
    assert.equal(created.schedule_config.anchor_day, 31);
    assert.equal(created.schedule_config.remind_time, '08:00');
    assert.equal(created.is_active, true);

    // 3. Validasi gagal: tanggal lampau, frekuensi salah, remind_time salah -> 422
    const badRes = await fetch(`${baseUrl}/api/recurring-plans`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        target_id: TARGET_PRO.id,
        title: 'Salah',
        amount: '10000.00',
        frequency: 'YEARLY',
        next_run_date: yesterday,
        schedule_config: { remind_time: '25:99' },
      }),
    });
    const badJson = await badRes.json();
    assert.equal(badRes.status, 422);
    assert.ok(badJson.error.fields.frequency);
    assert.ok(badJson.error.fields.next_run_date);
    assert.ok(badJson.error.fields.schedule_config);

    // 4. Target milik user lain -> 403 FORBIDDEN
    const otherTargetRes = await fetch(`${baseUrl}/api/recurring-plans`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        target_id: TARGET_OTHER.id,
        title: 'Target Orang Lain',
        amount: '50000.00',
        frequency: 'DAILY',
        next_run_date: today,
      }),
    });
    assert.equal(otherTargetRes.status, 403);

    // 5. Search & filter + pagination invalid -> 400 INVALID_QUERY
    const searchRes = await fetch(`${baseUrl}/api/recurring-plans?q=Bulanan&frequency=MONTHLY&is_active=true`, { headers: headersPro });
    const searchJson = await searchRes.json();
    assert.equal(searchRes.status, 200);
    assert.equal(searchJson.data.length, 1);

    const badPage = await fetch(`${baseUrl}/api/recurring-plans?limit=0`, { headers: headersPro });
    assert.equal(badPage.status, 400);
    assert.equal((await badPage.json()).error.code, 'INVALID_QUERY');

    // 6. User PRO lain mencoba baca/hapus rencana User PRO 1 -> 403 tanpa bocoran
    const otherGet = await fetch(`${baseUrl}/api/recurring-plans/${created.id}`, { headers: headersPro2 });
    const otherGetText = await otherGet.text();
    assert.equal(otherGet.status, 403);
    assert.equal(otherGetText.includes(created.title), false);

    // 7. Update menonaktifkan rencana (is_active = false) -> 200
    const updRes = await fetch(`${baseUrl}/api/recurring-plans/${created.id}`, {
      method: 'PUT',
      headers: headersPro,
      body: JSON.stringify({
        target_id: TARGET_PRO.id,
        title: 'Nabung Bulanan (Dijeda)',
        amount: '750000.00',
        frequency: 'MONTHLY',
        next_run_date: nextMonth31,
        is_active: false,
        schedule_config: { anchor_day: 31, remind_time: '09:30' },
      }),
    });
    const updated = (await updRes.json()).data;
    assert.equal(updRes.status, 200);
    assert.equal(updated.is_active, false);
    assert.equal(updated.schedule_config.remind_time, '09:30');

    // 8. Downgrade PRO -> STANDARD di DB langsung menolak akses 403 tanpa menghapus data
    repos.users.get(USER_PRO.id).role = 'STANDARD';
    const afterDowngrade = await fetch(`${baseUrl}/api/recurring-plans`, { headers: headersPro });
    assert.equal(afterDowngrade.status, 403);
    assert.equal(repos.plans.has(created.id), true);

    // 9. Kembalikan ke PRO lalu hapus rencana -> 200
    repos.users.get(USER_PRO.id).role = 'PRO';
    const delRes = await fetch(`${baseUrl}/api/recurring-plans/${created.id}`, { method: 'DELETE', headers: headersPro });
    assert.equal(delRes.status, 200);
    assert.deepEqual((await delRes.json()).data, { id: created.id, deleted: true });
  });
});
