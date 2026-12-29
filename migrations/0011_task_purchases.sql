-- Ticking off a to-do with a price now counts as a purchase from the Buffer, like a wish does.
-- To-dos ticked off before this keep out of it: not_charged = 1 stops them all being taken off
-- the Buffer at once. Ticking one back open clears the mark (src/buffer-sql.ts).
ALTER TABLE todos ADD COLUMN not_charged INTEGER NOT NULL DEFAULT 0 CHECK (not_charged IN (0, 1));
UPDATE todos SET not_charged = 1 WHERE kind = 'task' AND done = 1;
