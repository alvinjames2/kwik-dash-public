// The buy-first order of wishes within a priority (src/buy-order.ts, public/money.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PLACE_SQL } from "../src/buy-order.ts";
import { affordInOrder, buildTree, buyPlaces, sortTodos } from "../public/money.js";
import { nextToBuy } from "../public/home.js";

function setup() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  db.exec("DELETE FROM todos");
  const add = db.prepare("INSERT INTO todos (id, title, kind, priority) VALUES (?, ?, ?, ?)");
  for (const id of [1, 2, 3, 4]) add.run(id, `w${id}`, "wish", 1);
  add.run(5, "other priority", "wish", 2);
  add.run(6, "to-do", "task", 1);
  const place = (id, pos) => db.prepare(PLACE_SQL).run(id, pos);
  const order = () => db.prepare("SELECT id, buy_order AS n FROM todos WHERE buy_order IS NOT NULL AND priority = 1 AND done = 0 ORDER BY n").all().map((r) => [r.id, r.n]);
  return { db, place, order };
}

test("placing a wish moves the others along, up or down", () => {
  const { place, order } = setup();
  place(1, 1); place(2, 2); place(3, 3);
  place(3, 1);
  assert.deepEqual(order(), [[3, 1], [1, 2], [2, 3]]);
  place(3, 2);
  assert.deepEqual(order(), [[1, 1], [3, 2], [2, 3]]);
  place(4, 99); // past the end = last
  assert.deepEqual(order(), [[1, 1], [3, 2], [2, 3], [4, 4]]);
});

test("each priority has its own order, and bought wishes don't take a place", () => {
  const { db, place, order } = setup();
  place(5, 1); place(1, 1); place(2, 2); place(3, 3);
  db.exec("UPDATE todos SET done = 1 WHERE id = 1");
  place(3, 1);
  assert.deepEqual(order(), [[3, 1], [2, 2]]);
  assert.equal(db.prepare("SELECT buy_order AS n FROM todos WHERE id = 5").get().n, 1);
});

const wish = (id, cost, priority, buy_order = null, extra = {}) =>
  ({ id, parent_id: null, done: 0, kind: "wish", cost_cents: cost, priority, buy_order, ...extra });

test("buy order sorts within a priority; the rest follow, dearest first, unpriced last", () => {
  const roots = buildTree([
    wish(1, 900, 1), wish(2, 100, 1, 2), wish(3, null, 1, 1), wish(4, 950, 1), wish(5, null, 1), wish(6, 5, 2, 1),
    wish(7, 990, 1, 3, { kind: "task" }), // to-dos are in the same order
  ]);
  const ids = (prio) => sortTodos(roots, { prio, price: "order" }).map((t) => t.id);
  assert.deepEqual(ids("high"), [3, 2, 7, 4, 1, 5, 6]);
  assert.deepEqual(ids("low"), [6, 3, 2, 7, 4, 1, 5]);
});

test("positions shown have no gaps, and an unordered wish can go last", () => {
  const places = buyPlaces(buildTree([wish(1, 1, 1, 2), wish(2, 1, 1, 5), wish(3, 1, 1), wish(4, 1, 1, 1, { done: 1 }), wish(5, 1, 3), wish(6, 1, 3, null, { kind: "task" }), wish(7, null, 3, null, { kind: "task" })]));
  assert.deepEqual(places.get(1), { position: 1, last: 2 });
  assert.deepEqual(places.get(2), { position: 2, last: 2 });
  assert.deepEqual(places.get(3), { position: null, last: 3 });
  assert.deepEqual(places.get(5), { position: null, last: 1 });
  assert.equal(places.has(4), false);
  assert.deepEqual(places.get(6), { position: null, last: 1 }); // a to-do with a price
  assert.equal(places.has(7), false); // a plain chore
});

test("sub-items have one order inside their own item, whatever their priority", () => {
  const { db, place, order } = setup();
  const add = db.prepare("INSERT INTO todos (id, title, kind, priority, parent_id) VALUES (?, ?, 'wish', ?, ?)");
  add.run(10, "a", 2, 1); add.run(11, "b", 1, 1); add.run(12, "c", 2, 1); add.run(20, "other parent", 2, 2);
  const at = (id) => db.prepare("SELECT buy_order AS n FROM todos WHERE id = ?").get(id).n;
  place(1, 1); place(2, 2); place(20, 1);
  place(10, 1); place(11, 2); place(12, 1);
  assert.deepEqual([12, 10, 11].map(at), [1, 2, 3]);
  assert.equal(at(20), 1);
  assert.deepEqual(order().filter(([id]) => id < 10), [[1, 1], [2, 2]]); // main items untouched
  place(3, 1);
  assert.deepEqual([3, 1, 2, 12, 10, 11, 20].map(at), [1, 2, 3, 1, 2, 3, 1]); // and the other way round
});

