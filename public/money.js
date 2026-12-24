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

// For an open item with a cost: { ok: true } or { ok: false, short } (cents still missing).
// Parents go by what's left of their total. null when there's nothing to say.
export function affordStatus(t, buffer) {
  const avail = spendable(buffer);
  if (avail == null || t.done || !t.hasCost || !t.left) return null;
  return t.left <= avail ? { ok: true } : { ok: false, short: t.left - avail };
}

// This month and today as YYYY-MM / YYYY-MM-DD in the device's own time zone,
// not UTC: toISOString() flips to the next month at 8 PM on the last day.
export const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const localMonth = (d = new Date()) => localDate(d).slice(0, 7);

// To-do sort on both criteria at once: grouped by priority (in its direction), and by
// what's still to spend within each priority (in its own direction). Uncosted items sink to
// the bottom of their priority group. Ties keep the incoming order. Sub-items sort the same way.
export function sortTodos(list, sort = { prio: "high", price: "high" }) {
  const p = sort.prio === "low" ? -1 : 1;
  const c = sort.price === "low" ? 1 : -1;
  return [...list]
    .sort((a, b) => p * (a.priority - b.priority) || b.hasCost - a.hasCost || c * (a.left - b.left))
    .map((t) => (t.kids ? { ...t, kids: sortTodos(t.kids, sort) } : t));
}
