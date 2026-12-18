import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/env.js';
import { createDatabasePool, closeDatabasePool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_SEEDS_DIR = path.resolve(__dirname, '../../db/seeds');

export async function runSeeds(pool, seedsDir = DEFAULT_SEEDS_DIR) {
  const files = fs
    .readdirSync(seedsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const executed = [];

  for (const filename of files) {
    const sql = fs.readFileSync(path.join(seedsDir, filename), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('COMMIT');
      executed.push(filename);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return executed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const config = loadConfig();
  const pool = createDatabasePool(config.db);

  runSeeds(pool)
    .then((executed) => {
      console.log(`[db:seed] Seed idempoten selesai: ${executed.join(', ')}`);
    })
    .catch((error) => {
      console.error('[db:seed] Gagal menjalankan seed:', error.message);
      process.exitCode = 1;
    })
    .finally(() => closeDatabasePool(pool));
}
