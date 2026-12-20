import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';

const BUDGET_TEST_ENV = {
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

const CAT_EXP_FOOD = { id: 'c0000000-0000-4000-8000-000000000002', user_id: null, name: 'Makanan', type: 'EXPENSE', color_hex: '#DC2626' };
const CAT_EXP_TRANS = { id: 'c0000000-0000-4000-8000-000000000005', user_id: null, name: 'Transportasi', type: 'EXPENSE', color_hex: '#EA580C' };
const CAT_SAVING = { id: 'c0000000-0000-4000-8000-000000000001', user_id: null, name: 'Dana Darurat', type: 'SAVING', color_hex: '#0F766E' };
const CAT_EXP_OTHER = { id: 'c3333333-3333-4333-8333-333333330009', user_id: USER_PRO_2.id, name: 'Hobi Orang Lain', type: 'EXPENSE', color_hex: '#7C3AED' };

function computeSpentCents(transactions, userId, categoryId, periodMonth, periodYear) {
  let total = 0n;
  for (const tx of transactions) {
    if (tx.user_id !== userId || tx.type !== 'EXPENSE' || tx.category_id !== categoryId) continue;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date(tx.transaction_date)).split('-');
    if (Number(parts[0]) === periodYear && Number(parts[1]) === periodMonth) {
      const [w, f = ''] = tx.amount.split('.');
      total += BigInt(w) * 100n + BigInt(f.padEnd(2, '0'));
    }
  }
  return total;
}

