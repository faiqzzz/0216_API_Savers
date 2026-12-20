import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/utils/token.js';
import { AppError } from '../src/utils/appError.js';

const REPORT_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

const USER_STD = { id: '11111111-1111-4111-8111-111111110001', name: 'Akun STD', email: 'std@example.com', role: 'STANDARD', is_active: true };
const USER_PRO = { id: '22222222-2222-4222-8222-222222220002', name: 'Akun PRO', email: 'pro@example.com', role: 'PRO', is_active: true };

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
    [USER_STD.id, { ...USER_STD }],
    [USER_PRO.id, { ...USER_PRO }],
  ]);

  let simulateRowLimit = false;

  const authRepository = {
    async findUserById(userId) {
      return users.get(userId) || null;
    },
  };

  const reportRepository = {
    async getSummaryForUser({ userId, from, to }) {
      if (simulateRowLimit) {
        throw new AppError(422, 'REPORT_ROW_LIMIT_EXCEEDED', 'Jumlah transaksi melebihi 5.000 baris.');
      }
      if (userId === USER_PRO.id) {
        return {
          from,
          to,
          timezone: 'Asia/Jakarta',
          summary: {
            income_total: '2000000.00',
            expense_total: '500000.00',
            net_cash_flow: '1500000.00',
            deposit_total: '300000.00',
          },
          transactions: [
            {
              id: 'e2222222-2222-4222-8222-222222220001',
              type: 'DEPOSIT',
              amount: '300000.00',
              category_id: 'c0000000-0000-4000-8000-000000000001',
              category_name: 'Dana Darurat',
              target_id: 'd2222222-2222-4222-8222-222222220001',
              target_title: 'Dana Darurat',
              note: '=SUM(A1:A2)',
              transaction_date: `${to}T02:00:00Z`,
              created_at: `${to}T02:00:00Z`,
            },
          ],
          target_balances_as_of_to: [
            {
              target_id: 'd2222222-2222-4222-8222-222222220001',
              title: 'Dana Darurat',
              balance: '300000.00',
              target_amount: '1000000.00',
              status: 'ACTIVE',
            },
          ],
        };
      }
      return {
        from,
        to,
        timezone: 'Asia/Jakarta',
        summary: {
          income_total: '100000.00',
          expense_total: '25000.00',
          net_cash_flow: '75000.00',
          deposit_total: '0.00',
        },
        transactions: [],
        target_balances_as_of_to: [],
      };
    },
  };

  return {
    authRepository,
    reportRepository,
    users,
    setSimulateRowLimit(flag) {
      simulateRowLimit = flag;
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
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

test('GET /api/reports/summary menegakkan akses STANDARD/PRO dari DB, validasi tanggal/rentang 366 hari, batas baris, dan isolasi user', async () => {
  const config = loadConfig(REPORT_TEST_ENV);
  const repos = createMockRepos();
  const app = createApp(config, repos);

  const tokenStd = signAccessToken({ userId: USER_STD.id, role: 'STANDARD' }, config.auth);
  const staleProTokenForStd = signAccessToken({ userId: USER_STD.id, role: 'PRO' }, config.auth);
  const tokenPro = signAccessToken({ userId: USER_PRO.id, role: 'PRO' }, config.auth);

  const today = jakartaOffset(0);
  const weekAgo = jakartaOffset(-7);
  const tomorrow = jakartaOffset(1);
  const tooOld = jakartaOffset(-370);

  await withServer(app, async (baseUrl) => {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=csv`);
    assert.equal(unauth.status, 401);

    // 2. STANDARD boleh format=csv (200) dan hanya mendapat datanya sendiri
    const stdCsv = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=csv`, {
      headers: { authorization: `Bearer ${tokenStd}` },
    });
    assert.equal(stdCsv.status, 200);
    const stdData = (await stdCsv.json()).data;
    assert.equal(stdData.summary.income_total, '100000.00');
    assert.equal(stdData.timezone, 'Asia/Jakarta');

    // 3. STANDARD (meski JWT lama mengklaim PRO) ditolak 403 PRO_REQUIRED untuk format=pdf
    const stdPdf = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=pdf`, {
      headers: { authorization: `Bearer ${staleProTokenForStd}` },
    });
    assert.equal(stdPdf.status, 403);
    assert.equal((await stdPdf.json()).error.code, 'PRO_REQUIRED');

    // 4. PRO boleh format=pdf (200) dan mendapat summary + transaksi + target_balances_as_of_to
    const proPdf = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=pdf`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(proPdf.status, 200);
    const proData = (await proPdf.json()).data;
    assert.equal(proData.summary.net_cash_flow, '1500000.00');
    assert.equal(proData.transactions.length, 1);
    assert.equal(proData.target_balances_as_of_to[0].balance, '300000.00');

    // 5. Validasi tanggal & format: from > to, to > hari ini, rentang > 366 hari, format salah -> 422
    const badOrder = await fetch(`${baseUrl}/api/reports/summary?from=${today}&to=${weekAgo}&format=csv`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(badOrder.status, 422);

    const futureTo = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${tomorrow}&format=csv`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(futureTo.status, 422);

    const overRange = await fetch(`${baseUrl}/api/reports/summary?from=${tooOld}&to=${today}&format=csv`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(overRange.status, 422);

    const badFormat = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=xlsx`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(badFormat.status, 422);

    // 6. Batas baris > 5.000 -> 422 REPORT_ROW_LIMIT_EXCEEDED
    repos.setSimulateRowLimit(true);
    const rowLimit = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=csv`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(rowLimit.status, 422);
    assert.equal((await rowLimit.json()).error.code, 'REPORT_ROW_LIMIT_EXCEEDED');
    repos.setSimulateRowLimit(false);

    // 7. Downgrade PRO -> STANDARD di DB langsung menolak format=pdf (403)
    repos.users.get(USER_PRO.id).role = 'STANDARD';
    const pdfAfterDowngrade = await fetch(`${baseUrl}/api/reports/summary?from=${weekAgo}&to=${today}&format=pdf`, {
      headers: { authorization: `Bearer ${tokenPro}` },
    });
    assert.equal(pdfAfterDowngrade.status, 403);
    assert.equal((await pdfAfterDowngrade.json()).error.code, 'PRO_REQUIRED');
  });
});
