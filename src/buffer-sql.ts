// SQL for the Buffer's money, in a file of its own (no imports) so the tests can run it
// against the real migrations (test/buffer-sql.test.js).

const PURCHASE_DATE = `date(COALESCE(t.completed_at, 'now'), '-4 hours')`; // UTC−4. Change '-4 hours' to your own offset from UTC (also in migrations/0008_purchases.sql and its test).

// Ticked items that are purchases: every wish, and to-dos with a price (a plain chore isn't one).
// not_charged = ticked off before to-dos counted (migration 0011).
const BOUGHT = `t.done = 1 AND (t.kind = 'wish' OR (t.cost_cents > 0 AND t.not_charged = 0))`;

/** Brings the list's purchases in line with the to-do list. Run all of them, in order.
 *  A purchase is hidden (reverted_at), not deleted, when its item is ticked back open, so the
 *  price paid, date and "don't deduct" mark survive an accidental untick. */
export const SYNC_SQL = [
  // An old to-do ticked back open is like any other from now on.
  `UPDATE todos SET not_charged = 0 WHERE not_charged = 1 AND done = 0`,

  // Hide purchases whose item was ticked back open, or became a to-do that cost nothing.
  `UPDATE purchases SET reverted_at = datetime('now')
   WHERE reverted_at IS NULL AND todo_id IN (SELECT id FROM todos WHERE done = 0
       OR (kind = 'task' AND COALESCE(cost_cents, 0) = 0 AND purchases.amount_cents = 0))`,

  // Ticked again: bring the purchase back. Within a day it was a slip, so the date stays;
  // later than that it's a new buy, dated when it was ticked.
  `UPDATE purchases SET
     date = CASE WHEN reverted_at >= datetime('now', '-1 day') THEN date
                 ELSE (SELECT ${PURCHASE_DATE} FROM todos t WHERE t.id = purchases.todo_id) END,
     reverted_at = NULL
   WHERE reverted_at IS NOT NULL
     AND todo_id IN (SELECT t.id FROM todos t WHERE ${BOUGHT}
                       AND (t.cost_cents IS NOT NULL OR purchases.amount_cents > 0
                            OR NOT EXISTS (SELECT 1 FROM todos k WHERE k.parent_id = t.id)))`,

  // A hidden purchase whose item has been deleted can never come back.
  `DELETE FROM purchases WHERE reverted_at IS NOT NULL AND todo_id IS NULL`,

  // Add a purchase for every bought item that has none.
  // A ticked parent with no price of its own is skipped: its sub-items carry the cost.
  `INSERT INTO purchases (todo_id, name, amount_cents, date)
   SELECT t.id, t.title, COALESCE(t.cost_cents, 0), ${PURCHASE_DATE}
   FROM todos t
   WHERE ${BOUGHT}
     AND (t.cost_cents IS NOT NULL OR NOT EXISTS (SELECT 1 FROM todos k WHERE k.parent_id = t.id))
     AND NOT EXISTS (SELECT 1 FROM purchases p WHERE p.todo_id = t.id)`,
];

/** Run just before a to-do's cost changes (?1 = new cents or NULL, ?2 = to-do id): its purchase
 *  follows the new price, unless the price paid was edited by hand on Budget › Purchases. */
export const PRICE_FOLLOWS_SQL = `UPDATE purchases SET amount_cents = COALESCE(?1, 0)
   WHERE todo_id = ?2 AND amount_cents = (SELECT COALESCE(cost_cents, 0) FROM todos WHERE id = ?2)`;

/** Total taken off the Buffer, as a subquery-friendly SQL snippet. */
export const SPENT_SQL = `(SELECT COALESCE(SUM(amount_cents), 0) FROM purchases WHERE from_buffer = 1 AND reverted_at IS NULL)`;

/** The Buffer (remainder) account and its balance: every transfer into it minus purchases.
 *  Same number as the Buffer card on Budget › Savings (compute() in public/plan.js),
 *  which also ignores an archived account. */
export const BUFFER_BALANCE_SQL = `SELECT a.name, (SELECT COALESCE(SUM(amount_cents), 0) FROM savings_transfers WHERE account_id = a.id) - ${SPENT_SQL} AS logged
       FROM savings_accounts a WHERE a.is_remainder = 1 AND a.archived = 0`;
