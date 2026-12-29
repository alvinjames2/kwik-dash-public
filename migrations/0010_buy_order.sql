-- Which wishlist item to buy first within its priority: 1 = first, NULL = not ordered yet.
-- Ticked items keep their number, so there can be gaps; the app shows positions, not this number.
ALTER TABLE todos ADD COLUMN buy_order INTEGER;
