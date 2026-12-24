-- SAMPLE DATA: a made-up to-do list and wishlist. Delete any of it in the app.
INSERT INTO todos (title, kind, priority, cost_cents) VALUES
  ('Book a dentist appointment', 'task', 1, NULL),
  ('Headphones',                 'wish', 2, 2500000),
  ('Backpack',                   'wish', 3, 1200000),
  ('Desk setup',                 'wish', 2, NULL);

-- Sub-items: their prices add up on the item above them.
INSERT INTO todos (title, kind, cost_cents, parent_id)
SELECT s.title, 'wish', s.cost, p.id
FROM (SELECT 'Desk' AS title, 6000000 AS cost UNION ALL SELECT 'Lamp', 800000) s,
     (SELECT id FROM todos WHERE title = 'Desk setup') p;
