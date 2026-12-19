import { AppError } from '../utils/appError.js';

const CATEGORY_SELECT = `
  SELECT c.id, c.user_id, c.name, c.type, c.icon, c.color_hex, c.metadata, c.created_at
  FROM categories c
`;

async function isCategoryReferenced(client, categoryId) {
  const ref = await client.query(
    `SELECT
       EXISTS(SELECT 1 FROM saving_targets WHERE category_id = $1)
       OR EXISTS(SELECT 1 FROM transactions WHERE category_id = $1)
       OR EXISTS(SELECT 1 FROM monthly_budgets WHERE category_id = $1) AS in_use`,
    [categoryId],
  );
  return Boolean(ref.rows[0]?.in_use);
}

/** Repository CRUDS kategori bawaan (read-only) dan kategori pribadi milik akun aktif. */
export function createCategoryRepository(pool) {
  return {
    async listForUser({ userId, q, type, limit, offset }) {
      const values = [userId];
      const predicates = ['(c.user_id IS NULL OR c.user_id = $1)'];
      if (q) {
        values.push(`%${q}%`);
        predicates.push(`c.name ILIKE $${values.length}`);
      }
      if (type) {
        values.push(type);
        predicates.push(`c.type = $${values.length}`);
      }
      const where = predicates.join(' AND ');
      const count = await pool.query(`SELECT COUNT(*)::int AS total_count FROM categories c WHERE ${where}`, values);
      values.push(limit, offset);
      const result = await pool.query(
        `${CATEGORY_SELECT} WHERE ${where}
         ORDER BY c.user_id NULLS FIRST, c.name ASC, c.id ASC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { items: result.rows, totalCount: count.rows[0].total_count };
    },

    async getForUser(userId, categoryId) {
      const result = await pool.query(
        `${CATEGORY_SELECT} WHERE c.id = $1 AND (c.user_id IS NULL OR c.user_id = $2)`,
        [categoryId, userId],
      );
      return result.rows[0] || null;
    },

    async existsById(categoryId) {
      const result = await pool.query('SELECT 1 FROM categories WHERE id = $1', [categoryId]);
      return result.rowCount > 0;
    },

    async createForUser(userId, input) {
      const inserted = await pool.query(
        `INSERT INTO categories (user_id, name, type, icon, color_hex, metadata)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, user_id, name, type, icon, color_hex, metadata, created_at`,
        [userId, input.name, input.type, input.icon, input.colorHex, JSON.stringify(input.metadata)],
      );
      return inserted.rows[0];
    },

    async updateForUser(userId, categoryId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id, type FROM categories WHERE id = $1 FOR UPDATE',
          [categoryId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
        }
        if (existing.user_id === null) {
          throw new AppError(403, 'DEFAULT_CATEGORY_READONLY', 'Kategori bawaan sistem bersifat baca-saja dan tidak dapat diubah.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk mengubah kategori ini.');
        }

        if (existing.type !== input.type) {
          const inUse = await isCategoryReferenced(client, categoryId);
          if (inUse) {
            throw new AppError(
              409,
              'CATEGORY_IN_USE',
              'Tipe kategori tidak dapat diubah karena sudah digunakan pada target, transaksi, atau anggaran.',
            );
          }
        }

        const updated = await client.query(
          `UPDATE categories
           SET name = $1, type = $2, icon = $3, color_hex = $4, metadata = $5::jsonb
           WHERE id = $6 AND user_id = $7
           RETURNING id, user_id, name, type, icon, color_hex, metadata, created_at`,
          [input.name, input.type, input.icon, input.colorHex, JSON.stringify(input.metadata), categoryId, userId],
        );

        await client.query('COMMIT');
        return updated.rows[0];
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteForUser(userId, categoryId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id FROM categories WHERE id = $1 FOR UPDATE',
          [categoryId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan.');
        }
        if (existing.user_id === null) {
          throw new AppError(403, 'DEFAULT_CATEGORY_READONLY', 'Kategori bawaan sistem bersifat baca-saja dan tidak dapat dihapus.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk menghapus kategori ini.');
        }

        const inUse = await isCategoryReferenced(client, categoryId);
        if (inUse) {
          throw new AppError(
            409,
            'CATEGORY_IN_USE',
            'Kategori tidak dapat dihapus karena masih digunakan pada target, transaksi, atau anggaran.',
          );
        }

        await client.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [categoryId, userId]);
        await client.query('COMMIT');
        return { id: categoryId, deleted: true };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23503') {
          throw new AppError(
            409,
            'CATEGORY_IN_USE',
            'Kategori tidak dapat dihapus karena masih digunakan pada target, transaksi, atau anggaran.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
