import { AppError } from '../utils/appError.js';

const MAX_TRANSACTION_ROWS = 5000;

function splitIsoDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

export function createReportRepository(pool) {
  return {
    async getSummaryForUser({ userId, from, to }) {
      const dateCheck = await pool.query(
        `SELECT $1::date <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS valid`,
        [to],
      );
      if (!dateCheck.rows[0]?.valid) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Tanggal selesai tidak boleh melebihi hari ini (Asia/Jakarta).', {
          to: 'Tanggal selesai tidak boleh melebihi tanggal hari ini (Asia/Jakarta).',
        });
      }

      const f = splitIsoDate(from);
      const t = splitIsoDate(to);

      const countRes = await pool.query(
        `WITH bounds AS (
           SELECT
             make_timestamptz($2, $3, $4, 0, 0, 0, 'Asia/Jakarta') AS starts_at,
             make_timestamptz($5, $6, $7, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 day' AS ends_at
         )
         SELECT COUNT(*)::int AS row_count
         FROM transactions tr, bounds b
         WHERE tr.user_id = $1
           AND tr.transaction_date >= b.starts_at
           AND tr.transaction_date < b.ends_at`,
        [userId, f.y, f.m, f.d, t.y, t.m, t.d],
      );

      if ((countRes.rows[0]?.row_count || 0) > MAX_TRANSACTION_ROWS) {
        throw new AppError(
          422,
          'REPORT_ROW_LIMIT_EXCEEDED',
          'Jumlah transaksi pada rentang ini melebihi batas maksimal 5.000 baris. Persempit rentang tanggal.',
        );
      }

      const summaryRes = await pool.query(
        `WITH bounds AS (
           SELECT
             make_timestamptz($2, $3, $4, 0, 0, 0, 'Asia/Jakarta') AS starts_at,
             make_timestamptz($5, $6, $7, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 day' AS ends_at
         )
         SELECT
           COALESCE(SUM(tr.amount) FILTER (WHERE tr.type = 'INCOME'), 0.00)::numeric(15,2)::text AS income_total,
           COALESCE(SUM(tr.amount) FILTER (WHERE tr.type = 'EXPENSE'), 0.00)::numeric(15,2)::text AS expense_total,
           (COALESCE(SUM(tr.amount) FILTER (WHERE tr.type = 'INCOME'), 0.00)
             - COALESCE(SUM(tr.amount) FILTER (WHERE tr.type = 'EXPENSE'), 0.00))::numeric(15,2)::text AS net_cash_flow,
           COALESCE(SUM(tr.amount) FILTER (WHERE tr.type = 'DEPOSIT'), 0.00)::numeric(15,2)::text AS deposit_total
         FROM bounds b
         LEFT JOIN transactions tr
           ON tr.user_id = $1
          AND tr.transaction_date >= b.starts_at
          AND tr.transaction_date < b.ends_at`,
        [userId, f.y, f.m, f.d, t.y, t.m, t.d],
      );

      const txRes = await pool.query(
        `WITH bounds AS (
           SELECT
             make_timestamptz($2, $3, $4, 0, 0, 0, 'Asia/Jakarta') AS starts_at,
             make_timestamptz($5, $6, $7, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 day' AS ends_at
         )
         SELECT
           tr.id,
           tr.type,
           tr.amount::numeric(15,2)::text AS amount,
           tr.category_id,
           c.name AS category_name,
           tr.target_id,
           st.title AS target_title,
           tr.note,
           tr.transaction_date,
           tr.created_at
         FROM transactions tr
         JOIN categories c ON c.id = tr.category_id
         LEFT JOIN saving_targets st ON st.id = tr.target_id
         CROSS JOIN bounds b
         WHERE tr.user_id = $1
           AND tr.transaction_date >= b.starts_at
           AND tr.transaction_date < b.ends_at
         ORDER BY tr.transaction_date DESC, tr.id DESC`,
        [userId, f.y, f.m, f.d, t.y, t.m, t.d],
      );

      const targetRes = await pool.query(
        `WITH bounds AS (
           SELECT make_timestamptz($2, $3, $4, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 day' AS ends_at
         )
         SELECT
           st.id AS target_id,
           st.title,
           COALESCE(
             SUM(tr.amount) FILTER (WHERE tr.type = 'DEPOSIT' AND tr.transaction_date < b.ends_at),
             0.00
           )::numeric(15,2)::text AS balance,
           st.target_amount::numeric(15,2)::text AS target_amount,
           st.status
         FROM saving_targets st
         CROSS JOIN bounds b
         LEFT JOIN transactions tr
           ON tr.user_id = st.user_id
          AND tr.target_id = st.id
         WHERE st.user_id = $1
         GROUP BY st.id, st.title, st.target_amount, st.status, st.created_at
         ORDER BY st.created_at ASC, st.id ASC`,
        [userId, t.y, t.m, t.d],
      );

      const summary = summaryRes.rows[0] || {
        income_total: '0.00',
        expense_total: '0.00',
        net_cash_flow: '0.00',
        deposit_total: '0.00',
      };

      return {
        from,
        to,
        timezone: 'Asia/Jakarta',
        summary,
        transactions: txRes.rows,
        target_balances_as_of_to: targetRes.rows,
      };
    },
  };
}
