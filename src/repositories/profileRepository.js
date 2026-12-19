import { AppError } from '../utils/appError.js';

const PROFILE_COLUMNS = 'id, name, email, role, preferences';

export function createProfileRepository(pool) {
  return {
    async getByUserId(userId) {
      const result = await pool.query(
        `SELECT ${PROFILE_COLUMNS} FROM users WHERE id = $1 AND is_active = TRUE`,
        [userId],
      );
      return result.rows[0] || null;
    },

    async updateByUserId(userId, { hasName, name, hasPreferences, preferences }) {
      const updates = [];
      const values = [];

      if (hasName) {
        values.push(name);
        updates.push(`name = $${values.length}`);
      }
      if (hasPreferences) {
        values.push(JSON.stringify(preferences));
        updates.push(`preferences = $${values.length}::jsonb`);
      }

      values.push(userId);
      const result = await pool.query(
        `UPDATE users
         SET ${updates.join(', ')}
         WHERE id = $${values.length} AND is_active = TRUE
         RETURNING ${PROFILE_COLUMNS}`,
        values,
      );

      if (!result.rows[0]) {
        throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
      }
      return result.rows[0];
    },
  };
}
