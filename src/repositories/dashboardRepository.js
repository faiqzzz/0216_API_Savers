/**
 * Read-only ringkasan dashboard yang dibatasi pada pemilik sesi.
 * Periode bulan mengikuti kalender Asia/Jakarta dan nominal tetap string desimal.
 */
export function createDashboardRepository(pool) {
  return {
    async getForUser(userId) {
      const summaryResult = await pool.query(
        `WITH current_period AS (
           SELECT
             date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta' AS starts_at,
             (date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta') + INTERVAL '1 month') AT TIME ZONE 'Asia/Jakarta' AS ends_at,
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS as_of
         )
         SELECT
           p.as_of::text AS as_of,
           COALESCE((SELECT SUM(st.current_amount) FROM saving_targets st WHERE st.user_id = $1), 0)::text AS savings_total,
           COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'DEPOSIT'), 0)::text AS monthly_deposit_total,
           COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'INCOME'), 0)::text AS monthly_income_total,
           COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'EXPENSE'), 0)::text AS monthly_expense_total,
           (COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'INCOME'), 0)
             - COALESCE(SUM(t.amount) FILTER (WHERE t.type = 'EXPENSE'), 0))::text AS monthly_net_cash_flow
         FROM current_period p
         LEFT JOIN transactions t
           ON t.user_id = $1
          AND t.transaction_date >= p.starts_at
          AND t.transaction_date < p.ends_at
         GROUP BY p.as_of`,
        [userId],
      );

      const targetResult = await pool.query(
        `SELECT
           id,
           title,
           current_amount::text AS current_amount,
           target_amount::text AS target_amount,
           LEAST(100::numeric, current_amount / target_amount * 100)::double precision AS progress_percentage,
           deadline::text AS deadline,
           status
         FROM saving_targets
         WHERE user_id = $1 AND status = 'ACTIVE'
         ORDER BY deadline ASC, created_at ASC, id ASC
         LIMIT 1`,
        [userId],
      );

      const summary = summaryResult.rows[0];
      return {
        as_of: summary.as_of,
        timezone: 'Asia/Jakarta',
        savings_total: summary.savings_total,
        monthly_deposit_total: summary.monthly_deposit_total,
        monthly_income_total: summary.monthly_income_total,
        monthly_expense_total: summary.monthly_expense_total,
        monthly_net_cash_flow: summary.monthly_net_cash_flow,
        priority_target: targetResult.rows[0] || null,
      };
    },
  };
}