function centsToDecimal(cents) {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

function createMockRepos() {
  const users = new Map([
    [USER_PRO.id, { ...USER_PRO }],
    [USER_STD.id, { ...USER_STD }],
    [USER_PRO_2.id, { ...USER_PRO_2 }],
  ]);
  const categories = new Map([
    [CAT_EXP_FOOD.id, { ...CAT_EXP_FOOD }],
    [CAT_EXP_TRANS.id, { ...CAT_EXP_TRANS }],
    [CAT_SAVING.id, { ...CAT_SAVING }],
    [CAT_EXP_OTHER.id, { ...CAT_EXP_OTHER }],
  ]);
  const budgets = new Map();
  const transactions = [];

  function hydrate(b) {
    const cat = categories.get(b.category_id);
    const [lw, lf = ''] = b.limit_amount.split('.');
    const limitCents = BigInt(lw) * 100n + BigInt(lf.padEnd(2, '0'));
    const spentCents = computeSpentCents(transactions, b.user_id, b.category_id, b.period_month, b.period_year);
    const remainingCents = limitCents - spentCents;
    const usagePercent = Math.round((Number(spentCents) / Number(limitCents)) * 10000) / 100;
    const warn = b.alert_rules?.warning_percent ?? 80;
    const crit = b.alert_rules?.critical_percent ?? 100;
    let alertStatus = 'NORMAL';
    if (spentCents * 100n >= limitCents * BigInt(Math.round(crit))) {
      alertStatus = 'CRITICAL';
    } else if (spentCents * 100n >= limitCents * BigInt(Math.round(warn))) {
      alertStatus = 'WARNING';
    }
    return {
      ...b,
      category_name: cat?.name || '',
      category_color_hex: cat?.color_hex || null,
      spent_amount: centsToDecimal(spentCents),
      remaining_amount: centsToDecimal(remainingCents),
      usage_percent: usagePercent,
      alert_status: alertStatus,
    };
  }

  function assertExpenseCategory(userId, categoryId) {
    const cat = categories.get(categoryId);
    if (!cat) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
    if (cat.user_id !== null && cat.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Kategori bukan milik Anda.');
    if (cat.type !== 'EXPENSE') {
      throw new AppError(422, 'VALIDATION_ERROR', 'Kategori harus bertipe EXPENSE.', { category_id: 'Pilih kategori EXPENSE.' });
    }
  }

  function assertUnique(userId, categoryId, periodMonth, periodYear, ignoreId = null) {
    for (const b of budgets.values()) {
      if (
        b.id !== ignoreId
        && b.user_id === userId
        && b.category_id === categoryId
        && b.period_month === periodMonth
        && b.period_year === periodYear
      ) {
        throw new AppError(409, 'BUDGET_DUPLICATE', 'Anggaran untuk kategori dan periode tersebut sudah ada.');
      }
    }
  }

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const budgetRepository = {
    async listForUser({ userId, q, categoryId, periodMonth, periodYear, limit, offset }) {
      let items = Array.from(budgets.values()).filter((b) => b.user_id === userId).map(hydrate);
      if (q) items = items.filter((b) => b.category_name.toLowerCase().includes(q.toLowerCase()));
      if (categoryId) items = items.filter((b) => b.category_id === categoryId);
      if (periodMonth !== undefined) items = items.filter((b) => b.period_month === periodMonth);
      if (periodYear !== undefined) items = items.filter((b) => b.period_year === periodYear);
      return { items: items.slice(offset, offset + limit), totalCount: items.length };
    },
    async getForUser(userId, id) {
      const b = budgets.get(id);
      if (!b || b.user_id !== userId) return null;
      return hydrate(b);
    },
    async existsById(id) {
      return budgets.has(id);
    },
    async createForUser(userId, input) {
      assertExpenseCategory(userId, input.categoryId);
      assertUnique(userId, input.categoryId, input.periodMonth, input.periodYear);
      const row = {
        id: crypto.randomUUID(),
        user_id: userId,
        category_id: input.categoryId,
        period_month: input.periodMonth,
        period_year: input.periodYear,
        limit_amount: input.limitAmount,
        alert_rules: input.alertRules,
        created_at: new Date().toISOString(),
      };
      budgets.set(row.id, row);
      return hydrate(row);
    },
    async updateForUser(userId, id, input) {
      const existing = budgets.get(id);
      if (!existing) throw new AppError(404, 'BUDGET_NOT_FOUND', 'Anggaran tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      assertExpenseCategory(userId, input.categoryId);
      assertUnique(userId, input.categoryId, input.periodMonth, input.periodYear, id);
      const updated = {
        ...existing,
        category_id: input.categoryId,
        period_month: input.periodMonth,
        period_year: input.periodYear,
        limit_amount: input.limitAmount,
        alert_rules: input.alertRules !== undefined ? input.alertRules : existing.alert_rules,
      };
      budgets.set(id, updated);
      return hydrate(updated);
    },
    async deleteForUser(userId, id) {
      const existing = budgets.get(id);
      if (!existing) throw new AppError(404, 'BUDGET_NOT_FOUND', 'Anggaran tidak ditemukan.');
      if (existing.user_id !== userId) throw new AppError(403, 'FORBIDDEN', 'Bukan milik Anda.');
      budgets.delete(id);
      return { id, deleted: true };
    },
  };

  const dashboardRepository = {
    async getForUser(userId, { role = 'STANDARD' } = {}) {
      const nowParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date()).split('-');
      const year = Number(nowParts[0]);
      const month = Number(nowParts[1]);
      let budgetSummary = null;
      if (role === 'PRO') {
        const items = Array.from(budgets.values())
          .filter((b) => b.user_id === userId && b.period_month === month && b.period_year === year)
          .map(hydrate)
          .sort((a, b) => b.usage_percent - a.usage_percent);
        let limitCents = 0n;
        let spentCents = 0n;
        let warningCount = 0;
        let criticalCount = 0;
        for (const item of items) {
          const [lw, lf = ''] = item.limit_amount.split('.');
          const [sw, sf = ''] = item.spent_amount.split('.');
          limitCents += BigInt(lw) * 100n + BigInt(lf.padEnd(2, '0'));
          spentCents += BigInt(sw) * 100n + BigInt(sf.padEnd(2, '0'));
          if (item.alert_status === 'WARNING') warningCount += 1;
          if (item.alert_status === 'CRITICAL') criticalCount += 1;
        }
        budgetSummary = {
          period_month: month,
          period_year: year,
          budget_count: items.length,
          total_limit: centsToDecimal(limitCents),
          total_spent: centsToDecimal(spentCents),
          total_remaining: centsToDecimal(limitCents - spentCents),
          usage_percent: limitCents > 0n ? Math.round((Number(spentCents) / Number(limitCents)) * 10000) / 100 : 0,
          warning_count: warningCount,
          critical_count: criticalCount,
          items: items.slice(0, 5),
        };
      }
      return {
        as_of: nowParts.join('-'),
        timezone: 'Asia/Jakarta',
        savings_total: '0.00',
        monthly_deposit_total: '0.00',
        monthly_income_total: '0.00',
        monthly_expense_total: '0.00',
        monthly_net_cash_flow: '0.00',
        priority_target: null,
        budget_summary: budgetSummary,
      };
    },
  };

  return { authRepository, budgetRepository, dashboardRepository, users, budgets, transactions };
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

test('CRUDS /api/budgets & Dashboard PRO: role DB, validasi, duplikasi, ownership, pemakaian/ambang, dan downgrade', async () => {
  const config = loadConfig(BUDGET_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);

  const tokenPro = signAccessToken({ userId: USER_PRO.id, role: 'PRO' }, config.auth);
  const tokenPro2 = signAccessToken({ userId: USER_PRO_2.id, role: 'PRO' }, config.auth);
  const staleProTokenForStd = signAccessToken({ userId: USER_STD.id, role: 'PRO' }, config.auth);

  const headersPro = { 'content-type': 'application/json', authorization: `Bearer ${tokenPro}` };
  const headersPro2 = { 'content-type': 'application/json', authorization: `Bearer ${tokenPro2}` };
  const headersStd = { 'content-type': 'application/json', authorization: `Bearer ${staleProTokenForStd}` };

  const nowParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit',
  }).format(new Date()).split('-');
  const currentYear = Number(nowParts[0]);
  const currentMonth = Number(nowParts[1]);

  await withServer(app, async (baseUrl) => {
    // 1. Akun STANDARD (meski JWT mengklaim PRO) ditolak 403 PRO_REQUIRED & Dashboard budget_summary null
    const stdList = await fetch(`${baseUrl}/api/budgets`, { headers: headersStd });
    assert.equal(stdList.status, 403);
    assert.equal((await stdList.json()).error.code, 'PRO_REQUIRED');

    const stdDash = await fetch(`${baseUrl}/api/dashboard`, { headers: headersStd });
    assert.equal(stdDash.status, 200);
    assert.equal((await stdDash.json()).data.budget_summary, null);

    // 2. Create anggaran valid dengan alert_rules {} -> dinormalisasi {warning_percent:80, critical_percent:100}
    const createFoodRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_FOOD.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '1000000.00',
        alert_rules: {},
      }),
    });
    assert.equal(createFoodRes.status, 201);
    const foodBudget = (await createFoodRes.json()).data;
    assert.deepEqual(foodBudget.alert_rules, { warning_percent: 80, critical_percent: 100 });
    assert.equal(foodBudget.spent_amount, '0.00');
    assert.equal(foodBudget.remaining_amount, '1000000.00');
    assert.equal(foodBudget.usage_percent, 0);
    assert.equal(foodBudget.alert_status, 'NORMAL');

    // 3. Duplikasi (user, category, month, year) -> 409 BUDGET_DUPLICATE
    const dupRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_FOOD.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '500000.00',
      }),
    });
    assert.equal(dupRes.status, 409);
    assert.equal((await dupRes.json()).error.code, 'BUDGET_DUPLICATE');

    // 4. Validasi gagal: kategori non-EXPENSE (422), kategori akun lain (403), periode/ambang tidak valid (422)
    const wrongCatRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_SAVING.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '500000.00',
      }),
    });
    assert.equal(wrongCatRes.status, 422);

    const otherCatRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_OTHER.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '500000.00',
      }),
    });
    assert.equal(otherCatRes.status, 403);

    const badValidationRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_TRANS.id,
        period_month: 13,
        period_year: 2023,
        limit_amount: '0.00',
        alert_rules: { warning_percent: 90, critical_percent: 80 },
      }),
    });
    const badJson = await badValidationRes.json();
    assert.equal(badValidationRes.status, 422);
    assert.ok(badJson.error.fields.period_month);
    assert.ok(badJson.error.fields.period_year);
    assert.ok(badJson.error.fields.limit_amount);
    assert.ok(badJson.error.fields.alert_rules);

    // 5. Tambahkan transaksi EXPENSE -> uji WARNING (80%) lalu CRITICAL (>100%, remaining negatif)
    repos.transactions.push({
      user_id: USER_PRO.id,
      type: 'EXPENSE',
      category_id: CAT_EXP_FOOD.id,
      amount: '850000.00',
      transaction_date: new Date().toISOString(),
    });
    const warnDetail = await fetch(`${baseUrl}/api/budgets/${foodBudget.id}`, { headers: headersPro });
    assert.equal(warnDetail.status, 200);
    const warnData = (await warnDetail.json()).data;
    assert.equal(warnData.spent_amount, '850000.00');
    assert.equal(warnData.remaining_amount, '150000.00');
    assert.equal(warnData.usage_percent, 85);
    assert.equal(warnData.alert_status, 'WARNING');

    repos.transactions.push({
      user_id: USER_PRO.id,
      type: 'EXPENSE',
      category_id: CAT_EXP_FOOD.id,
      amount: '300000.00',
      transaction_date: new Date().toISOString(),
    });
    const critDetail = await fetch(`${baseUrl}/api/budgets/${foodBudget.id}`, { headers: headersPro });
    const critData = (await critDetail.json()).data;
    assert.equal(critData.spent_amount, '1150000.00');
    assert.equal(critData.remaining_amount, '-150000.00');
    assert.equal(critData.usage_percent, 115);
    assert.equal(critData.alert_status, 'CRITICAL');

    // 6. Buat anggaran kedua (Transportasi) untuk uji filter/search/pagination & Dashboard PRO
    const createTransRes = await fetch(`${baseUrl}/api/budgets`, {
      method: 'POST',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_TRANS.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '500000.00',
        alert_rules: { warning_percent: 60, critical_percent: 90 },
      }),
    });
    assert.equal(createTransRes.status, 201);
    const transBudget = (await createTransRes.json()).data;

    // Filter q & period_month/period_year
    const searchRes = await fetch(
      `${baseUrl}/api/budgets?q=makan&period_month=${currentMonth}&period_year=${currentYear}`,
      { headers: headersPro },
    );
    assert.equal(searchRes.status, 200);
    const searchJson = await searchRes.json();
    assert.equal(searchJson.data.length, 1);
    assert.equal(searchJson.data[0].id, foodBudget.id);
    assert.equal(searchJson.meta.total_count, 1);

    // Invalid pagination -> 400 INVALID_QUERY
    const badPageRes = await fetch(`${baseUrl}/api/budgets?limit=999`, { headers: headersPro });
    assert.equal(badPageRes.status, 400);
    assert.equal((await badPageRes.json()).error.code, 'INVALID_QUERY');

    // 7. Ownership: akun PRO lain mendapat 403, ID tidak ada mendapat 404, UUID rusak mendapat 400
    const otherGet = await fetch(`${baseUrl}/api/budgets/${foodBudget.id}`, { headers: headersPro2 });
    assert.equal(otherGet.status, 403);
    const notFoundGet = await fetch(`${baseUrl}/api/budgets/99999999-9999-4999-8999-999999999999`, { headers: headersPro });
    assert.equal(notFoundGet.status, 404);
    const badIdGet = await fetch(`${baseUrl}/api/budgets/bukan-uuid`, { headers: headersPro });
    assert.equal(badIdGet.status, 400);

    // 8. Dashboard PRO mengembalikan budget_summary akurat
    const proDashRes = await fetch(`${baseUrl}/api/dashboard`, { headers: headersPro });
    assert.equal(proDashRes.status, 200);
    const proDash = (await proDashRes.json()).data;
    assert.equal(proDash.budget_summary.budget_count, 2);
    assert.equal(proDash.budget_summary.total_limit, '1500000.00');
    assert.equal(proDash.budget_summary.total_spent, '1150000.00');
    assert.equal(proDash.budget_summary.total_remaining, '350000.00');
    assert.equal(proDash.budget_summary.critical_count, 1);
    assert.equal(proDash.budget_summary.warning_count, 0);
    assert.equal(proDash.budget_summary.items.length, 2);

    // 9. Update & Delete anggaran
    const updateRes = await fetch(`${baseUrl}/api/budgets/${transBudget.id}`, {
      method: 'PUT',
      headers: headersPro,
      body: JSON.stringify({
        category_id: CAT_EXP_TRANS.id,
        period_month: currentMonth,
        period_year: currentYear,
        limit_amount: '750000.00',
        alert_rules: { warning_percent: 75, critical_percent: 95 },
      }),
    });
    assert.equal(updateRes.status, 200);
    assert.equal((await updateRes.json()).data.limit_amount, '750000.00');

    const deleteRes = await fetch(`${baseUrl}/api/budgets/${transBudget.id}`, {
      method: 'DELETE',
      headers: headersPro,
    });
    assert.equal(deleteRes.status, 200);
    assert.equal((await deleteRes.json()).data.deleted, true);
    assert.equal(repos.transactions.length, 2);

    // 10. Downgrade PRO -> STANDARD: akses ditolak 403, dashboard budget_summary null, data tersimpan utuh
    repos.users.get(USER_PRO.id).role = 'STANDARD';
    const afterDowngrade = await fetch(`${baseUrl}/api/budgets`, { headers: headersPro });
    assert.equal(afterDowngrade.status, 403);
    assert.equal((await afterDowngrade.json()).error.code, 'PRO_REQUIRED');

    const dashAfterDowngrade = await fetch(`${baseUrl}/api/dashboard`, { headers: headersPro });
    assert.equal(dashAfterDowngrade.status, 200);
    assert.equal((await dashAfterDowngrade.json()).data.budget_summary, null);
    assert.equal(repos.budgets.size, 1);
  });
});
