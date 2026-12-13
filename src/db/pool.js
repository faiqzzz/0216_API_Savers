import pg from 'pg';

const { Pool } = pg;

/**
 * Membuat instance pg.Pool untuk koneksi PostgreSQL cloud.
 * Tidak mencetak connectionString atau kredensial ke log.
 */
export function createDatabasePool(dbConfig) {
  const pool = new Pool({
    connectionString: dbConfig.url,
    ssl: dbConfig.ssl
      ? { rejectUnauthorized: dbConfig.sslRejectUnauthorized }
      : false,
    max: dbConfig.poolMax,
    connectionTimeoutMillis: dbConfig.connectionTimeoutMs,
    idleTimeoutMillis: dbConfig.idleTimeoutMs,
  });

  pool.on('error', (err) => {
    console.error('[db] Kesalahan koneksi idle pada pool PostgreSQL:', err.code || err.name);
  });

  return pool;
}

/**
 * Helper pemeriksaan konektivitas database ringan (SELECT 1)
 * untuk kebutuhan verifikasi/tahap selanjutnya.
 */
export async function checkDatabaseConnection(pool) {
  const result = await pool.query('SELECT 1 AS ok');
  return result.rows[0]?.ok === 1;
}

export async function closeDatabasePool(pool) {
  if (!pool) {
    return;
  }
  await pool.end();
}
