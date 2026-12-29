// Budget → Plan: the monthly plan.
// compute() holds every formula; render() draws it.

import { localDate, localMonth } from "./money.js";
import { suggestedPay } from "./payslip.js";
import { fillBars, showNew } from "./motion.js";
import { el, editable as tapToEdit, figures, onceAtATime, onWidth, shrinkToFit } from "./ui.js";

/* ---------- formulas ---------- */

const sum = (list) => list.reduce((s, e) => s + e.amount_cents, 0);

/** Salary and bills as they were in a month. A month without a record of its own hasn't seen a
 *  change since, so today's values apply. */
function planIn(d, month) {
  const rec = (d.records || []).find((r) => r.month === month);
  return { base: rec ? rec.base_cents : d.settings.base_salary ?? 0, expenses: rec ? rec.expenses : d.expenses };
}

/** Every month from the first with a transfer or pay entered up to now, newest first:
 *  what came in, what it cost (bills + purchases) and what was moved to savings. */
export function monthHistory(d, now) {
  const seen = [...d.transfers, ...d.notes, ...(d.records || [])].map((x) => x.month).filter((m) => m < now);
  const first = seen.sort()[0] ?? now;
  const list = [];
  for (let m = now; m >= first && list.length < 121; m = before(m)) {
    const { base, expenses } = planIn(d, m);
    const buys = (d.purchases || []).filter((p) => p.date.startsWith(m));
    const bills = sum(expenses);
    list.push({
      month: m, expenses, buys, bills,
      pay: d.notes.find((n) => n.month === m)?.total_pay_cents ?? base,
      bought: sum(buys),
      spent: bills + sum(buys),
      saved: sum(d.transfers.filter((t) => t.month === m)),
    });
  }
  return list;
}

