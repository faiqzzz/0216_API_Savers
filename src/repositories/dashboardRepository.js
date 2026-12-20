/**
 * Read-only ringkasan dashboard yang dibatasi pada pemilik sesi.
 * Periode bulan mengikuti kalender Asia/Jakarta dan nominal tetap string desimal.
 */
export function createDashboardRepository(pool) {
  return {
    async getForUser(userId, { role = 'STANDARD' } = {}) {
      const summaryResult = await pool.query(
        `WITH current_period AS (
           SELECT
             date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta' AS starts_at,
             (date_trunc('month', NOW() AT TIME ZONE 'Asia/Jakarta') + INTERVAL '1 month') AT TIME ZONE 'Asia/Jakarta' AS ends_at,
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS as_of
         )
         SELECT
           p.as_of::text AS as_of,
           EXTRACT(MONTH FROM p.as_of)::int AS period_month,
           EXTRACT(YEAR FROM p.as_of)::int AS period_year,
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
      let budgetSummary = null;

      if (role === 'PRO') {
        const budgetsRes = await pool.query(
          `WITH budget_rows AS (
             SELECT
               mb.id,
               mb.category_id,
               c.name AS category_name,
               c.color_hex AS category_color_hex,
               mb.limit_amount,
               COALESCE(sp.spent_amount, 0.00) AS spent_amount,
               (mb.limit_amount - COALESCE(sp.spent_amount, 0.00)) AS remaining_amount,
               ROUND((COALESCE(sp.spent_amount, 0.00) / mb.limit_amount) * 100, 2)::double precision AS usage_percent,
               CASE
                 WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'critical_percent')::numeric, 100) THEN 'CRITICAL'
                 WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'warning_percent')::numeric, 80) THEN 'WARNING'
                 ELSE 'NORMAL'
               END AS alert_status,
               mb.created_at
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
             WHERE mb.user_id = $1
               AND mb.period_month = $2
               AND mb.period_year = $3
           )
           SELECT
             id,
             category_id,
             category_name,
             category_color_hex,
             limit_amount::numeric(15,2)::text AS limit_amount,
             spent_amount::numeric(15,2)::text AS spent_amount,
             remaining_amount::numeric(15,2)::text AS remaining_amount,
             usage_percent,
             alert_status
           FROM budget_rows
           ORDER BY usage_percent DESC, created_at DESC, id DESC`,
          [userId, summary.period_month, summary.period_year],
        );

        const aggRes = await pool.query(
          `WITH budget_rows AS (
             SELECT
               mb.limit_amount,
               COALESCE(sp.spent_amount, 0.00) AS spent_amount,
               CASE
                 WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'critical_percent')::numeric, 100) THEN 'CRITICAL'
                 WHEN COALESCE(sp.spent_amount, 0.00) * 100 >= mb.limit_amount * COALESCE((mb.alert_rules->>'warning_percent')::numeric, 80) THEN 'WARNING'
                 ELSE 'NORMAL'
               END AS alert_status
             FROM monthly_budgets mb
             LEFT JOIN LATERAL (
               SELECT COALESCE(SUM(t.amount), 0.00) AS spent_amount
               FROM transactions t
               WHERE t.user_id = mb.user_id
                 AND t.type = 'EXPENSE'
                 AND t.category_id = mb.category_id
                 AND t.transaction_date >= make_timestamptz(mb.period_year, mb.period_month, 1, 0, 0, 0, 'Asia/Jakarta')
                 AND t.transaction_date < make_timestamptz(mb.period_year, mb.period_month, 1, 0, 0, 0, 'Asia/Jakarta') + INTERVAL '1 month'
             ) sp ON TRUE
             WHERE mb.user_id = $1
               AND mb.period_month = $2
               AND mb.period_year = $3
           )
           SELECT
             COUNT(*)::int AS budget_count,
             COALESCE(SUM(limit_amount), 0.00)::numeric(15,2)::text AS total_limit,
             COALESCE(SUM(spent_amount), 0.00)::numeric(15,2)::text AS total_spent,
             (COALESCE(SUM(limit_amount), 0.00) - COALESCE(SUM(spent_amount), 0.00))::numeric(15,2)::text AS total_remaining,
             CASE
               WHEN COALESCE(SUM(limit_amount), 0.00) > 0
                 THEN ROUND((COALESCE(SUM(spent_amount), 0.00) / SUM(limit_amount)) * 100, 2)::double precision
               ELSE 0::double precision
             END AS usage_percent,
             COUNT(*) FILTER (WHERE alert_status = 'WARNING')::int AS warning_count,
             COUNT(*) FILTER (WHERE alert_status = 'CRITICAL')::int AS critical_count
           FROM budget_rows`,
          [userId, summary.period_month, summary.period_year],
        );

        const agg = aggRes.rows[0];
        budgetSummary = {
          period_month: summary.period_month,
          period_year: summary.period_year,
          budget_count: agg.budget_count,
          total_limit: agg.total_limit,
          total_spent: agg.total_spent,
          total_remaining: agg.total_remaining,
          usage_percent: agg.usage_percent,
          warning_count: agg.warning_count,
          critical_count: agg.critical_count,
          items: budgetsRes.rows.slice(0, 5),
        };
      }

      return {
        as_of: summary.as_of,
        timezone: 'Asia/Jakarta',
        savings_total: summary.savings_total,
        monthly_deposit_total: summary.monthly_deposit_total,
        monthly_income_total: summary.monthly_income_total,
        monthly_expense_total: summary.monthly_expense_total,
        monthly_net_cash_flow: summary.monthly_net_cash_flow,
        priority_target: targetResult.rows[0] || null,
        budget_summary: budgetSummary,
      };
    },
  };
}
