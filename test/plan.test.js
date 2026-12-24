// Budget › Plan formulas (compute() in public/plan.js). Money is in cents, splits in basis points (6000 = 60%).
import { test } from "node:test";
import assert from "node:assert/strict";
import { compute } from "../public/plan.js";

const $ = (dollars) => Math.round(dollars * 100);

// A small plan: $300k salary, $200k of expenses, Buffer takes 40%, Savings 40%, Emergency 20%.
function plan(over = {}) {
  return {
    month: "2026-12",
    settings: { base_salary: $(300000), buffer_min: $(50000), buffer_actual: null, ...over.settings },
    expenses: over.expenses ?? [
      { amount_cents: $(120000), paid_by: "digital" },
      { amount_cents: $(50000), paid_by: "cash" },
      { amount_cents: $(30000), paid_by: "cash" },
    ],
    pay: over.pay ?? null,
    accounts: over.accounts ?? [
      { id: 1, name: "Buffer", is_remainder: 1, archived: 0, extra_split_bp: 4000, goal_cents: null, goal_months: null, stretch_months: null },
      { id: 2, name: "Savings", is_remainder: 0, archived: 0, extra_split_bp: 4000, goal_cents: $(1000000), goal_months: null, stretch_months: null },
      { id: 3, name: "Emergency", is_remainder: 0, archived: 0, extra_split_bp: 2000, goal_cents: null, goal_months: 3, stretch_months: 6 },
    ],
    transfers: over.transfers ?? [],
    purchases: over.purchases ?? [],
    notes: [],
  };
}
const acct = (r, id) => r.accounts.find((a) => a.id === id);

test("budget totals: expenses, cash vs digital, excess", () => {
  const r = compute(plan());
  assert.equal(r.total, $(200000));
  assert.equal(r.cash, $(80000));
  assert.equal(r.digital, $(120000));
  assert.equal(r.cash + r.digital, r.total);
  assert.equal(r.excess, $(100000));
});

test("budget with no expenses: the whole salary is excess", () => {
  const r = compute(plan({ expenses: [] }));
  assert.equal(r.total, 0);
  assert.equal(r.excess, $(300000));
});

test("expenses above salary: negative excess, and nothing is sent to savings", () => {
  const r = compute(plan({ settings: { base_salary: $(150000) } }));
  assert.equal(r.excess, $(-50000));
  for (const a of r.accounts) assert.equal(a.regular, 0);
});

test("each account gets its split % of the excess", () => {
  const r = compute(plan());
  assert.equal(acct(r, 1).regular, $(40000));
  assert.equal(acct(r, 2).regular, $(40000));
  assert.equal(acct(r, 3).regular, $(20000));
  assert.equal(r.plannedTotal, r.excess); // splits add to 100%, so every dollar of excess is planned
});

test("extra pay: total pay above base, split by the same %", () => {
  const r = compute(plan({ pay: { total_pay_cents: $(350000) } }));
  assert.equal(r.extra, $(50000));
  assert.equal(acct(r, 1).fromExtra, $(20000));
  assert.equal(acct(r, 2).fromExtra, $(20000));
  assert.equal(acct(r, 3).fromExtra, $(10000));
  assert.equal(acct(r, 2).planned, $(40000) + $(20000));
  assert.equal(r.plannedTotal, r.excess + r.extra);
});

test("extra pay: blank or below base means no extra", () => {
  assert.equal(compute(plan({ pay: null })).extra, 0);
  assert.equal(compute(plan({ pay: { total_pay_cents: null } })).extra, 0);
  assert.equal(compute(plan({ pay: { total_pay_cents: $(280000) } })).extra, 0);
  assert.equal(compute(plan({ pay: { total_pay_cents: $(300000) } })).extra, 0);
});

test("split shares round to the cent and stay within a cent of the total", () => {
  const accounts = [1, 2, 3].map((id) => ({ id, name: `A${id}`, is_remainder: id === 1 ? 1 : 0, archived: 0, extra_split_bp: id === 3 ? 3334 : 3333 }));
  const r = compute(plan({ accounts, pay: { total_pay_cents: $(300000) + 101 } }));
  assert.equal(r.splitBp, 10000);
  for (const a of r.accounts) assert.ok(Number.isInteger(a.regular) && Number.isInteger(a.fromExtra));
  assert.ok(Math.abs(r.accounts.reduce((s, a) => s + a.fromExtra, 0) - r.extra) <= r.accounts.length);
});

test("splits that don't add to 100% are reported", () => {
  const accounts = plan().accounts.map((a) => (a.id === 3 ? { ...a, extra_split_bp: 1000 } : a));
  assert.equal(compute(plan({ accounts })).splitBp, 9000);
});

