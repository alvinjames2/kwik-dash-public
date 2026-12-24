-- Unticking a bought wishlist item used to delete its purchase, losing the price actually paid,
-- the date and the "don't deduct" mark. Now the row is kept and hidden instead:
--   reverted_at NULL = a real purchase; set = the item was ticked back open (not counted anywhere).
-- Ticking the item again brings the same row back.
ALTER TABLE purchases ADD COLUMN reverted_at TEXT;
