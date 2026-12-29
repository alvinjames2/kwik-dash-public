// Keeps finished months as they were, in plain SQL so it can be tested (test/month-records.test.js).

/** Run just before the salary or a bill changes. Writes down every finished month that has no record
 *  yet, with the values about to be replaced. Months start at the first one with a transfer or pay
 *  entered. The month in progress isn't recorded: it follows today's values until it's over.
 *  ?1 = the current month (YYYY-MM). */
export const RECORD_MONTHS_SQL = `
  WITH RECURSIVE
    first(month) AS (
      SELECT MIN(month) FROM (SELECT month FROM savings_transfers UNION ALL SELECT month FROM pay_months)
    ),
    finished(month) AS (
      SELECT strftime('%Y-%m', ?1 || '-01', '-1 month') WHERE (SELECT month FROM first) < ?1
      UNION ALL
      SELECT strftime('%Y-%m', month || '-01', '-1 month') FROM finished
      WHERE month > (SELECT month FROM first)
      LIMIT 120
    )
  INSERT INTO month_records (month, base_cents, expenses)
  SELECT month,
    COALESCE((SELECT value_cents FROM plan_settings WHERE key = 'base_salary'), 0),
    (SELECT json_group_array(json_object('name', name, 'amount_cents', amount_cents, 'category', category, 'paid_by', paid_by))
     FROM (SELECT * FROM plan_expenses ORDER BY sort, id))
  FROM finished WHERE true
  ON CONFLICT (month) DO NOTHING`;

/** The current month at UTC−4. Change the 4 to your own offset, as in src/buffer-sql.ts. */
export const currentMonth = (now = Date.now()) => new Date(now - 4 * 3_600_000).toISOString().slice(0, 7);
