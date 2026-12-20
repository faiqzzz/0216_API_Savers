import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';

const BASE_TEST_ENV = {
  NODE_ENV: 'test',
  PORT: '0',
  DATABASE_URL: 'postgresql://savers_user:dummy_pass@localhost:5432/savers_test',
  DATABASE_SSL: 'false',
  JWT_ACCESS_SECRET: 'test-only-jwt-secret-key-minimum-32-chars',
  BCRYPT_COST: '4',
  ENABLE_PLAN_SIMULATION: 'false',
};

async function withTestServer(config, callback) {
  const app = createApp(config);
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await callback(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('loadConfig menolak startup ketika DATABASE_URL kosong', () => {
  assert.throws(
    () => loadConfig({ NODE_ENV: 'development', PORT: '3000' }),
    (err) => {
      assert.equal(err.name, 'ConfigValidationError');
      assert.match(err.message, /DATABASE_URL/);
      return true;
    },
  );
});

test('loadConfig menolak ENABLE_PLAN_SIMULATION=true saat NODE_ENV=production', () => {
  assert.throws(
    () =>
      loadConfig({
        ...BASE_TEST_ENV,
        NODE_ENV: 'production',
        PORT: '3000',
        DATABASE_SSL: 'true',
        DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
        BCRYPT_COST: '12',
        ENABLE_PLAN_SIMULATION: 'true',
      }),
    (err) => {
      assert.equal(err.name, 'ConfigValidationError');
      assert.match(err.message, /ENABLE_PLAN_SIMULATION/);
      return true;
    },
  );
});

test('loadConfig menolak DATABASE_SSL=false atau DATABASE_SSL_REJECT_UNAUTHORIZED=false saat NODE_ENV=production', () => {
  assert.throws(
    () =>
      loadConfig({
        ...BASE_TEST_ENV,
        NODE_ENV: 'production',
        PORT: '3000',
        BCRYPT_COST: '12',
        DATABASE_SSL: 'false',
        DATABASE_SSL_REJECT_UNAUTHORIZED: 'true',
      }),
    (err) => {
      assert.equal(err.name, 'ConfigValidationError');
      assert.match(err.message, /DATABASE_SSL/);
      return true;
    },
  );

  assert.throws(
    () =>
      loadConfig({
        ...BASE_TEST_ENV,
        NODE_ENV: 'production',
        PORT: '3000',
        BCRYPT_COST: '12',
        DATABASE_SSL: 'true',
        DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
      }),
    (err) => {
      assert.equal(err.name, 'ConfigValidationError');
      assert.match(err.message, /DATABASE_SSL_REJECT_UNAUTHORIZED/);
      return true;
    },
  );
});

test('loadConfig menerima konfigurasi valid dan membekukan objek config', () => {
  const config = loadConfig({
    ...BASE_TEST_ENV,
    PORT: '4000',
    BCRYPT_COST: '12',
    ENABLE_PLAN_SIMULATION: 'true',
    NODE_ENV: 'development',
  });

  assert.equal(config.nodeEnv, 'development');
  assert.equal(config.http.port, 4000);
  assert.equal(config.features.enablePlanSimulation, true);
  assert.equal(Object.isFrozen(config), true);
  assert.equal(Object.isFrozen(config.db), true);
});

test('GET /api/health mengembalikan 200 dengan amplop data tanpa membocorkan detail internal', async () => {
  const config = loadConfig({ ...BASE_TEST_ENV, PORT: '3000' });

  await withTestServer(config, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    const bodyText = await response.text();
    const body = JSON.parse(bodyText);

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(body.data.status, 'ok');
    assert.equal(body.data.service, 'savers-api');
    assert.equal(body.data.environment, 'test');
    assert.equal(typeof body.data.timestamp, 'string');

    assert.equal(bodyText.includes('postgresql://'), false);
    assert.equal(bodyText.includes('dummy_pass'), false);
    assert.equal(bodyText.includes('savers_user'), false);
  });
});

test('Route tidak dikenal mengembalikan 404 dengan amplop error kontrak API', async () => {
  const config = loadConfig({ ...BASE_TEST_ENV, PORT: '3000' });

  await withTestServer(config, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/tidak-tersedia`);
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.deepEqual(body, {
      error: {
        code: 'NOT_FOUND',
        message: 'Endpoint tidak ditemukan.',
      },
    });
  });
});

test('Body JSON rusak mengembalikan 400 INVALID_JSON dengan amplop error kontrak API', async () => {
  const config = loadConfig({ ...BASE_TEST_ENV, PORT: '3000' });

  await withTestServer(config, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"rusak": ',
    });
    const body = await response.json();

    assert.equal(response.status, 400);
    assert.deepEqual(body, {
      error: {
        code: 'INVALID_JSON',
        message: 'Format JSON pada body permintaan tidak valid.',
      },
    });
  });
});
