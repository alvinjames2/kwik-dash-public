-- Budget › Purchases: money spent out of the Buffer (remainder) account.
-- Two sources: wishlist items ticked off on the To-do page (todo_id set, kept in sync
-- by the API) and purchases typed in by hand (todo_id NULL).
-- Every purchase with from_buffer = 1 is taken off the Buffer balance.
CREATE TABLE purchases (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT    NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  date         TEXT    NOT NULL,
  todo_id      INTEGER UNIQUE REFERENCES todos (id) ON DELETE SET NULL,
  from_buffer  INTEGER NOT NULL DEFAULT 1 CHECK (from_buffer IN (0, 1)),
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_purchases_date ON purchases (date);

-- Wishlist items already ticked off before this table existed.
-- A ticked parent with no price of its own is skipped: its sub-items carry the cost.
INSERT INTO purchases (todo_id, name, amount_cents, date)
SELECT t.id, t.title, COALESCE(t.cost_cents, 0), date(COALESCE(t.completed_at, t.created_at), '-4 hours')
FROM todos t
WHERE t.kind = 'wish' AND t.done = 1
  AND (t.cost_cents IS NOT NULL OR NOT EXISTS (SELECT 1 FROM todos k WHERE k.parent_id = t.id));
