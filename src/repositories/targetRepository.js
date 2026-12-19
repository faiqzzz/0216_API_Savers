import { AppError } from '../utils/appError.js';

const TARGET_SELECT = `
  SELECT st.id, st.user_id, st.category_id, c.name AS category_name,
         st.title, st.target_amount::text AS target_amount,
         st.current_amount::text AS current_amount,
         GREATEST(0::numeric, st.target_amount - st.current_amount)::text AS remaining_amount,
         LEAST(100::numeric, st.current_amount / st.target_amount * 100)::double precision AS progress_percentage,
         st.deadline::text AS deadline, st.status, st.custom_fields, st.created_at
  FROM saving_targets st JOIN categories c ON c.id = st.category_id
`;

export function createTargetRepository(pool) {
  return {
    async listForUser({ userId, q, status, categoryId, limit, offset }) {
      const values = [userId];
      const predicates = ['st.user_id = $1'];
      if (q) { values.push(`%${q}%`); predicates.push(`st.title ILIKE $${values.length}`); }
      if (status) { values.push(status); predicates.push(`st.status = $${values.length}`); }
      if (categoryId) { values.push(categoryId); predicates.push(`st.category_id = $${values.length}`); }
      const where = predicates.join(' AND ');
      const count = await pool.query(`SELECT COUNT(*)::int AS total_count FROM saving_targets st WHERE ${where}`, values);
      values.push(limit, offset);
      const result = await pool.query(
        `${TARGET_SELECT} WHERE ${where} ORDER BY st.created_at DESC, st.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { items: result.rows, totalCount: count.rows[0].total_count };
    },

    async getForUser(userId, targetId) {
      const result = await pool.query(`${TARGET_SELECT} WHERE st.user_id = $1 AND st.id = $2`, [userId, targetId]);
      return result.rows[0] || null;
    },

    async existsById(targetId) {
      const result = await pool.query('SELECT 1 FROM saving_targets WHERE id = $1', [targetId]);
      return result.rowCount > 0;
    },

    async createForUser(userId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const userResult = await client.query(
          'SELECT id, role FROM users WHERE id = $1 AND is_active = TRUE FOR UPDATE', [userId],
        );
        const user = userResult.rows[0];
        if (!user) throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');

        const category = await client.query(
          `SELECT id FROM categories WHERE id = $1 AND type = 'SAVING' AND (user_id IS NULL OR user_id = $2)`,
          [input.categoryId, userId],
        );
        if (!category.rowCount) throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tabungan tidak tersedia untuk akun ini.', { category_id: 'Pilih kategori tabungan yang tersedia.' });

        const dateCheck = await client.query(
          `SELECT $1::date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS valid`, [input.deadline],
        );
        if (!dateCheck.rows[0].valid) throw new AppError(422, 'VALIDATION_ERROR', 'Tenggat tidak boleh sebelum tanggal hari ini.', { deadline: 'Pilih hari ini atau tanggal berikutnya.' });

        if (user.role === 'STANDARD') {
          const active = await client.query(
            `SELECT COUNT(*)::int AS count FROM saving_targets WHERE user_id = $1 AND status = 'ACTIVE'`, [userId],
          );
          if (active.rows[0].count >= 3) {
            throw new AppError(403, 'ACTIVE_TARGET_LIMIT_REACHED', 'Paket STANDARD maksimal memiliki 3 target aktif. Jeda target aktif atau gunakan paket PRO.');
          }
        }

        const inserted = await client.query(
          `INSERT INTO saving_targets (user_id, category_id, title, target_amount, deadline, custom_fields)
           VALUES ($1, $2, $3, $4::numeric, $5::date, $6::jsonb) RETURNING id`,
          [userId, input.categoryId, input.title, input.targetAmount, input.deadline, JSON.stringify(input.customFields)],
        );
        await client.query('COMMIT');
        return this.getForUser(userId, inserted.rows[0].id);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
