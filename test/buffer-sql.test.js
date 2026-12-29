// Buffer deductions in the database: wishlist ticks → Purchases, and the Buffer balance
// the To-do page uses. Runs the real migrations and SQL (src/buffer-sql.ts) on an
// in-memory SQLite, the same engine D1 uses.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { SYNC_SQL, PRICE_FOLLOWS_SQL, BUFFER_BALANCE_SQL } from "../src/buffer-sql.ts";

const dir = new URL("../migrations/", import.meta.url);
let db;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON"); // D1 enforces foreign keys
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  // Start from a known state instead of the sample data.
  db.exec(`DELETE FROM purchases; DELETE FROM savings_transfers; DELETE FROM todos; DELETE FROM savings_accounts;
    INSERT INTO savings_accounts (id, name, is_remainder, extra_split_bp) VALUES (1, 'Buffer', 1, 4000), (2, 'Savings', 0, 6000);
    INSERT INTO savings_transfers (month, account_id, amount_cents) VALUES ('2026-11', 1, 30000000), ('2026-12', 1, 20000000), ('2026-12', 2, 9900000);`);
});

const sync = () => SYNC_SQL.forEach((q) => db.exec(q));
// What PATCH /todos/:id does with a new cost.
const setCost = (id, cents) => {
  db.prepare(PRICE_FOLLOWS_SQL).run(cents, id);
  db.prepare("UPDATE todos SET cost_cents = ? WHERE id = ?").run(cents, id);
  sync();
};
const balance = () => db.prepare(BUFFER_BALANCE_SQL).get()?.logged ?? null;
const purchases = () => db.prepare("SELECT todo_id, name, amount_cents, date FROM purchases WHERE reverted_at IS NULL ORDER BY todo_id").all().map((r) => ({ ...r }));
const todo = (id, title, cost, extra = {}) =>
  db.prepare(`INSERT INTO todos (id, title, kind, cost_cents, done, parent_id, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(id, title, extra.kind ?? "wish", cost, extra.done ?? 0, extra.parent ?? null, extra.done ? extra.at ?? "2026-12-10 15:00:00" : null);
const tick = (id, at = "2026-12-10 15:00:00") => db.prepare("UPDATE todos SET done = 1, completed_at = ? WHERE id = ?").run(at, id);
const untick = (id) => db.prepare("UPDATE todos SET done = 0, completed_at = NULL WHERE id = ?").run(id);

test("Buffer balance = its transfers, other accounts don't count", () => {
  assert.equal(balance(), 50000000);
});

test("ticking a wishlist item adds a purchase and takes it off the Buffer", () => {
  todo(1, "Headphones", 2500000);
  sync();
  assert.deepEqual(purchases(), []);
  tick(1);
  sync();
  assert.deepEqual(purchases(), [{ todo_id: 1, name: "Headphones", amount_cents: 2500000, date: "2026-12-10" }]);
  assert.equal(balance(), 50000000 - 2500000);
});

test("syncing twice doesn't charge twice", () => {
  todo(1, "Headphones", 2500000, { done: 1 });
  sync();
  sync();
  assert.equal(purchases().length, 1);
  assert.equal(balance(), 47500000);
});

test("unticking gives the money back", () => {
  todo(1, "Headphones", 2500000, { done: 1 });
  sync();
  untick(1);
  sync();
  assert.deepEqual(purchases(), []);
  assert.equal(balance(), 50000000);
});

test("a ticked to-do with a price is a purchase too; a plain chore isn't", () => {
  todo(1, "Pay water bill", 800000, { kind: "task", done: 1 });
  todo(2, "Call the bank", null, { kind: "task", done: 1 });
  todo(3, "Free thing", 0, { kind: "task", done: 1 });
  sync();
  assert.deepEqual(purchases().map((p) => [p.todo_id, p.amount_cents]), [[1, 800000]]);
  assert.equal(balance(), 50000000 - 800000);
  untick(1);
  sync();
  assert.equal(balance(), 50000000);
});

test("to-dos ticked off before they counted stay out, until ticked again", () => {
  todo(1, "Old bill", 800000, { kind: "task", done: 1 });
  db.exec("UPDATE todos SET not_charged = 1"); // what migration 0011 does
  sync();
  setCost(1, 900000);
  assert.equal(balance(), 50000000);
  untick(1);
  sync();
  tick(1);
  sync();
  assert.equal(balance(), 50000000 - 900000);
});

test("migration 0011 marks only to-dos that were already ticked", () => {
  const old = new DatabaseSync(":memory:");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const run = (f) => old.exec(readFileSync(new URL(f, dir), "utf8"));
  files.filter((f) => f < "0011").forEach(run);
  old.exec(`DELETE FROM purchases; DELETE FROM todos; INSERT INTO todos (id, title, kind, done, cost_cents) VALUES (1, 'a', 'task', 1, 5), (2, 'b', 'task', 0, 5), (3, 'c', 'wish', 1, 5);
    INSERT INTO purchases (todo_id, name, amount_cents, date, reverted_at) VALUES (1, 'a', 5, '2026-12-01', '2026-12-02')`); // was a wish once
  run(files.find((f) => f.startsWith("0011")));
  SYNC_SQL.forEach((q) => old.exec(q));
  assert.deepEqual(old.prepare("SELECT todo_id AS id FROM purchases WHERE reverted_at IS NULL").all().map((r) => r.id), [3]);
});

test("moving a ticked wish to to-dos keeps its purchase, unless it cost nothing", () => {
  todo(1, "Chair", 1500000, { done: 1 });
  todo(2, "Gift", null, { done: 1 });
  sync();
  assert.equal(purchases().length, 2);
  db.exec("UPDATE todos SET kind = 'task'");
  sync();
  assert.deepEqual(purchases().map((p) => p.todo_id), [1]);
  assert.equal(balance(), 50000000 - 1500000);
});

test("a parent without its own price isn't charged; its sub-items are", () => {
  todo(1, "Desk setup", null, { done: 1 });
  todo(2, "Desk", 4000000, { parent: 1, done: 1 });
  todo(3, "Lamp", 600000, { parent: 1, done: 1 });
  sync();
  assert.deepEqual(purchases().map((p) => [p.todo_id, p.amount_cents]), [[2, 4000000], [3, 600000]]);
  assert.equal(balance(), 50000000 - 4600000);
});

test("a parent with its own price is charged that price once, plus its sub-items", () => {
  todo(1, "Phone", 9000000, { done: 1 });
  todo(2, "Case", 300000, { parent: 1, done: 1 });
  sync();
  assert.equal(balance(), 50000000 - 9300000);
});

test("a ticked item with no price is listed at 0 until a price is added", () => {
  todo(1, "Gift", null, { done: 1 });
  sync();
  assert.equal(purchases()[0].amount_cents, 0);
  assert.equal(balance(), 50000000);
});

test("purchase date is local time, UTC−4 (ticked at 1 AM UTC = previous evening)", () => {
  todo(1, "Book", 400000);
  tick(1, "2027-01-01 01:30:00");
  sync();
  assert.equal(purchases()[0].date, "2026-12-31");
});

test("manual purchases count; ones marked not from the Buffer don't", () => {
  db.exec(`INSERT INTO purchases (name, amount_cents, date) VALUES ('Shoes', 1200000, '2026-12-03');
           INSERT INTO purchases (name, amount_cents, date, from_buffer) VALUES ('Gift card', 999999, '2026-12-04', 0);`);
  assert.equal(balance(), 50000000 - 1200000);
});

test("deleting a ticked wishlist item keeps the purchase (it was still bought)", () => {
  todo(1, "Watch", 1000000, { done: 1 });
  sync();
  db.exec("DELETE FROM todos WHERE id = 1");
  sync();
  assert.deepEqual(purchases().map((p) => [p.todo_id, p.amount_cents]), [[null, 1000000]]);
  assert.equal(balance(), 49000000);
});

test("no Buffer, or an archived one, means no balance (matches Budget › Savings)", () => {
  db.exec("UPDATE savings_accounts SET archived = 1 WHERE id = 1");
  assert.equal(balance(), null);
  db.exec("UPDATE savings_accounts SET archived = 0, is_remainder = 0 WHERE id = 1");
  assert.equal(balance(), null);
});

test("pricing an item after ticking it off takes the price off the Buffer", () => {
  todo(1, "Gift", null, { done: 1 });
  sync();
  setCost(1, 700000);
  assert.equal(purchases()[0].amount_cents, 700000);
  assert.equal(balance(), 50000000 - 700000);
  setCost(1, null);
  assert.equal(balance(), 50000000);
});

test("a price paid that was typed on Purchases isn't overwritten by the to-do's price", () => {
  todo(1, "Watch", 1000000, { done: 1 });
  sync();
  db.exec("UPDATE purchases SET amount_cents = 850000 WHERE todo_id = 1");
  setCost(1, 1200000);
  assert.equal(purchases()[0].amount_cents, 850000);
});

test("untick then tick again keeps the price paid, date and 'don't deduct'", () => {
  todo(1, "Watch", 1000000, { done: 1 });
  sync();
  db.exec("UPDATE purchases SET amount_cents = 850000, date = '2026-12-04', from_buffer = 0 WHERE todo_id = 1");
  untick(1);
  sync();
  assert.deepEqual(purchases(), []);
  tick(1, "2026-12-21 15:00:00");
  sync();
  assert.deepEqual(purchases(), [{ todo_id: 1, name: "Watch", amount_cents: 850000, date: "2026-12-04" }]);
  assert.equal(balance(), 50000000); // still not deducted
});

test("ticked again long after: a new buy, dated when it was ticked", () => {
  todo(1, "Watch", 1000000, { done: 1 });
  sync();
  untick(1);
  sync();
  db.exec("UPDATE purchases SET reverted_at = '2026-01-01 00:00:00'");
  tick(1, "2027-02-10 15:00:00");
  sync();
  assert.equal(purchases()[0].date, "2027-02-10");
  assert.equal(balance(), 49000000);
});

test("deleting an item that was ticked back open leaves no purchase behind", () => {
  todo(1, "Watch", 1000000, { done: 1 });
  sync();
  untick(1);
  sync();
  db.exec("DELETE FROM todos WHERE id = 1");
  sync();
  assert.equal(db.prepare("SELECT COUNT(*) n FROM purchases").get().n, 0);
  assert.equal(balance(), 50000000);
});
