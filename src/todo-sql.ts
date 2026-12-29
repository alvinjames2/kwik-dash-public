// Ticking a main item and its sub-items together, in a file of its own (no imports) so the tests
// can run it against the real migrations (test/todo-tick.test.js).

const DOWN = `WITH RECURSIVE down(id) AS (
    SELECT id FROM todos WHERE parent_id = ?1
    UNION ALL
    SELECT t.id FROM todos t JOIN down ON t.parent_id = down.id
  )`;

/** Finishing item ?1 finishes everything under it. */
export const TICK_BELOW_SQL = `${DOWN}
  UPDATE todos SET done = 1, completed_at = datetime('now')
  WHERE done = 0 AND id IN (SELECT id FROM down)`;

/** Unticking item ?1 unticks everything under it. Run it before ?1 itself is unticked: if ?1 is
 *  already open (a page that was out of date), the sub-items keep their own ticks. */
export const UNTICK_BELOW_SQL = `${DOWN}
  UPDATE todos SET done = 0, completed_at = NULL
  WHERE done = 1 AND id IN (SELECT id FROM down) AND (SELECT done FROM todos WHERE id = ?1) = 1`;
