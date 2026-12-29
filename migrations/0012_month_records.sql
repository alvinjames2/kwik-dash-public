-- Salary and bills as they were in each finished month. plan_settings and plan_expenses only
-- hold today's values; just before one of those changes, the finished months that aren't here yet
-- are written down with the old values (src/month-sql.ts). A month with no row hasn't seen a
-- change since, so today's values are still its own.
CREATE TABLE month_records (
  month      TEXT PRIMARY KEY,
  base_cents INTEGER NOT NULL,
  expenses   TEXT    NOT NULL, -- JSON: [{ name, amount_cents, category, paid_by }]
  saved_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
