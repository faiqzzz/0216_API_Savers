import { AppError } from '../utils/appError.js';

const BUDGET_SELECT = `
  SELECT
    mb.id,
    mb.user_id,
    mb.category_id,
    c.name AS category_name,
    c.color_hex AS category_color_hex,
    mb.period_month,
    mb.period_year,
    mb.limit_amount::text AS limit_amount,
    mb.alert_rules,
    mb.created_at,
    COALESCE(sp.spent_amount, 0.00)::numeric(15,2)::text AS spent_amount,
    (mb.limit_amount - COALESCE(sp.spent_amount, 0.00))::numeric(15,2)::text AS remaining_amount,
    ROUND((COALESCE(sp.spent_amount, 0.00) / mb.limit_amount) * 100, 2)::double precision AS usage_percent,
    CASE
      WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'critical_percent')::numeric, 100) THEN 'CRITICAL'
      WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'warning_percent')::numeric, 80) THEN 'WARNING'
      ELSE 'NORMAL'
    END AS alert_status
  FROM monthly_budgets mb
  JOIN categories c ON c.id = mb.category_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(t.amount), 0.00) AS spent_amount
    FROM transactions t
    WHERE t.user_id = mb.user_id
      AND t.type = 'EXPENSE'
      AND t.category_id = mb.category_id
      AND t.transaction_date >= make_timestamptz(mb.period_year, mb.period_month, 1, 0, 0, 0, 'Asia/Jakarta')
      AND t.transaction_date < make_timestamptz(mb.period_year, mb.period_month, 1, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 month'
  ) sp ON TRUE
`;

async function assertExpenseCategoryAccess(client, userId, categoryId) {
  const res = await client.query(
    'SELECT id, user_id, type FROM categories WHERE id = $1',
    [categoryId],
  );
  const category = res.rows[0];
  if (!category) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori pengeluaran tidak ditemukan.');
  }
  if (category.user_id !== null && category.user_id !== userId) {
    throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke kategori ini.');
  }
  if (category.type !== 'EXPENSE') {
    throw new AppError(422, 'VALIDATION_ERROR', 'Anggaran bulanan hanya dapat menggunakan kategori pengeluaran (EXPENSE).', {
      category_id: 'Pilih kategori bertipe EXPENSE.',
    });
  }
  return category;
}

export function createBudgetRepository(pool) {
  return {
    async listForUser({ userId, q, categoryId, periodMonth, periodYear, limit, offset }) {
      const values = [userId];
      const predicates = ['mb.user_id = $1'];
      if (q) {
        values.push(`%${q}%`);
        predicates.push(`c.name ILIKE $${values.length}`);
      }
      if (categoryId) {
        values.push(categoryId);
        predicates.push(`mb.category_id = $${values.length}`);
      }
      if (periodMonth !== undefined) {
        values.push(periodMonth);
        predicates.push(`mb.period_month = $${values.length}`);
      }
      if (periodYear !== undefined) {
        values.push(periodYear);
        predicates.push(`mb.period_year = $${values.length}`);
      }

      const where = predicates.join(' AND ');
      const countRes = await pool.query(
        `SELECT COUNT(*)::int AS total_count
         FROM monthly_budgets mb
         JOIN categories c ON c.id = mb.category_id
         WHERE ${where}`,
        values,
      );

      values.push(limit, offset);
      const listRes = await pool.query(
        `${BUDGET_SELECT}
         WHERE ${where}
         ORDER BY mb.created_at DESC, mb.id DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values,
      );

      return { items: listRes.rows, totalCount: countRes.rows[0].total_count };
    },

    async getForUser(userId, budgetId) {
      const res = await pool.query(
        `${BUDGET_SELECT} WHERE mb.user_id = $1 AND mb.id = $2`,
        [userId, budgetId],
      );
      return res.rows[0] || null;
    },

    async existsById(budgetId) {
      const res = await pool.query('SELECT 1 FROM monthly_budgets WHERE id = $1', [budgetId]);
      return res.rowCount > 0;
    },

    async createForUser(userId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await assertExpenseCategoryAccess(client, userId, input.categoryId);

        const inserted = await client.query(
          `INSERT INTO monthly_budgets
             (user_id, category_id, period_month, period_year, limit_amount, alert_rules)
           VALUES ($1, $2, $3, $4, $5::numeric, $6::jsonb)
           RETURNING id`,
          [
            userId,
            input.categoryId,
            input.periodMonth,
            input.periodYear,
            input.limitAmount,
            JSON.stringify(input.alertRules),
          ],
        );

        await client.query('COMMIT');
        return this.getForUser(userId, inserted.rows[0].id);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505') {
          throw new AppError(
            409,
            'BUDGET_DUPLICATE',
            'Anggaran untuk kategori dan periode bulan/tahun tersebut sudah ada.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async updateForUser(userId, budgetId, input) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id, alert_rules FROM monthly_budgets WHERE id = $1 FOR UPDATE',
          [budgetId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'BUDGET_NOT_FOUND', 'Anggaran bulanan tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke anggaran bulanan ini.');
        }

        await assertExpenseCategoryAccess(client, userId, input.categoryId);

        const nextAlertRules = input.alertRules !== undefined ? input.alertRules : existing.alert_rules;

        await client.query(
          `UPDATE monthly_budgets
           SET category_id = $1, period_month = $2, period_year = $3,
               limit_amount = $4::numeric, alert_rules = $5::jsonb
           WHERE id = $6 AND user_id = $7`,
          [
            input.categoryId,
            input.periodMonth,
            input.periodYear,
            input.limitAmount,
            JSON.stringify(nextAlertRules),
            budgetId,
            userId,
          ],
        );

        await client.query('COMMIT');
        return this.getForUser(userId, budgetId);
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error?.code === '23505') {
          throw new AppError(
            409,
            'BUDGET_DUPLICATE',
            'Anggaran untuk kategori dan periode bulan/tahun tersebut sudah ada.',
          );
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async deleteForUser(userId, budgetId) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT id, user_id FROM monthly_budgets WHERE id = $1 FOR UPDATE',
          [budgetId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new AppError(404, 'BUDGET_NOT_FOUND', 'Anggaran bulanan tidak ditemukan.');
        }
        if (existing.user_id !== userId) {
          throw new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke anggaran bulanan ini.');
        }

        await client.query('DELETE FROM monthly_budgets WHERE id = $1 AND user_id = $2', [budgetId, userId]);
        await client.query('COMMIT');
        return { id: budgetId, deleted: true };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
