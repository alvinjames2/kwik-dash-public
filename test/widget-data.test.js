// GET /api/widgets for the Android app (src/widget-data.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { widgetData } from "../src/widget-data.js";
import { RATES, payslip } from "../public/payslip.js";

const todo = (id, over) => ({ id, title: `i${id}`, kind: "task", priority: 2, cost_cents: null, buy_order: null, parent_id: null, done: 0, due_date: null, ...over });
const account = (id, over) => ({ id, name: `a${id}`, is_remainder: 0, archived: 0, extra_split_bp: 0, goal_cents: null, goal_months: null, stretch_months: null, ...over });
const plan = (over) => ({
  month: "2026-12", settings: { base_salary: 100000 }, expenses: [{ amount_cents: 20000, paid_by: "cash" }], pay: null, notes: [], records: [], calculator: null,
  accounts: [account(1, { is_remainder: 1, goal_cents: 50000 }), account(2, { goal_months: 1 }), account(3), account(4, { archived: 1 })],
  transfers: [{ month: "2026-12", account_id: 1, amount_cents: 60000 }, { month: "2026-12", account_id: 2, amount_cents: 5000 }],
  purchases: [
    { name: "New", amount_cents: 700, date: "2026-12-20", from_buffer: 1 },
    { name: "Gift", amount_cents: 300, date: "2026-12-02", from_buffer: 0 },
    { name: "Old", amount_cents: 9000, date: "2026-11-30", from_buffer: 1 },
  ],
  ...over,
});
const buffer = { name: "Buffer", balance: 50300, min: 20300 }; // 30000 free

test("to-dos: open main items only, with what's left to pay and open sub-items", () => {
  const { todos } = widgetData(plan(), { buffer, items: [
    todo(1, { due_date: "2026-12-30" }), todo(2, { kind: "wish", cost_cents: 100 }),
    todo(3, { parent_id: 2, cost_cents: 50 }), todo(4, { parent_id: 2, cost_cents: 60, done: 1 }), todo(5, { done: 1 }),
  ] });
  assert.deepEqual(todos, [
    { id: 1, title: "i1", wish: false, priority: 2, due: "2026-12-30", cost: null, open: 0 },
    { id: 2, title: "i2", wish: true, priority: 2, due: null, cost: 150, open: 1 },
  ]);
});

test("what can be afforded goes strictly by the buy order, then the rest", () => {
  const w = widgetData(plan(), { buffer, items: [
    todo(1, { cost_cents: 100 }), todo(2, { cost_cents: 25000, buy_order: 1 }), todo(3, { cost_cents: 10000, buy_order: 2 }), todo(4),
  ] });
  assert.deepEqual(w.afford.map((t) => [t.title, t.fits, t.short]), [["i2", true, 0], ["i3", false, 5000], ["i1", false, 5100]]);
  assert.deepEqual(w.next, { title: "i2", left: 25000, fits: true, short: 0 });
  assert.equal(w.buffer.available, 30000);
});

test("savings: balance after purchases, and progress to a set goal or months of bills", () => {
  assert.deepEqual(widgetData(plan(), { buffer, items: [] }).savings, [
    { name: "a1", balance: 50300, goal: 50000, percent: 100 },
    { name: "a2", balance: 5000, goal: 20000, percent: 25 },
    { name: "a3", balance: 0, goal: null, percent: null },
  ]);
});

test("spent: this month's purchases, deducted or not, like Home", () => {
  const { spent, month } = widgetData(plan(), { buffer, items: [] });
  assert.equal(month, "December");
  assert.deepEqual([spent.total, spent.latest.map((p) => p.name)], [1000, ["New", "Gift"]]);
});

test("payslip: the Calculator's own sums, nothing before it's filled in", () => {
  const form = { last: "2026-11", basic: 300000, h15: 4, ytdTaxable: 3300000, ytdNis: 172480, ytdPaye: 200000, rates: { nis: 6 } };
  const p = payslip(form, { ...RATES, nis: 6 });
  assert.deepEqual(widgetData(plan({ calculator: form }), { buffer, items: [] }).payslip,
    { month: "December", net: p.net * 100, deductions: p.deductions * 100, estimate: false });
  assert.equal(widgetData(plan({ calculator: { basic: 300000 } }), { buffer, items: [] }).payslip.estimate, true);
  for (const calculator of [null, {}, { last: "2026-11", basic: 0 }])
    assert.equal(widgetData(plan({ calculator }), { buffer, items: [] }).payslip, null);
});

test("a blank dashboard has nothing to show, and doesn't fail", () => {
  const w = widgetData(plan({ settings: {}, expenses: [], accounts: [], transfers: [], purchases: [] }), { buffer: null, items: [todo(1, { cost_cents: 5 })] });
  assert.deepEqual([w.buffer, w.next, w.savings, w.spent.total], [null, null, [], 0]);
  assert.deepEqual(w.afford, [{ title: "i1", left: 5, fits: false, short: null }]);
});
