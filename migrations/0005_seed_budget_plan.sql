-- SAMPLE DATA: every figure here is made up, so the app has something to show on first run.
-- Change or remove all of it in the app, or edit this file before your first deploy.
-- Amounts are integer cents (25000000 = 250,000).
INSERT INTO plan_settings (key, value_cents) VALUES
  ('base_salary',   25000000),
  ('buffer_min',    10000000),
  ('buffer_actual', NULL);

INSERT INTO plan_expenses (name, amount_cents, category, paid_by, sort) VALUES
  ('Rent',            8000000, 'Home',         'digital', 1),
  ('Groceries',       4000000, 'Food',         'cash',    2),
  ('Transport',       1500000, 'Transport',    'cash',    3),
  ('Internet',        1000000, 'Utilities',    'digital', 4),
  ('Streaming',        500000, 'Subscription', 'digital', 5);

INSERT INTO savings_accounts (name, is_remainder, regular_cents, extra_split_bp, goal_cents, goal_months, stretch_months, notes, sort) VALUES
  ('Savings',   0, 0, 4000, 100000000, NULL, NULL, 'Long-term savings', 1),
  ('Emergency', 0, 0, 2000, NULL,      1,    6,    NULL, 2),
  ('Buffer',    1, 0, 4000, 30000000,  NULL, NULL, 'Short-term money. Purchases come out of this one', 3);

INSERT INTO pay_months (month, total_pay_cents) VALUES (strftime('%Y-%m', 'now'), 27000000);

-- Two sample months of transfers: last month and this one.
INSERT INTO savings_transfers (month, account_id, amount_cents)
SELECT strftime('%Y-%m', 'now', 'start of month', '-1 day'), id, CASE name WHEN 'Savings' THEN 4000000 WHEN 'Emergency' THEN 2000000 ELSE 12000000 END
FROM savings_accounts;
INSERT INTO savings_transfers (month, account_id, amount_cents)
SELECT strftime('%Y-%m', 'now'), id, CASE name WHEN 'Savings' THEN 4800000 WHEN 'Emergency' THEN 2400000 ELSE 4800000 END
FROM savings_accounts;
