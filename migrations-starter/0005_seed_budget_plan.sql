-- A blank plan for each extra person: nothing but an empty Buffer account, which gets whatever
-- is left over and pays for ticked-off purchases. They add their own salary, bills and savings.
INSERT INTO plan_settings (key, value_cents) VALUES
  ('base_salary',   0),
  ('buffer_min',    0),
  ('buffer_actual', NULL);

INSERT INTO savings_accounts (name, is_remainder, extra_split_bp, sort) VALUES ('Buffer', 1, 10000, 1);
