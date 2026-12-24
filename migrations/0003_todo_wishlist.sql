-- To-do tab becomes a to-do list + wishlist.
--   kind:       'task' (something to do) or 'wish' (something to buy)
--   cost_cents: this item's own cost/price, integer cents, optional
--   url:        optional link (shop page, reference)
--   parent_id:  makes the row a sub-item of another row. A parent's total is
--               its own cost plus the totals of all of its sub-items.
ALTER TABLE todos ADD COLUMN kind TEXT NOT NULL DEFAULT 'task' CHECK (kind IN ('task', 'wish'));
ALTER TABLE todos ADD COLUMN cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0);
ALTER TABLE todos ADD COLUMN url TEXT;
ALTER TABLE todos ADD COLUMN parent_id INTEGER REFERENCES todos (id) ON DELETE CASCADE;

CREATE INDEX idx_todos_parent ON todos (parent_id);
