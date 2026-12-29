// Finished months keep the salary and bills they had. Runs the real migrations and SQL.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { RECORD_MONTHS_SQL, currentMonth } from "../src/month-sql.ts";
import { compute, monthHistory } from "../public/plan.js";

const dir = new URL("../migrations/", import.meta.url);
let db;
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  db.exec(`DELETE FROM savings_transfers; DELETE FROM pay_months; DELETE FROM plan_expenses; DELETE FROM purchases;
    UPDATE plan_settings SET value_cents = 1000 WHERE key = 'base_salary';
    INSERT INTO plan_expenses (name, amount_cents, category, paid_by, sort) VALUES ('Gas', 100, 'Transport', 'cash', 2), ('Rent', 400, NULL, 'digital', 1);
    INSERT INTO savings_transfers (month, account_id, amount_cents) SELECT '2026-11', id, 50 FROM savings_accounts WHERE is_remainder = 1;
    INSERT INTO pay_months (month, total_pay_cents) VALUES ('2027-01', 1300);`);
});

// What the API does: record first, then change.
const change = (now, sql) => { db.prepare(RECORD_MONTHS_SQL).run(now); db.exec(sql); };
const salary = (v) => `UPDATE plan_settings SET value_cents = ${v} WHERE key = 'base_salary'`;
const records = () => db.prepare("SELECT month, base_cents, expenses FROM month_records ORDER BY month").all().map((r) => ({ ...r, expenses: JSON.parse(r.expenses) }));
const data = (month) => ({
  month,
  settings: { base_salary: db.prepare("SELECT value_cents v FROM plan_settings WHERE key = 'base_salary'").get().v },
  expenses: db.prepare("SELECT * FROM plan_expenses ORDER BY sort").all(),
  accounts: db.prepare("SELECT * FROM savings_accounts").all(),
  transfers: db.prepare("SELECT * FROM savings_transfers").all(),
  notes: db.prepare("SELECT * FROM pay_months").all(),
  pay: db.prepare("SELECT * FROM pay_months WHERE month = ?").get(month) ?? null,
  purchases: db.prepare("SELECT * FROM purchases").all(),
  records: records(),
});

test("a change records the finished months, across the new year, but not the one in progress", () => {
  change("2027-02", salary(2000));
  assert.deepEqual(records().map((r) => [r.month, r.base_cents]), [["2026-11", 1000], ["2026-12", 1000], ["2027-01", 1000]]);
  assert.deepEqual(records()[0].expenses, [
    { name: "Rent", amount_cents: 400, category: null, paid_by: "digital" },
    { name: "Gas", amount_cents: 100, category: "Transport", paid_by: "cash" },
  ]);
});

test("a recorded month never changes; later months get the values they had", () => {
  change("2026-12", salary(2000));
  change("2027-01", "UPDATE plan_expenses SET amount_cents = 500 WHERE name = 'Rent'");
  change("2027-02", "DELETE FROM plan_expenses");
  const bills = (r) => r.expenses.reduce((s, e) => s + e.amount_cents, 0);
  assert.deepEqual(records().map((r) => [r.month, r.base_cents, bills(r)]), [["2026-11", 1000, 500], ["2026-12", 2000, 500], ["2027-01", 2000, 600]]);
});

test("nothing to record in the first month, or before the plan is used", () => {
  change("2026-11", salary(2000));
  assert.deepEqual(records(), []);
  db.exec("DELETE FROM savings_transfers; DELETE FROM pay_months");
  change("2027-02", salary(3000));
  assert.deepEqual(records(), []);
});

test("a raise leaves a past month's extra pay and split alone", () => {
  const before = compute(data("2027-01"));
  assert.equal(before.extra, 300);
  change("2027-02", salary(1200));
  const after = compute(data("2027-01"));
  assert.equal(after.extra, 300);
  assert.deepEqual(after.month, before.month);
  assert.deepEqual(after.accounts.map((a) => a.planned), before.accounts.map((a) => a.planned));
  assert.equal(after.base, 1200); // the Budget tab still shows today's salary
});

test("goals go by today's bills and salary whichever month is open", () => {
  change("2027-02", salary(1200));
  const goals = (m) => compute(data(m)).accounts.map((a) => [a.goal, a.monthsToGoal]);
  assert.deepEqual(goals("2026-11"), goals("2027-02"));
});

test("month history: pay, bills + purchases, and savings, newest first", () => {
  db.exec("INSERT INTO purchases (name, amount_cents, date) VALUES ('Shoes', 70, '2026-12-31'), ('Old', 9, '2025-01-01')");
  change("2027-02", salary(2000));
  assert.deepEqual(monthHistory(data("2027-02"), "2027-02").map((m) => [m.month, m.pay, m.bills, m.bought, m.spent, m.saved]), [
    ["2027-02", 2000, 500, 0, 500, 0],
    ["2027-01", 1300, 500, 0, 500, 0],
    ["2026-12", 1000, 500, 70, 570, 0],
    ["2026-11", 1000, 500, 0, 500, 50],
  ]);
});

test("the month turns over at local midnight (UTC−4), not UTC", () => {
  assert.equal(currentMonth(Date.UTC(2027, 0, 1, 3, 59)), "2026-12");
  assert.equal(currentMonth(Date.UTC(2027, 0, 1, 4)), "2027-01");
});
