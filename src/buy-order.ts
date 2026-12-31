// The buy-first order (wishes and to-dos share one), kept as plain SQL so it can be tested (test/buy-order.test.js).
// Main items have an order in each priority; the sub-items of an item have one order among themselves.

/** Puts item ?1 at position ?2 among the ordered, open items of its group and renumbers the rest.
 *  A position past the end means last. */
export const PLACE_SQL = `
  WITH others(id, pos) AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY buy_order, id) FROM todos
    WHERE done = 0 AND buy_order IS NOT NULL
      AND id <> ?1 AND parent_id IS (SELECT parent_id FROM todos WHERE id = ?1)
      AND (parent_id IS NOT NULL OR priority = (SELECT priority FROM todos WHERE id = ?1))
  ),
  placed(id, pos) AS (
    SELECT id, pos + (pos >= ?2) FROM others
    UNION ALL
    SELECT ?1, MIN(?2, 1 + (SELECT COUNT(*) FROM others))
  )
  UPDATE todos SET buy_order = placed.pos FROM placed WHERE todos.id = placed.id`;
