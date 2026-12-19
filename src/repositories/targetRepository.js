import { AppError } from '../utils/appError.js';

function toCents(decimalText) {
  const [whole, fraction = ''] = String(decimalText).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
}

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

    async updateForUser(userId, targetId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const userResult = await client.query(
          'SELECT id, role FROM users WHERE id = $1 AND is_active = TRUE FOR UPDATE',
          [userId],
        );
        const user = userResult.rows[0];
        if (!user) {
          throw new AppError(401, 'AUTHENTICATION_FAILED', 'Akun tidak aktif atau sesi tidak valid.');
        }

        const existingResult = await client.query(
          `SELECT id, user_id, current_amount::text AS current_amount, deadline::text AS deadline, status
           FROM saving_targets WHERE id = $1 FOR UPDATE`,
          [targetId],
        );
        const existing = existingResult.rows[0];
        if (!existing) {
          throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
        }

        const category = await client.query(
          `SELECT id FROM categories WHERE id = $1 AND type = 'SAVING' AND (user_id IS NULL OR user_id = $2)`,
          [input.categoryId, userId],
        );
        if (!category.rowCount) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Kategori tabungan tidak tersedia untuk akun ini.', {
            category_id: 'Pilih kategori tabungan yang tersedia.',
          });
        }

        if (input.deadline !== existing.deadline) {
          const dateCheck = await client.query(
            `SELECT $1::date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS valid`,
            [input.deadline],
          );
          if (!dateCheck.rows[0].valid) {
            throw new AppError(422, 'VALIDATION_ERROR', 'Tenggat tidak boleh sebelum tanggal hari ini.', {
              deadline: 'Pilih hari ini atau tanggal berikutnya.',
            });
          }
        }

        const currentCents = toCents(existing.current_amount);
        const newTargetCents = toCents(input.targetAmount);
        const requestedStatus = input.status ?? existing.status;

        if (input.status === 'COMPLETED' && existing.status !== 'COMPLETED' && currentCents < newTargetCents) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Status target tidak valid.', {
            status: 'Status COMPLETED ditentukan otomatis saat saldo mencapai target.',
          });
        }

        let nextStatus;
        if (currentCents >= newTargetCents) {
          // FR-TGT-6: saldo mencapai/melebihi target_amount -> COMPLETED deterministik.
          nextStatus = 'COMPLETED';
        } else if (existing.status === 'COMPLETED' && input.status !== 'ACTIVE') {
          // FR-TGT-6: target COMPLETED yang target_amount-nya dinaikkan -> PAUSED (bukan auto-ACTIVE).
          nextStatus = 'PAUSED';
        } else {
          nextStatus = requestedStatus === 'COMPLETED' ? 'PAUSED' : requestedStatus;
        }

        if (existing.status !== 'ACTIVE' && nextStatus === 'ACTIVE' && user.role === 'STANDARD') {
          const active = await client.query(
            `SELECT COUNT(*)::int AS count FROM saving_targets WHERE user_id = $1 AND status = 'ACTIVE'`,
            [userId],
          );
          if (active.rows[0].count >= 3) {
            throw new AppError(
              403,
              'ACTIVE_TARGET_LIMIT_REACHED',
              'Paket STANDARD maksimal memiliki 3 target aktif. Jeda target aktif atau gunakan paket PRO.',
            );
          }
        }

        await client.query(
          `UPDATE saving_targets
           SET category_id = $1, title = $2, target_amount = $3::numeric,
               deadline = $4::date, status = $5, custom_fields = $6::jsonb
           WHERE id = $7 AND user_id = $8`,
          [
            input.categoryId,
            input.title,
            input.targetAmount,
            input.deadline,
            nextStatus,
            JSON.stringify(input.customFields),
            targetId,
            userId,
          ],
        );

        await client.query('COMMIT');
        return this.getForUser(userId, targetId);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteForUser(userId, targetId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const existingResult = await client.query(
          'SELECT id, user_id FROM saving_targets WHERE id = $1 FOR UPDATE',
          [targetId],
        );
        const existing = existingResult.rows[0];
        if (!existing) {
          throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
        }

        const depositCheck = await client.query(
          `SELECT 1 FROM transactions WHERE target_id = $1 AND user_id = $2 AND type = 'DEPOSIT' LIMIT 1`,
          [targetId, userId],
        );
        if (depositCheck.rowCount > 0) {
          throw new AppError(
            409,
            'TARGET_HAS_DEPOSITS',
            'Target tabungan tidak dapat dihapus karena sudah memiliki riwayat transaksi setoran.',
          );
        }

        await client.query(
          'DELETE FROM saving_targets WHERE id = $1 AND user_id = $2',
          [targetId, userId],
        );

        await client.query('COMMIT');
        return { id: targetId, deleted: true };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23503') {
          throw new AppError(
            409,
            'TARGET_HAS_DEPOSITS',
            'Target tabungan tidak dapat dihapus karena sudah memiliki riwayat transaksi setoran.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
