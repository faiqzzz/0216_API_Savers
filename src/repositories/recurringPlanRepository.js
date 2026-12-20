import { AppError } from '../utils/appError.js';

const PLAN_SELECT = `
  SELECT rp.id, rp.user_id, rp.target_id,
         st.title AS target_title, st.status AS target_status, st.category_id AS target_category_id,
         rp.title, rp.amount::text AS amount, rp.frequency,
         rp.next_run_date::text AS next_run_date, rp.is_active,
         rp.schedule_config, rp.created_at
  FROM recurring_plans rp
  JOIN saving_targets st ON st.id = rp.target_id
`;

async function assertOwnedTarget(client, userId, targetId) {
  const res = await client.query(
    'SELECT id, user_id, status FROM saving_targets WHERE id = $1 FOR UPDATE',
    [targetId],
  );
  const target = res.rows[0];
  if (!target) {
    throw new AppError(404, 'TARGET_NOT_FOUND', 'Target tabungan tidak ditemukan.');
  }
  if (target.user_id !== userId) {
    throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke target tabungan ini.');
  }
  return target;
}

async function assertDateNotPastJakarta(client, isoDate) {
  const check = await client.query(
    `SELECT $1::date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS valid`,
    [isoDate],
  );
  if (!check.rows[0].valid) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal jadwal berikutnya tidak boleh sebelum hari ini.', {
      next_run_date: 'Pilih hari ini atau tanggal berikutnya (Asia/Jakarta).',
    });
  }
}

export function createRecurringPlanRepository(pool) {
  return {
    async listForUser({ userId, q, frequency, isActive, limit, offset }) {
      const values = [userId];
      const predicates = ['rp.user_id = $1'];
      if (q) {
        values.push(`%${q}%`);
        predicates.push(`rp.title ILIKE $${values.length}`);
      }
      if (frequency) {
        values.push(frequency);
        predicates.push(`rp.frequency = $${values.length}`);
      }
      if (isActive !== undefined) {
        values.push(isActive);
        predicates.push(`rp.is_active = $${values.length}`);
      }
      const where = predicates.join(' AND ');
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS total_count FROM recurring_plans rp WHERE ${where}`,
        values,
      );
      values.push(limit, offset);
      const listRes = await pool.query(
        `${PLAN_SELECT}
         WHERE ${where}
         ORDER BY rp.created_at DESC, rp.id DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );
      return { items: listRes.rows, totalCount: countRes.rows[0].total_count };
    },

    async getForUser(userId, planId) {
      const res = await pool.query(
        `${PLAN_SELECT} WHERE rp.user_id = $1 AND rp.id = $2`,
        [userId, planId],
      );
      return res.rows[0] || null;
    },

    async existsById(planId) {
      const res = await pool.query('SELECT 1 FROM recurring_plans WHERE id = $1', [planId]);
      return res.rowCount > 0;
    },

    async createForUser(userId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await assertDateNotPastJakarta(client, input.nextRunDate);
        await assertOwnedTarget(client, userId, input.targetId);

        const inserted = await client.query(
          `INSERT INTO recurring_plans
             (user_id, target_id, title, amount, frequency, next_run_date, is_active, schedule_config)
           VALUES ($1, $2, $3, $4::numeric, $5, $6::date, $7, $8::jsonb)
           RETURNING id`,
          [
            userId,
            input.targetId,
            input.title,
            input.amount,
            input.frequency,
            input.nextRunDate,
            input.isActive,
            JSON.stringify(input.scheduleConfig),
          ],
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

    async updateForUser(userId, planId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id, is_active FROM recurring_plans WHERE id = $1 FOR UPDATE',
          [planId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana setoran berkala tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke rencana setoran berkala ini.');
        }

        await assertDateNotPastJakarta(client, input.nextRunDate);
        await assertOwnedTarget(client, userId, input.targetId);

        const nextIsActive = input.isActive !== undefined ? input.isActive : existing.is_active;

        await client.query(
          `UPDATE recurring_plans
           SET target_id = $1, title = $2, amount = $3::numeric, frequency = $4,
               next_run_date = $5::date, is_active = $6, schedule_config = $7::jsonb
           WHERE id = $8 AND user_id = $9`,
          [
            input.targetId,
            input.title,
            input.amount,
            input.frequency,
            input.nextRunDate,
            nextIsActive,
            JSON.stringify(input.scheduleConfig),
            planId,
            userId,
          ],
        );

        await client.query('COMMIT');
        return this.getForUser(userId, planId);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteForUser(userId, planId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id FROM recurring_plans WHERE id = $1 FOR UPDATE',
          [planId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'RECURRING_PLAN_NOT_FOUND', 'Rencana setoran berkala tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke rencana setoran berkala ini.');
        }

        await client.query('DELETE FROM recurring_plans WHERE id = $1 AND user_id = $2', [planId, userId]);
        await client.query('COMMIT');
        return { id: planId, deleted: true };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
