// What the Android app's home-screen widgets show, worked out by the same code as the dashboard, so the
// two can't disagree and a change there reaches the widgets without a new .apk. Amounts are in cents.
// An installed app only draws this: don't rename or remove fields.
import { nextToBuy } from "../public/home.js";
import { affordInOrder, buildTree, buyQueue, spendable } from "../public/money.js";
import { compute } from "../public/plan.js";
import { RATES, payslip } from "../public/payslip.js";

const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (month) => NAMES[Number(month.slice(5)) - 1];

/** plan and todos are the answers of GET /plan/:month and GET /todos. */
export function widgetData(plan, todos) {
  const { month } = plan;
  const r = compute(plan);
  const roots = buildTree(todos.items);
  const buffer = todos.buffer;
  const next = nextToBuy(roots, buffer);
  const status = affordInOrder(roots, buffer);
  const bought = r.purchases.filter((p) => p.date.startsWith(month));

  // Numbered items in the buy order, then the rest as the to-do list has them.
  const queue = buyQueue(roots);
  const rest = roots.filter((t) => !t.done && t.hasCost && t.left && !t.buy_order);

  return {
    month: monthName(month),
    buffer: buffer && { name: buffer.name, available: spendable(buffer) },
    next: next.item && { title: next.item.title, left: next.item.left, fits: next.fits, short: next.fits ? 0 : next.item.left - (spendable(buffer) ?? 0) },
    todos: roots.filter((t) => !t.done).map((t) => ({
      id: t.id, title: t.title, wish: t.kind === "wish", priority: t.priority, due: t.due_date || null,
      cost: t.hasCost ? t.left : null, open: t.count - t.doneCount,
    })),
    afford: [...queue, ...rest].map((t) => {
      const s = status.get(t.id);
      return { title: t.title, left: t.left, fits: !!s?.ok, short: s ? s.short ?? 0 : null };
    }),
    savings: r.accounts.map((a) => ({
      name: a.name, balance: a.balance, goal: a.goal || null,
      percent: a.goal ? Math.max(0, Math.min(100, Math.round((a.balance / a.goal) * 100))) : null,
    })),
    spent: {
      total: bought.reduce((s, p) => s + p.amount_cents, 0),
      latest: bought.slice(0, 20).map((p) => ({ name: p.name, amount: p.amount_cents, date: p.date })),
    },
    payslip: nextPayslip(plan.calculator, month),
  };
}

function nextPayslip(form, now) {
  if (!form?.basic) return null;
  const [y, m] = now.split("-").map(Number);
  const before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const p = payslip({ last: before, ...form }, { ...RATES, ...form.rates });
  return { month: monthName(p.month), net: Math.round(p.net * 100), deductions: Math.round(p.deductions * 100), estimate: p.alone };
}
