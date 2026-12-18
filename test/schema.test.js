import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('Migrasi 001 mendefinisikan ketujuh tabel SRS, composite FK ownership, dan fungsi rekonsiliasi saldo', () => {
  const sql = fs.readFileSync(
    path.join(ROOT_DIR, 'db/migrations/001_initial_schema.sql'),
    'utf8',
  );

  const requiredTables = [
    'CREATE TABLE IF NOT EXISTS users',
    'CREATE TABLE IF NOT EXISTS refresh_tokens',
    'CREATE TABLE IF NOT EXISTS categories',
    'CREATE TABLE IF NOT EXISTS saving_targets',
    'CREATE TABLE IF NOT EXISTS transactions',
    'CREATE TABLE IF NOT EXISTS recurring_plans',
    'CREATE TABLE IF NOT EXISTS monthly_budgets',
  ];

  for (const statement of requiredTables) {
    assert.ok(sql.includes(statement), `Harus memuat: ${statement}`);
  }

  assert.ok(sql.includes('CONSTRAINT uq_saving_targets_id_user UNIQUE (id, user_id)'));
  assert.ok(
    sql.includes(
      'FOREIGN KEY (target_id, user_id)\n        REFERENCES saving_targets(id, user_id) ON DELETE RESTRICT',
    ),
  );
  assert.ok(
    sql.includes(
      'FOREIGN KEY (target_id, user_id)\n        REFERENCES saving_targets(id, user_id) ON DELETE CASCADE',
    ),
  );
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION reconcile_saving_target_balance'));
});

test('Seed kategori bawaan bersifat idempoten dan memakai user_id NULL untuk 3 tipe kategori', () => {
  const seedSql = fs.readFileSync(
    path.join(ROOT_DIR, 'db/seeds/001_default_categories.sql'),
    'utf8',
  );

  assert.ok(seedSql.includes('ON CONFLICT (id) DO NOTHING'));
  assert.ok(seedSql.includes("'SAVING'"));
  assert.ok(seedSql.includes("'EXPENSE'"));
  assert.ok(seedSql.includes("'INCOME'"));
  assert.ok(seedSql.includes('c0000000-0000-4000-8000-000000000001'));
  assert.ok(seedSql.includes('c0000000-0000-4000-8000-000000000002'));
});
