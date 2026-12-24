-- Money is stored as integer cents to avoid floating point errors.
-- Dates are ISO strings: 'YYYY-MM-DD'. Months are 'YYYY-MM'.

CREATE TABLE todos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT    NOT NULL,
  notes        TEXT,
  due_date     TEXT,
  priority     INTEGER NOT NULL DEFAULT 2 CHECK (priority IN (1, 2, 3)), -- 1 high, 2 normal, 3 low
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);
-- Open-task list and "done" history both use this index, so reads stay small.
CREATE INDEX idx_todos_done_due ON todos (done, due_date);
CREATE INDEX idx_todos_done_completed ON todos (done, completed_at);

CREATE TABLE categories (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name     TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  kind     TEXT    NOT NULL CHECK (kind IN ('income', 'expense')),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
);

-- One planned amount per category per month.
CREATE TABLE budgets (
  category_id  INTEGER NOT NULL REFERENCES categories (id),
  month        TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  PRIMARY KEY (category_id, month)
);
CREATE INDEX idx_budgets_month ON budgets (month);

CREATE TABLE transactions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  date         TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  category_id  INTEGER NOT NULL REFERENCES categories (id),
  note         TEXT,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
-- Month views filter by date range, so this index keeps row reads to one month.
CREATE INDEX idx_tx_date ON transactions (date);
CREATE INDEX idx_tx_cat_date ON transactions (category_id, date);
