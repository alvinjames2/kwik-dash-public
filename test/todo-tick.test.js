// Ticking and unticking a main item takes its sub-items along (src/todo-sql.ts), on the real migrations.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { SYNC_SQL } from "../src/buffer-sql.ts";
import { TICK_BELOW_SQL, UNTICK_BELOW_SQL } from "../src/todo-sql.ts";

const dir = new URL("../migrations/", import.meta.url);
let db;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  // 1 Desk setup → 2 Desk, 3 Lamp → 4 Bulb; 5 belongs to another item, 6.
  db.exec(`DELETE FROM purchases; DELETE FROM todos;
    INSERT INTO todos (id, title, kind, cost_cents, parent_id) VALUES
      (1, 'Desk setup', 'wish', NULL, NULL), (2, 'Desk', 'wish', 4000000, 1), (3, 'Lamp', 'wish', 600000, 1), (4, 'Bulb', 'wish', 50000, 3),
      (6, 'Other', 'task', NULL, NULL), (5, 'Its sub-item', 'task', NULL, 6);`);
});

const set = (id, done) => db.prepare("UPDATE todos SET done = ?, completed_at = CASE WHEN ? THEN datetime('now') END WHERE id = ?").run(done, done, id);
const sync = () => SYNC_SQL.forEach((q) => db.exec(q));
// What PATCH /todos/:id does.
const tick = (id) => { set(id, 1); db.prepare(TICK_BELOW_SQL).run(id); sync(); };
const untick = (id) => { db.prepare(UNTICK_BELOW_SQL).run(id); set(id, 0); sync(); };
const ticked = () => db.prepare("SELECT id FROM todos WHERE done = 1 ORDER BY id").all().map((r) => r.id);
const spent = () => db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM purchases WHERE reverted_at IS NULL").get().n;

test("ticking then unticking a main item unticks its sub-items at every level, and no others", () => {
  set(5, 1);
  tick(1);
  assert.deepEqual(ticked(), [1, 2, 3, 4, 5]);
  assert.equal(spent(), 4650000);
  untick(1);
  assert.deepEqual(ticked(), [5]);
  assert.equal(spent(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM todos WHERE done = 0 AND completed_at IS NOT NULL").get().n, 0);
});

test("unticking one sub-item leaves the ones next to it ticked", () => {
  tick(1);
  untick(3);
  assert.deepEqual(ticked(), [1, 2]); // the route then reopens 1 as well
});

test("unticking a main item that's already open leaves its sub-items alone", () => {
  tick(2);
  untick(1);
  assert.deepEqual(ticked(), [2]);
});
