// The buy-first order of main items (wishes and to-dos share one), kept as plain SQL so it can be tested (test/buy-order.test.js).

/** Puts item ?1 at position ?2 among the ordered, open main items of its priority and renumbers the rest.
 *  A position past the end means last. */
export const PLACE_SQL = `
  WITH others(id, pos) AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY buy_order, id) FROM todos
    WHERE done = 0 AND parent_id IS NULL AND buy_order IS NOT NULL
      AND id <> ?1 AND priority = (SELECT priority FROM todos WHERE id = ?1)
  ),
  placed(id, pos) AS (
    SELECT id, pos + (pos >= ?2) FROM others
    UNION ALL
    SELECT ?1, MIN(?2, 1 + (SELECT COUNT(*) FROM others))
  )
  UPDATE todos SET buy_order = placed.pos FROM placed WHERE todos.id = placed.id`;