test("balances add up every month's transfers", () => {
  const transfers = [
    { month: "2026-11", account_id: 1, amount_cents: $(40000) },
    { month: "2026-12", account_id: 1, amount_cents: $(35000) },
    { month: "2026-12", account_id: 2, amount_cents: $(40000) },
  ];
  const r = compute(plan({ transfers }));
  assert.equal(acct(r, 1).balance, $(75000));
  assert.equal(acct(r, 2).balance, $(40000));
  assert.equal(acct(r, 3).balance, 0);
  assert.equal(r.transferredTotal, $(115000));
  assert.deepEqual(r.thisMonth, { 1: $(35000), 2: $(40000) });
});

test("Buffer: purchases paid from it come off its balance, others don't", () => {
  const transfers = [{ month: "2026-12", account_id: 1, amount_cents: $(100000) }, { month: "2026-12", account_id: 2, amount_cents: $(40000) }];
  const purchases = [
    { amount_cents: $(30000), from_buffer: 1, date: "2026-12-02" },
    { amount_cents: $(5000), from_buffer: 1, date: "2026-12-05" },
    { amount_cents: $(99999), from_buffer: 0, date: "2026-12-06" }, // marked "not paid from the Buffer"
  ];
  const r = compute(plan({ transfers, purchases }));
  assert.equal(r.spent, $(35000));
  assert.equal(acct(r, 1).balance, $(65000));
  assert.equal(acct(r, 2).balance, $(40000)); // other accounts untouched
  assert.equal(r.transferred[1], $(100000)); // Transfers tab history still shows what was moved
  assert.equal(r.logged, $(140000) - $(35000));
});

test("Buffer: spending more than it holds shows a negative balance", () => {
  const r = compute(plan({ transfers: [{ month: "2026-12", account_id: 1, amount_cents: $(10000) }], purchases: [{ amount_cents: $(25000), from_buffer: 1 }] }));
  assert.equal(acct(r, 1).balance, $(-15000));
});

test("Transfers tab: unallocated = actual balance − logged (after purchases)", () => {
  const transfers = [{ month: "2026-12", account_id: 1, amount_cents: $(100000) }];
  const purchases = [{ amount_cents: $(20000), from_buffer: 1 }];
  assert.equal(compute(plan({ transfers, purchases })).unallocated, null);
  const r = compute(plan({ transfers, purchases, settings: { buffer_actual: $(90000) } }));
  assert.equal(r.unallocated, $(10000));
});

test("archived accounts get no share and aren't listed", () => {
  const accounts = plan().accounts.map((a) => (a.id === 3 ? { ...a, archived: 1 } : a));
  const r = compute(plan({ accounts }));
  assert.equal(r.accounts.length, 2);
  assert.equal(r.splitBp, 8000);
});

test("goals: fixed amount, months of expenses, and months to reach", () => {
  const transfers = [{ month: "2026-12", account_id: 2, amount_cents: $(200000) }, { month: "2026-12", account_id: 3, amount_cents: $(700000) }];
  const r = compute(plan({ transfers }));
  const sav = acct(r, 2);
  assert.equal(sav.goal, $(1000000));
  assert.equal(sav.monthsToGoal, 20); // ($1M − $200k) / $40k a month
  const em = acct(r, 3);
  assert.equal(em.goal, 3 * r.total); // 3 months of expenses
  assert.deepEqual(em.milestones.map((m) => [m.months, m.target, m.monthsTo]), [
    [3, $(600000), 0], // already reached
    [6, $(1200000), 25], // ($1.2M − $700k) / $20k, rounded up
  ]);
});

test("goals: months to reach is 'never' with nothing going in, and ignores extra pay", () => {
  const r = compute(plan({ settings: { base_salary: $(200000) }, pay: { total_pay_cents: $(400000) } }));
  assert.equal(acct(r, 2).regular, 0);
  assert.ok(acct(r, 2).fromExtra > 0);
  assert.equal(acct(r, 2).monthsToGoal, Infinity);
  assert.equal(acct(r, 1).monthsToGoal, null); // Buffer has no goal
});

test("an archived account's money is listed, so the cards add up to the total", () => {
  const transfers = [{ month: "2026-12", account_id: 1, amount_cents: $(100000) }, { month: "2026-12", account_id: 3, amount_cents: $(40000) }];
  const purchases = [{ amount_cents: $(30000), from_buffer: 1 }];
  const cards = (r) => [...r.accounts, ...r.archived].reduce((s, a) => s + a.balance, 0);
  for (const id of [1, 3]) { // the Buffer too: archiving it must not bring spent money back
    const r = compute(plan({ transfers, purchases, accounts: plan().accounts.map((a) => (a.id === id ? { ...a, archived: 1 } : a)) }));
    assert.deepEqual(r.archived.map((a) => a.id), [id]);
    assert.equal(r.logged, $(110000));
    assert.equal(cards(r), r.logged);
  }
});

test("an empty archived account isn't listed", () => {
  const accounts = plan().accounts.map((a) => (a.id === 3 ? { ...a, archived: 1 } : a));
  assert.deepEqual(compute(plan({ accounts })).archived, []);
});
