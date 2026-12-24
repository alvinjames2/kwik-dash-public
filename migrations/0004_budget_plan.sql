-- Monthly plan: salary, expenses, savings accounts and transfers.
-- Money is integer cents. Percentages are basis points (6000 = 60%).

-- Single values: base_salary, buffer_min, buffer_actual.
CREATE TABLE plan_settings (
  key         TEXT PRIMARY KEY,
  value_cents INTEGER
);

-- The fixed monthly expenses ("Budget" tab). paid_by decides cash withdrawal vs digital.
CREATE TABLE plan_expenses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  category     TEXT,
  paid_by      TEXT    NOT NULL DEFAULT 'digital' CHECK (paid_by IN ('cash', 'digital')),
  sort         INTEGER NOT NULL DEFAULT 0
);

-- Savings accounts ("Savings Plan" + "Extra Income" tabs).
-- is_remainder: this account gets whatever is left of the base excess after the
-- other accounts' regular transfers (the Buffer). Only one may be set.
-- Goal is either a fixed amount (goal_cents) or a multiple of monthly expenses
-- (goal_months); stretch_months is a second, bigger milestone.
CREATE TABLE savings_accounts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  is_remainder   INTEGER NOT NULL DEFAULT 0 CHECK (is_remainder IN (0, 1)),
  regular_cents  INTEGER NOT NULL DEFAULT 0 CHECK (regular_cents >= 0),
  extra_split_bp INTEGER NOT NULL DEFAULT 0 CHECK (extra_split_bp BETWEEN 0 AND 10000),
  goal_cents     INTEGER CHECK (goal_cents IS NULL OR goal_cents > 0),
  goal_months    INTEGER CHECK (goal_months IS NULL OR goal_months > 0),
  stretch_months INTEGER CHECK (stretch_months IS NULL OR stretch_months > 0),
  notes          TEXT,
  sort           INTEGER NOT NULL DEFAULT 0,
  archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);
CREATE UNIQUE INDEX idx_savings_one_remainder ON savings_accounts (is_remainder) WHERE is_remainder = 1;

-- What you were actually paid in a month (blank = base salary, no extra).
CREATE TABLE pay_months (
  month           TEXT PRIMARY KEY,
  total_pay_cents INTEGER CHECK (total_pay_cents IS NULL OR total_pay_cents >= 0),
  note            TEXT
);

-- "Transfer Log": what you actually moved into each account each month.
CREATE TABLE savings_transfers (
  month        TEXT    NOT NULL,
  account_id   INTEGER NOT NULL REFERENCES savings_accounts (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  PRIMARY KEY (month, account_id)
);