function before(month) {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function compute(d) {
  const base = d.settings.base_salary ?? 0;
  const expenses = d.expenses;
  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const cash = expenses.filter((e) => e.paid_by === "cash").reduce((a, e) => a + e.amount_cents, 0);
  const digital = total - cash;
  const excess = base - total;

  // The month being looked at, with the salary and bills it had. Goals always go by today's.
  const then = planIn(d, d.month);
  const thenCash = sum(then.expenses.filter((e) => e.paid_by === "cash"));
  const month = { base: then.base, cash: thenCash, digital: sum(then.expenses) - thenCash, excess: then.base - sum(then.expenses) };

  // Extra Income tab: total pay typed for the month; blank means no extra.
  const totalPay = d.pay?.total_pay_cents ?? null;
  const extra = totalPay == null ? 0 : Math.max(0, totalPay - month.base);

  const active = d.accounts.filter((a) => !a.archived);
  const splitBp = active.reduce((s, a) => s + a.extra_split_bp, 0);

  // Logged balances = sum of every month in the Transfer Log.
  const balance = {};
  const byMonth = {};
  for (const t of d.transfers) {
    balance[t.account_id] = (balance[t.account_id] || 0) + t.amount_cents;
    (byMonth[t.month] ||= {})[t.account_id] = t.amount_cents;
  }
  const transferred = { ...balance }; // the Transfers tab alone, for its own totals
  const transferredTotal = Object.values(balance).reduce((a, b) => a + b, 0);

  // Purchases tab: spending out of the Buffer (remainder) account comes off its balance.
  const purchases = d.purchases || [];
  const spent = purchases.filter((p) => p.from_buffer).reduce((s, p) => s + p.amount_cents, 0);
  const remAcct = d.accounts.find((a) => a.is_remainder);
  if (remAcct) balance[remAcct.id] = (balance[remAcct.id] || 0) - spent;
  const logged = transferredTotal - (remAcct ? spent : 0);

  const accounts = active.map((a) => {
    // One split % per account, applied to the excess after expenses and to the extra pay separately.
    const share = (cents) => Math.round((Math.max(0, cents) * a.extra_split_bp) / 10000);
    const regular = share(month.excess);
    const regularNow = share(excess);
    const fromExtra = Math.round((extra * a.extra_split_bp) / 10000);
    const bal = balance[a.id] || 0;
    const goal = a.goal_cents ?? (a.goal_months ? a.goal_months * total : null);
    // Months to reach divides by the regular transfer only.
    const monthsTo = (target) =>
      target == null ? null : bal >= target ? 0 : regularNow > 0 ? Math.ceil((target - bal) / regularNow) : Infinity;
    const milestones = a.goal_months
      ? [a.goal_months, a.stretch_months].filter(Boolean).map((m) => ({ months: m, target: m * total, monthsTo: monthsTo(m * total) }))
      : [];
    return { ...a, regular, fromExtra, planned: regular + fromExtra, balance: bal, goal, monthsToGoal: monthsTo(goal), milestones };
  });

  // Archived accounts get no share, but money still in them counts in the total, so they're listed.
  const archived = d.accounts.filter((a) => a.archived && balance[a.id]).map((a) => ({ id: a.id, name: a.name, balance: balance[a.id] }));

  const actual = d.settings.buffer_actual ?? null;
  return {
    base, total, cash, digital, excess, month, totalPay, extra, splitBp, accounts, archived, logged, byMonth,
    transferred, transferredTotal, purchases, spent,
    plannedTotal: accounts.reduce((s, a) => s + a.planned, 0),
    bufferMin: d.settings.buffer_min ?? null,
    bufferActual: actual,
    unallocated: actual == null ? null : actual - logged,
    thisMonth: byMonth[d.month] || {},
  };
}

/* ---------- rendering ---------- */

let h; // helpers passed in from app.js: api, fmt, toast, monthLabel, reload

const $ = (s) => document.querySelector(s);
const pct = (bp) => `${(bp / 100).toFixed(bp % 100 ? 1 : 0)}%`;
const months = (n) => (n == null ? "—" : n === Infinity ? "never" : n === 0 ? "reached" : `${n} month${n === 1 ? "" : "s"}`);
const dollars = (c) => (c == null ? "" : String(c / 100));

/** Tap-to-edit value: saves, then redraws the tab. */
const editable = (text, label, current, save, type, cls) =>
  tapToEdit(text, label, current, async (v) => {
    await save(v);
    await h.reload();
  }, { type, cls });

function section(title, ...kids) {
  return el("section", { class: "pl-sec" }, el("h2", {}, title), ...kids);
}

function table(head, rows, foot) {
  const tr = (cells, tag) => el("tr", {}, ...cells.map((c, i) => el(tag, { class: i ? "num" : "" }, c)));
  const wrap = el(
    "div",
    { class: "pl-table-wrap" },
    el("table", { class: "pl-table" }, el("thead", {}, tr(head, "th")), el("tbody", {}, ...rows.map((r) => tr(r, "td"))), foot ? el("tfoot", {}, tr(foot, "td")) : null)
  );
  // Still too wide at the smallest readable size: it scrolls sideways.
  return onWidth(wrap, () => shrinkToFit(wrap, () => wrap.scrollWidth, { min: 0.8 }));
}

// A sub-tab's page: the main column, and a narrower one beside it on a laptop.
const cols = (lead, side) => el("div", { class: "cols" }, el("div", { class: "side" }, ...side), el("div", { class: "lead" }, ...lead));

function expenseRow(e) {
  const { fmt, api } = h;
  return el(
    "li",
    { "data-id": e.id },
    el(
      "div",
      { class: "main" },
      editable(e.name, "Expense name", e.name, (v) => api(`/plan/expenses/${e.id}`, { method: "PATCH", body: { name: v } }), "text", "title-btn"),
      el(
        "div",
        { class: "meta" },
        editable(e.category || "add category", "Category", e.category, (v) => api(`/plan/expenses/${e.id}`, { method: "PATCH", body: { category: v } }), "text", "meta-btn"),
        el(
          "button",
          {
            class: "plan meta-btn",
            title: "Switch cash / digital",
            onclick: async () => {
              await api(`/plan/expenses/${e.id}`, { method: "PATCH", body: { paid_by: e.paid_by === "cash" ? "digital" : "cash" } });
              h.reload();
            },
          },
          e.paid_by === "cash" ? "Cash" : "Digital"
        )
      )
    ),
    editable(fmt(e.amount_cents), `Monthly amount for ${e.name}`, dollars(e.amount_cents), (v) =>
      api(`/plan/expenses/${e.id}`, { method: "PATCH", body: { amount: v } }), "money", "amt"
    ),
    el(
      "button",
      {
        class: "del",
        "aria-label": "Delete",
        onclick: async () => {
          if (!confirm(`Remove "${e.name}" from the plan?`)) return;
          await api(`/plan/expenses/${e.id}`, { method: "DELETE" });
          h.reload();
        },
      },
      "×"
    )
  );
}

function addExpenseForm() {
  const { api } = h;
  return el(
    "form",
    {
      class: "panel add",
      onsubmit: onceAtATime(async (form) => {
        const f = new FormData(form);
        await api("/plan/expenses", {
          method: "POST",
          body: { name: f.get("name"), amount: f.get("amount"), category: f.get("category"), paid_by: f.get("paid_by") },
        });
        await showNew($("#budget-plan"), h.reload);
      }),
    },
    el(
      "div",
      { class: "row" },
      el("input", { name: "name", placeholder: "New expense", required: true, maxlength: 80 }),
      el("input", { name: "amount", inputmode: "decimal", placeholder: "Amount", required: true })
    ),
    el(
      "div",
      { class: "row" },
      el("input", { name: "category", placeholder: "Category", maxlength: 40 }),
      el("select", { name: "paid_by" }, el("option", { value: "digital" }, "Digital"), el("option", { value: "cash" }, "Cash")),
      el("button", { class: "primary", type: "submit" }, "Add")
    )
  );
}

function accountRow(a, r) {
  const { fmt } = h;
  const p = a.goal ? Math.max(0, Math.min(100, Math.round((a.balance / a.goal) * 100))) : null;
  const belowMin = a.is_remainder && r.bufferMin != null && a.balance < r.bufferMin;
  return el(
    "li",
    { class: "acct" },
    el("div", { class: "line" }, el("span", { class: "name" }, a.name), el("b", { class: "num" }, fmt(a.balance))),
    p != null ? el("div", { class: "bar", "aria-hidden": "true" }, el("i", { style: `width:${p}%` })) : null,
    el(
      "div",
      { class: "line meta" },
      el("span", {}, `${fmt(a.planned)} a month`),
      a.goal ? el("span", {}, `Goal ${fmt(a.goal)}, ${months(a.monthsToGoal)}`) : null
    ),
    belowMin ? el("div", { class: "meta warn" }, `Below the ${fmt(r.bufferMin)} minimum`) : null
  );
}

function transferForm(r, d) {
  const { fmt, api } = h;
  const inputs = r.accounts.map((a) =>
    el("input", {
      name: String(a.id),
      inputmode: "decimal",
      placeholder: `${dollars(a.planned)} planned`,
      value: r.thisMonth[a.id] != null ? dollars(r.thisMonth[a.id]) : "",
    })
  );
  const loggedTotal = Object.values(r.thisMonth).reduce((a, b) => a + b, 0);
  return el(
    "form",
    {
      class: "panel add",
      "data-form": "transfers",
      onsubmit: onceAtATime(async () => {
        const amounts = {};
        inputs.forEach((i) => (amounts[i.name] = i.value.trim()));
        await api(`/plan/transfers/${d.month}`, { method: "PUT", body: { amounts } });
        h.toast("Transfers saved");
        await h.reload();
      }),
    },
    ...r.accounts.map((a, i) => el("label", { class: "tl-row" }, el("span", {}, a.name), inputs[i])),
    el("div", { class: "tl-row" }, el("span", { class: "muted" }, "This month"), el("b", { class: "num" }, fmt(loggedTotal))),
    el(
      "div",
      { class: "row" },
      el(
        "button",
        {
          type: "button",
          class: "ghost small",
          onclick: () => r.accounts.forEach((a, i) => (inputs[i].value = dollars(a.planned))),
        },
        "Fill planned"
      ),
      el("span", { class: "gap" }),
      el("button", { class: "primary", type: "submit" }, "Save")
    )
  );
}

function history(r, d) {
  const { fmt, monthLabel } = h;
  const ms = Object.keys(r.byMonth).sort().reverse();
  if (!ms.length) return el("p", { class: "hint" }, "Nothing yet");
  const notes = Object.fromEntries(d.notes.map((n) => [n.month, n.note]));
  // Archived accounts keep their column while they have transfers, so the rows add up.
  const cols = d.accounts.filter((a) => !a.archived || r.transferred[a.id]);
  const rows = ms.map((m) => [
    monthLabel(m),
    ...cols.map((a) => (r.byMonth[m][a.id] != null ? fmt(r.byMonth[m][a.id]) : "")),
    fmt(Object.values(r.byMonth[m]).reduce((x, y) => x + y, 0)),
  ]);
  const foot = ["Total", ...cols.map((a) => fmt(r.transferred[a.id] || 0)), fmt(r.transferredTotal)];
  const t = table(["Month", ...cols.map((a) => a.name), "Total"], rows, foot);
  const withNotes = ms.filter((m) => notes[m]);
  return el("div", {}, t, ...withNotes.map((m) => el("p", { class: "hint" }, `${monthLabel(m)}: ${notes[m]}`)));
}

function accountSettings(a) {
  const { api } = h;
  const patch = (body) => api(`/plan/accounts/${a.id}`, { method: "PATCH", body });
  const row = (label, value, promptText, current, field, type) =>
    el("div", { class: "tl-row" }, el("span", {}, label), editable(value, promptText, current, (v) => patch({ [field]: v }), type));
  return el(
    "div",
    { class: "panel acct-edit" },
    el("div", { class: "line" }, el("span", { class: "name" }, a.name + (a.archived ? " (archived)" : ""))),
    row("Name", a.name, "Account name", a.name, "name", "text"),
    row("Split", pct(a.extra_split_bp), "Percent of the excess and of extra pay (0–100)", a.extra_split_bp / 100, "split", "money"),
    row("Goal", a.goal_cents ? h.fmt(a.goal_cents) : "none", "Goal amount (blank for none)", dollars(a.goal_cents), "goal", "money"),
    row("Goal (months)", a.goal_months ?? "none", "Goal as months of expenses (blank for none)", a.goal_months, "goal_months", "number"),
    row("Full goal (months)", a.stretch_months ?? "none", "Bigger milestone, months of expenses (blank for none)", a.stretch_months, "stretch_months", "number"),
    row("Notes", a.notes || "add", "Notes", a.notes, "notes", "text"),
    el(
      "div",
      { class: "row" },
      a.is_remainder
        ? null
        : el("button", { class: "ghost small", onclick: async () => { await patch({ is_remainder: true }); h.reload(); } }, "Make leftover"),
      el("span", { class: "gap" }),
      el("button", { class: "ghost small", onclick: async () => { await patch({ archived: !a.archived }); h.reload(); } }, a.archived ? "Restore" : "Archive")
    )
  );
}

function row(label, value, cls = "") {
  return el("div", { class: `tl-row ${cls}` }, el("span", {}, label), typeof value === "string" ? el("b", { class: "num" }, value) : value);
}

/* Every sub-tab returns [its headline figures, ...the page under them]. */

/* Budget tab: salary, expenses, payment method. */
function budgetTab(d, r, putSetting) {
  const { fmt } = h;
  return [
    figures(
      ["Excess", fmt(r.excess), r.excess < 0 ? "neg" : ""],
      ["Total expenses", fmt(r.total)],
      ["Salary", editable(fmt(r.base), "Monthly salary (base)", dollars(r.base), putSetting("base_salary"), "money")]
    ),
    cols(
      [
        section(
          "Expenses",
          el("ul", { class: "list pl-exp" }, ...(d.expenses.length ? d.expenses.map(expenseRow) : [el("li", { class: "empty" }, "No expenses yet")])),
          el("details", { class: "fold" }, el("summary", {}, "Add expense"), addExpenseForm())
        ),
      ],
      [section("Expense type", row("Cash", fmt(r.cash)), row("Digital", fmt(r.digital)))]
    ),
  ];
}

/* Savings Plan tab: accounts, goals, money flow. */
function savingsTab(d, r, putSetting) {
  const { fmt } = h;
  const remainder = r.accounts.find((a) => a.is_remainder);
  const rem = remainder?.name || "Buffer";
  const goals = r.accounts.filter((a) => a.milestones.length);
  const steps = [
    ["Salary → Main", r.month.base],
    ["Cash out", r.month.cash],
    ["Digital (Main)", r.month.digital],
    [`Excess → ${rem}`, r.month.excess],
    ...r.accounts.filter((a) => !a.is_remainder).map((a) => [`${rem} → ${a.name}`, a.planned]),
    ...(remainder ? [[`Stays in ${rem}`, remainder.planned]] : []),
  ];
  return [
    figures(["All savings", fmt(r.logged)], ["Going in each month", fmt(r.plannedTotal)], [
      `${rem} minimum`,
      editable(r.bufferMin == null ? "none" : fmt(r.bufferMin), `${rem} minimum, don't spend below (blank for none)`, dollars(r.bufferMin), putSetting("buffer_min"), "money"),
    ]),
    cols([section(
      "Accounts",
      el(
        "ul",
        { class: "list" },
        ...r.accounts.map((a) => accountRow(a, r)),
        ...r.archived.map((a) =>
          el(
            "li",
            { class: "acct off" },
            el("div", { class: "line" }, el("span", { class: "name" }, a.name), el("b", { class: "num" }, fmt(a.balance))),
            el("div", { class: "meta" }, "Archived")
          )
        )
      )
    ),
    el(
      "details",
      { class: "fold" },
      el("summary", {}, "Money flow"),
      el("ol", { class: "flow" }, ...steps.map(([label, v]) => el("li", {}, el("span", {}, label), el("b", { class: "num" }, fmt(v)))))
    ),
    el(
      "details",
      { class: "fold" },
      el("summary", {}, "Edit accounts"),
      ...d.accounts.map(accountSettings),
      el(
        "form",
        {
          class: "row",
          onsubmit: onceAtATime(async (form) => {
            await h.api("/plan/accounts", { method: "POST", body: { name: new FormData(form).get("name") } });
            await h.reload();
          }),
        },
        el("input", { name: "name", placeholder: "New savings account", required: true, maxlength: 60 }),
        el("button", { class: "primary", type: "submit" }, "Add")
      )
    ),
    ], goals.map((a) =>
      section(
        `${a.name} goals`,
        table(
          ["Goal", "Target", "Reached in"],
          a.milestones.map((m) => [`${m.months} month${m.months > 1 ? "s" : ""}`, fmt(m.target), months(m.monthsTo)])
        )
      )
    )),
  ];
}

/* Extra Income tab: this month's pay and how it's split. */
function extraTab(d, r) {
  const { fmt, api } = h;
  // The month picked on Transfers; its year shows only when it isn't this one.
  const label = h.monthLabel(d.month);
  const splitMonth = d.month.slice(0, 4) === localMonth().slice(0, 4) ? label.split(" ")[0] : label;
  const split = (a) =>
    editable(pct(a.extra_split_bp), `${a.name}: percent of the excess and of extra pay (0–100)`, a.extra_split_bp / 100, (v) =>
      api(`/plan/accounts/${a.id}`, { method: "PATCH", body: { split: v } }), "money"
    );
  return [
    figures(
      ["Extra pay", fmt(r.extra)],
      [
        "Total pay",
        [
          editable(r.totalPay == null ? "none" : fmt(r.totalPay), "This month's total pay (blank if no extra pay)", dollars(r.totalPay), (v) =>
            api(`/plan/months/${d.month}`, { method: "PUT", body: { total_pay: v } }), "money"
          ),
          payFromCalculator(d, r),
        ],
      ],
      ["Base", fmt(r.month.base)],
      ["Excess", fmt(r.month.excess), r.month.excess < 0 ? "neg" : ""]
    ),
    section(
      `Split for ${splitMonth}`,
      table(
        ["Account", "Split", "Excess", "Extra", "Total"],
        r.accounts.map((a) => [a.name, split(a), fmt(a.regular), fmt(a.fromExtra), el("b", { class: "pl-big" }, fmt(a.planned))])
      ),
      r.splitBp !== 10000 ? el("p", { class: "hint warn" }, `Split is ${pct(r.splitBp)}, not 100%`) : null,
    ),
  ];
}

/** Under Total pay: the Calculator's net pay for this month, one tap to use it. */
function payFromCalculator(d, r) {
  const net = suggestedPay(d.calculator, d.month);
  if (net == null || Math.round(net * 100) === r.totalPay) return null;
  const amount = h.fmt(Math.round(net * 100));
  const use = el("button", { type: "button", class: "link-btn", title: `Net pay for ${h.monthLabel(d.month)} from the Calculator`, onclick: async () => {
    use.disabled = true;
    try {
      await h.api(`/plan/months/${d.month}`, { method: "PUT", body: { total_pay: net } });
      await h.reload();
    } catch {
      use.disabled = false; // api() has said so
    }
  } }, `Use ${amount}`);
  return use;
}

/* Transfer Log tab. */
function logTab(d, r, putSetting) {
  const { fmt, api, monthLabel } = h;
  const rem = r.accounts.find((a) => a.is_remainder)?.name || "Buffer";
  const turn = (delta, label, sign) => el("button", { type: "button", "data-turn": delta, "aria-label": label, onclick: () => h.turnMonth(delta) }, sign);
  const note = d.notes.find((n) => n.month === d.month)?.note;
  return [
    figures(
      [
        `${rem} actual`,
        editable(r.bufferActual == null ? "enter" : fmt(r.bufferActual), "Actual account balance (blank to clear)", dollars(r.bufferActual), putSetting("buffer_actual"), "money"),
      ],
      ["Logged", fmt(r.transferredTotal)],
      r.spent && ["Purchases", `-${fmt(r.spent)}`],
      r.unallocated != null && ["Unallocated", fmt(r.unallocated), r.unallocated < 0 ? "neg" : ""]
    ),
    cols([section("History", history(r, d))], [el(
      "section",
      { class: "pl-sec" },
      el("div", { class: "month-bar" }, el("h2", {}, monthLabel(d.month)), turn(-1, "Previous month", "‹"), turn(1, "Next month", "›")),
      transferForm(r, d),
      row(
        "Note",
        editable(note || "add", `Note for ${monthLabel(d.month)}`, note, (v) => api(`/plan/months/${d.month}`, { method: "PUT", body: { note: v } }))
      )
    )]),
  ];
}

/* Purchases tab: wishlist items ticked off + things bought by hand, all out of the Buffer. */
function purchaseRow(p) {
  const { fmt, api } = h;
  const patch = (body) => api(`/plan-purchases/${p.id}`, { method: "PATCH", body });
  const wish = p.todo_id != null;
  return el(
    "li",
    { class: p.from_buffer ? "" : "off", "data-id": p.id },
    el(
      "div",
      { class: "main" },
      editable(p.name, "What you bought", p.name, (v) => patch({ name: v }), "text", "title-btn"),
      el(
        "div",
        { class: "meta" },
        editable(shortDate(p.date), "Date bought", p.date, (v) => patch({ date: v }), "date", "meta-btn"),
        wish ? el("span", {}, "From your list") : null,
        p.from_buffer ? null : el("span", { class: "muted" }, "Not deducted")
      )
    ),
    editable(p.amount_cents || !wish ? fmt(p.amount_cents) : "add price", `Price paid for ${p.name}`, dollars(p.amount_cents), (v) => patch({ amount: v }), "money", "amt"),
    wish
      ? el(
          "button",
          {
            class: "ghost small deduct",
            title: p.from_buffer ? "Not paid from the Buffer: don't deduct it" : "Paid from the Buffer: deduct it",
            "aria-label": p.from_buffer ? "Don't deduct from Buffer" : "Deduct from Buffer",
            onclick: async () => { await patch({ from_buffer: !p.from_buffer }); h.reload(); },
          },
          p.from_buffer ? "Don't deduct" : "Deduct"
        )
      : el(
          "button",
          {
            class: "del",
            "aria-label": "Delete",
            onclick: async () => {
              if (!confirm(`Remove "${p.name}" from purchases?`)) return;
              await api(`/plan-purchases/${p.id}`, { method: "DELETE" });
              h.reload();
            },
          },
          "×"
        )
  );
}

function shortDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function addPurchaseForm() {
  const { api } = h;
  const today = localDate();
  return el(
    "form",
    {
      class: "panel add",
      "data-form": "purchase",
      onsubmit: onceAtATime(async (form) => {
        const f = new FormData(form);
        await api("/plan-purchases", { method: "POST", body: { name: f.get("name"), amount: f.get("amount"), date: f.get("date") } });
        h.toast("Purchase added");
        await showNew($("#budget-plan"), h.reload);
      }),
    },
    el(
      "div",
      { class: "row" },
      el("input", { name: "name", placeholder: "What you bought", required: true, maxlength: 200 }),
      el("input", { name: "amount", inputmode: "decimal", placeholder: "Amount", required: true })
    ),
    el(
      "div",
      { class: "row" },
      el("input", { name: "date", type: "date", value: today, required: true, "aria-label": "Date bought" }),
      el("button", { class: "primary", type: "submit" }, "Add")
    )
  );
}

function purchasesTab(d, r) {
  const { fmt } = h;
  const remainder = r.accounts.find((a) => a.is_remainder);
  const rem = remainder?.name || "Buffer";
  const ym = localMonth(); // local time, like the purchase dates
  const thisMonth = r.purchases.filter((p) => p.from_buffer && p.date.startsWith(ym)).reduce((s, p) => s + p.amount_cents, 0);
  const noPrice = r.purchases.filter((p) => p.todo_id != null && !p.amount_cents).length;
  return [
    figures(
      [`${rem} balance`, remainder ? fmt(remainder.balance) : "Not set up", remainder && remainder.balance < 0 ? "neg" : ""],
      ["Spent this month", fmt(thisMonth)],
      ["All time", fmt(r.spent)]
    ),
    cols([section(
      "Purchases",
      noPrice ? el("p", { class: "hint warn" }, `${noPrice} need${noPrice > 1 ? "" : "s"} a price`) : null,
      el(
        "ul",
        { class: "list pl-exp pl-buys" },
        ...(r.purchases.length ? r.purchases.map(purchaseRow) : [el("li", { class: "empty" }, "No purchases yet")])
      )
    )], [section("Add purchase", addPurchaseForm())]),
  ];
}

/* Months tab: what each month cost, and the bills and purchases behind the one tapped. */
let picked = null; // YYYY-MM

function monthsTab(d) {
  const { fmt, monthLabel } = h;
  const list = monthHistory(d, localMonth());
  const [now, ...past] = list;
  const detail = el("div", { class: "side" });
  const names = list.map((m) =>
    el("button", { type: "button", class: "plan", title: "See what it went on", onclick: () => {
      pick(m);
      if (matchMedia("(max-width: 859px)").matches) detail.scrollIntoView({ block: "start" }); // it's under the table there
    } }, monthLabel(m.month)));
  function pick(m) {
    picked = m.month;
    names.forEach((b, i) => b.setAttribute("aria-pressed", list[i] === m));
    detail.replaceChildren(...monthDetail(m));
  }
  pick(list.find((m) => m.month === picked) || now);
  return [
    figures(
      ["Spent this month", fmt(now.spent)],
      past.length > 0 && ["Average month", fmt(Math.round(past.reduce((s, m) => s + m.spent, 0) / past.length / 100) * 100)],
      ["Saved this month", fmt(now.saved)]
    ),
    el("div", { class: "cols" }, detail, el("div", { class: "lead" }, section(
      "Months",
      table(["Month", "Pay", "Spent", "Saved"], list.map((m, i) => [names[i], fmt(m.pay), el("b", {}, fmt(m.spent)), fmt(m.saved)]))
    ))),
  ];
}

function monthDetail(m) {
  const { fmt, monthLabel } = h;
  const group = (title, total, items) => [
    el("h3", { class: "line" }, title, el("span", { class: "num" }, fmt(total))),
    ...items.map((e) => row(e.name, fmt(e.amount_cents))),
  ];
  return [section(monthLabel(m.month), ...group("Bills", m.bills, m.expenses), ...group("Purchases", m.bought, m.buys))];
}

let last = null; // the plan drawn last, so switching sub-tabs doesn't fetch it again
let asked = 0;

/** Draws one sub-tab. With reuse, the data already on screen is used if it's the same month and
 *  under five minutes old; every save reloads without it. */
export async function loadPlan(month, sub, helpers, { reuse = false } = {}) {
  h = helpers;
  const turn = ++asked;
  let d = reuse && last?.d.month === month && Date.now() - last.at < 5 * 60_000 ? last.d : null;
  if (!d) {
    d = await h.api(`/plan/${month}`);
    // A newer tap (another month or tab) has taken over: a late answer must not draw over it.
    if (turn !== asked) return;
    last = { d, at: Date.now() };
  }
  const r = compute(d);
  const putSetting = (key) => (v) => h.api(`/plan/settings/${key}`, { method: "PUT", body: { amount: v } });
  // The Budget tab isn't tied to a month.
  // Only the Transfers tab has month arrows; Extra pay and Savings use the month picked there.
  $("#budget-plan").dataset.sub = sub;
  const tabs = { budget: budgetTab, savings: savingsTab, extra: extraTab, log: logTab, buys: purchasesTab, months: monthsTab };
  const [figs, ...page] = (tabs[sub] || budgetTab)(d, r, putSetting).filter(Boolean);
  $("#budget-figs").replaceChildren(figs);
  $("#budget-plan").replaceChildren(...page);
  fillBars($("#budget-plan"));
}
