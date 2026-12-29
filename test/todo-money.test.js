// To-do / wishlist money: cost roll-ups and "Can afford / Short" (public/money.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { affordInOrder, buildTree, spendable, localDate, localMonth } from "../public/money.js";

const item = (id, cost, extra = {}) => ({ id, parent_id: null, priority: 2, done: 0, cost_cents: cost, ...extra });

test("an item's total and what's left include its sub-items", () => {
  const [p] = buildTree([
    item(1, 10000),
    item(2, 5000, { parent_id: 1 }),
    item(3, 2500, { parent_id: 1, done: 1 }),
    item(4, 1000, { parent_id: 2 }),
  ]);
  assert.equal(p.total, 18500);
  assert.equal(p.left, 16000); // the bought sub-item is no longer to spend
  assert.equal(p.count, 3);
  assert.equal(p.doneCount, 1);
});

test("items without a price count as zero and are marked uncosted", () => {
  const [a, b] = buildTree([item(1, null), item(2, null), item(3, 700, { parent_id: 2 })]);
  assert.equal(a.total, 0);
  assert.equal(a.hasCost, false);
  assert.equal(b.total, 700);
  assert.equal(b.hasCost, true);
});

test("a ticked item has nothing left to spend", () => {
  const [a] = buildTree([item(1, 5000, { done: 1 })]);
  assert.equal(a.total, 5000);
  assert.equal(a.left, 0);
});

const buffer = { name: "Buffer", balance: 300000, min: 250000 };
// One item by itself, without a buy order (test/buy-order.test.js has the rest).
const affordStatus = (t, b) => affordInOrder([t], b).get(t.id) ?? null;

test("available = Buffer balance − minimum, negative shown as-is", () => {
  assert.equal(spendable(buffer), 50000);
  assert.equal(spendable({ ...buffer, balance: 200000 }), -50000);
  assert.equal(spendable(null), null);
});

test("can afford when what's left fits in what's available (exactly is OK)", () => {
  const [a, b] = buildTree([item(1, 50000), item(2, 49999)]);
  assert.deepEqual(affordStatus(a, buffer), { ok: true });
  assert.deepEqual(affordStatus(b, buffer), { ok: true });
});

test("short by the missing amount, also when the Buffer is below its minimum", () => {
  const [a] = buildTree([item(1, 80000)]);
  assert.deepEqual(affordStatus(a, buffer), { ok: false, short: 30000 });
  assert.deepEqual(affordStatus(a, { ...buffer, balance: 200000 }), { ok: false, short: 130000 });
});

test("a parent is judged on what's left of its whole total", () => {
  const [p] = buildTree([item(1, 20000), item(2, 20000, { parent_id: 1 }), item(3, 30000, { parent_id: 1, done: 1 })]);
  assert.equal(p.left, 40000);
  assert.deepEqual(affordStatus(p, buffer), { ok: true });
});

test("no label for done, unpriced or fully-bought items, or without a Buffer", () => {
  const [done, noPrice, allBought, free] = buildTree([item(1, 5000, { done: 1 }), item(2, null), item(3, null), item(4, 0), item(5, 900, { parent_id: 3, done: 1 })]);
  assert.equal(affordStatus(done, buffer), null);
  assert.equal(affordStatus(noPrice, buffer), null);
  assert.equal(affordStatus(allBought, buffer), null);
  assert.equal(affordStatus(free, buffer), null);
  assert.equal(affordStatus(buildTree([item(1, 5000)])[0], null), null);
});

test("this month is taken from local time, not UTC", () => {
  // 31 Dec, 9 PM local: still December even where UTC is already 1 Jan.
  const lateNight = new Date(2026, 11, 31, 21, 30);
  assert.equal(localMonth(lateNight), "2026-12");
  assert.equal(localDate(lateNight), "2026-12-31");
  assert.equal(localMonth(new Date(2027, 0, 1, 0, 5)), "2027-01");
});

/* Home › "Next you can afford" (nextToBuy in public/home.js). */
import { nextToBuy } from "../public/home.js";

const wish = (id, cost, priority, extra = {}) => item(id, cost, { kind: "wish", priority, ...extra });

test("next wish: highest priority that fits, ties keep list order", () => {
  const roots = buildTree([wish(1, 40000, 2), wish(2, 45000, 1), wish(3, 10000, 1), wish(4, 90000, 1)]);
  const n = nextToBuy(roots, buffer);
  assert.equal(n.fits, true);
  assert.equal(n.item.id, 2); // priority 1, fits; #4 is priority 1 too but too dear
  assert.deepEqual(n.others.map((o) => o.id), [3, 1]);
});

test("next wish: none fits → cheapest one, marked short", () => {
  const roots = buildTree([wish(1, 80000, 1), wish(2, 60000, 3)]);
  const n = nextToBuy(roots, buffer);
  assert.equal(n.fits, false);
  assert.equal(n.item.id, 2);
});

test("next wish: tasks, ticked, unpriced and fully-bought items are skipped", () => {
  const roots = buildTree([
    item(1, 100, { kind: "task", priority: 1 }),
    wish(2, 100, 1, { done: 1 }),
    wish(3, null, 1),
    wish(4, null, 1),
    wish(5, 100, 1, { parent_id: 4, done: 1 }),
    wish(6, 30000, 2),
  ]);
  assert.equal(nextToBuy(roots, buffer).item.id, 6);
  assert.equal(nextToBuy(buildTree([wish(1, null, 1)]), buffer).item, null);
});

test("next wish: no Buffer set up → nothing fits", () => {
  const n = nextToBuy(buildTree([wish(1, 100, 1)]), null);
  assert.equal(n.fits, false);
  assert.equal(n.item.id, 1);
});

// Sort on both criteria at once (public/money.js sortTodos).
import { sortTodos } from "../public/money.js";
const row = (title, priority, left, hasCost = true) => ({ title, priority, left, hasCost });
const list = [
  row("hi-cheap", 1, 100), row("hi-dear", 1, 900),
  row("mid-cheap", 2, 200), row("mid-dear", 2, 800), row("mid-none", 2, 0, false),
  row("lo-cheap", 3, 300), row("lo-dear", 3, 700),
];
const titles = (s) => sortTodos(list, s).map((t) => t.title);

test("low priority first, cheapest first within each priority", () => {
  assert.deepEqual(titles({ prio: "low", price: "low" }),
    ["lo-cheap", "lo-dear", "mid-cheap", "mid-dear", "mid-none", "hi-cheap", "hi-dear"]);
});

test("high priority first, dearest first within each priority; uncosted last in its group", () => {
  assert.deepEqual(titles({ prio: "high", price: "high" }),
    ["hi-dear", "hi-cheap", "mid-dear", "mid-cheap", "mid-none", "lo-dear", "lo-cheap"]);
});

test("sub-items are sorted the same way", () => {
  const [p] = sortTodos([{ ...row("parent", 1, 0), kids: [row("a", 3, 5), row("b", 1, 1), row("c", 1, 9)] }], { prio: "high", price: "low" });
  assert.deepEqual(p.kids.map((k) => k.title), ["b", "c", "a"]);
});
