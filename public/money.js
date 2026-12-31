// Money helpers for the To-do page, kept free of the DOM so they can be tested (test/todo-money.test.js).

// Builds the tree and rolls costs up: total = own cost + all sub-items,
// left = the part of that total that isn't done/bought yet.
export function buildTree(items) {
  const byId = new Map(items.map((t) => [t.id, { ...t, kids: [] }]));
  const roots = [];
  for (const n of byId.values()) (n.parent_id && byId.has(n.parent_id) ? byId.get(n.parent_id).kids : roots).push(n);
  const roll = (n) => {
    n.kids.forEach(roll);
    n.total = (n.cost_cents || 0) + n.kids.reduce((a, k) => a + k.total, 0);
    n.left = (n.done ? 0 : n.cost_cents || 0) + n.kids.reduce((a, k) => a + k.left, 0);
    n.hasCost = n.cost_cents != null || n.kids.some((k) => k.hasCost);
    n.count = n.kids.reduce((a, k) => a + 1 + k.count, 0);
    n.doneCount = n.kids.reduce((a, k) => a + (k.done ? 1 : 0) + k.doneCount, 0);
  };
  roots.forEach(roll);
  return roots;
}

// What can be spent: the Buffer balance above its "don't spend below" minimum.
export const spendable = (buffer) => (buffer ? buffer.balance - buffer.min : null);

// This month and today as YYYY-MM / YYYY-MM-DD in the device's own time zone,
// not UTC: toISOString() flips to the next month at 8 PM on the last day.
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const localMonth = (d = new Date()) => localDate(d).slice(0, 7);

// An item's place in the buy-first order; items without one come after all that have one.
const buyOrder = (t) => t.buy_order || Infinity;
const byBuyOrder = (a, b) => (buyOrder(a) === buyOrder(b) ? 0 : buyOrder(a) - buyOrder(b));

// To-do sort on both criteria at once: grouped by priority (in its direction), and by
// what's still to spend within each priority (in its own direction). Uncosted items sink to
// the bottom of their priority group. Ties keep the incoming order. Sub-items sort the same way,
// with the ticked ones at the bottom.
// price "order" puts the buy-first order ahead of the price; the rest follow, dearest first.
// Sub-items have one order per parent (no priority headings there), so it goes ahead of priority too.
export function sortTodos(list, sort = { prio: "high", price: "high" }, isSub = false) {
  const p = sort.prio === "low" ? -1 : 1;
  const c = sort.price === "low" ? 1 : -1;
  const first = sort.price === "order" ? byBuyOrder : () => 0;
  const prio = (a, b) => p * (a.priority - b.priority);
  const group = isSub ? (a, b) => first(a, b) || prio(a, b) : (a, b) => prio(a, b) || first(a, b);
  return [...list]
    .sort((a, b) => a.done - b.done || group(a, b) || b.hasCost - a.hasCost || c * (a.left - b.left))
    .map((t) => (t.kids ? { ...t, kids: sortTodos(t.kids, sort, true) } : t));
}

/** For every open item that can be bought (wishes, and to-dos with a price): its position in the buy-first
 *  order of its group (null = none yet) and how many positions it can choose from. A group is the main items
 *  of one priority, or the sub-items of one item. Counted afresh, so bought items leave no gaps. */
export function buyPlaces(roots) {
  const places = new Map();
  const place = (group) => {
    const items = group.filter((t) => !t.done && (t.kind === "wish" || t.hasCost || t.buy_order));
    const ordered = items.filter((t) => t.buy_order).sort((a, b) => a.buy_order - b.buy_order || a.id - b.id);
    for (const t of items) {
      const i = ordered.indexOf(t);
      places.set(t.id, i < 0 ? { position: null, last: ordered.length + 1 } : { position: i + 1, last: ordered.length });
    }
    for (const t of group) if (t.kids.length) place(t.kids);
  };
  for (const priority of [1, 2, 3]) place(roots.filter((t) => t.priority === priority));
  return places;
}

// Open main items with something left to pay.
const toBuy = (roots) => roots.filter((t) => !t.done && t.hasCost && t.left);

/** The numbered items in the order they'll be bought: high priority first, then the buy order. */
export const buyQueue = (roots) =>
  toBuy(roots).filter((t) => t.buy_order).sort((a, b) => a.priority - b.priority || a.buy_order - b.buy_order || a.id - b.id);

/** "Can afford" / short for every open main item, strictly by the buy order. The numbered items are
 *  bought one after another, each from what the ones before it leave over. What's left when one
 *  doesn't fit is being saved for it, so nothing after it is affordable, however cheap.
 *  Items without a number come after all the numbered ones, each judged on its own.
 *  short = what's missing to buy it and everything before it. */
export function affordInOrder(roots, buffer) {
  const avail = spendable(buffer);
  const status = new Map();
  if (avail == null) return status;
  const judge = (t, total) => status.set(t.id, total <= avail ? { ok: true } : { ok: false, short: total - avail });
  let needed = 0;
  for (const t of buyQueue(roots)) judge(t, (needed += t.left));
  for (const t of toBuy(roots)) if (!t.buy_order) judge(t, needed + t.left);
  return status;
}