test("sub-items sort by their order, then the rest; bought ones lose their place", () => {
  const sub = { parent_id: 1 };
  const roots = buildTree([
    wish(1, null, 1), wish(2, 10, 2, 3, sub), wish(3, 20, 1, null, sub), wish(4, 5, 3, 2, sub),
    wish(5, 99, 2, 1, { ...sub, done: 1 }), wish(6, null, 2, null, { ...sub, kind: "task" }),
  ]);
  const kids = sortTodos(roots, { prio: "high", price: "order" })[0].kids.map((t) => t.id);
  assert.deepEqual(kids.slice(0, 3), [4, 2, 3]);
  const places = buyPlaces(roots);
  assert.deepEqual([4, 2, 3].map((id) => places.get(id)), [{ position: 1, last: 2 }, { position: 2, last: 2 }, { position: null, last: 3 }]);
  assert.equal(places.has(5), false);
  assert.equal(places.has(6), false); // a sub-item with nothing to buy
  // Ticked ones are at the bottom in every sort, even the dearest or highest priority.
  for (const prio of ["high", "low"]) for (const price of ["high", "low", "order"])
    assert.equal(sortTodos(roots, { prio, price })[0].kids.at(-1).id, 5, `${prio} ${price}`);
});

test("Home's next buy follows the buy order strictly, to-dos included", () => {
  const next = (avail) => {
    const n = nextToBuy(buildTree([wish(1, 5, 1), wish(2, 80, 1, 2, task), wish(3, 50, 1, 1), wish(4, 10, 2, 1)]), money(avail));
    return [n.fits, n.item.id, ...n.others.map((t) => t.id)];
  };
  assert.deepEqual(next(500), [true, 3, 2, 4]);
  assert.deepEqual(next(100), [true, 3]); // 2 doesn't fit, so 4 waits
  assert.deepEqual(next(40), [false, 3]); // not the cheaper ones
});

const money = (avail) => ({ name: "Buffer", balance: avail + 1000, min: 1000 });
const run = (items, avail) => Object.fromEntries([...affordInOrder(buildTree(items), money(avail))].map(([id, s]) => [id, s.ok || s.short]));
const task = { kind: "task" };

test("100 to spend on 50, 40 and 30 in that order: the first two, not the third", () => {
  assert.deepEqual(run([wish(1, 50, 1, 1), wish(2, 40, 1, 2, task), wish(3, 30, 1, 3)], 100), { 1: true, 2: true, 3: 20 });
});

test("it stops at the first that doesn't fit, even if a later one would", () => {
  assert.deepEqual(run([wish(1, 50, 1, 1), wish(2, 80, 1, 2), wish(3, 10, 1, 3)], 100), { 1: true, 2: 30, 3: 40 });
});

test("high priority is bought first; spending it all exactly is fine", () => {
  assert.deepEqual(run([wish(1, 60, 2, 1), wish(2, 40, 1, 1), wish(3, 1, 3, 1)], 100), { 2: true, 1: true, 3: 1 });
});

test("without a number: each on its own, after all the numbered ones", () => {
  assert.deepEqual(run([wish(1, 60, 2, 1), wish(2, 40, 2), wish(3, 41, 2), wish(4, 30, 1)], 100), { 1: true, 2: true, 3: 1, 4: true });
  assert.deepEqual(run([wish(1, 101, 3, 1), wish(2, 5, 1)], 100), { 1: 1, 2: 6 }); // the 100 is being saved for 1
});

test("no price, bought or a chore: no label; a parent counts what's left of it, not its sub-items", () => {
  assert.deepEqual(run([
    wish(2, null, 1, 1), wish(4, 10, 1, 3, { done: 1 }), wish(8, null, 1, null, task),
    wish(5, 20, 1, 4), wish(6, 5, 1, null, { parent_id: 5 }), wish(7, 9, 1, null, { parent_id: 5, done: 1 }), wish(9, 5, 1, 5),
  ], 29), { 5: true, 9: 1 });
});

test("a Buffer below its minimum affords nothing, and without a Buffer there are no labels", () => {
  assert.deepEqual(run([wish(1, 50, 1, 1)], -20), { 1: 70 });
  assert.equal(affordInOrder(buildTree([wish(1, 50, 1, 1)]), null).size, 0);
});

test("to-dos and wishes are placed among each other", () => {
  const { place, order } = setup();
  place(1, 1); place(2, 2); place(6, 2);
  assert.deepEqual(order(), [[1, 1], [6, 2], [2, 3]]);
});
