// Home: the one-glance view. What's spendable in the Buffer, what this month has cost,
// and the next thing to buy. Read-only; every figure links to the
// page where it's edited. Two calls (/plan/:month and /todos), both already used elsewhere.

import { compute } from "./plan.js";
import { affordInOrder, buildTree, buyQueue, localMonth, spendable } from "./money.js";
import { fillBars } from "./motion.js";
import { el, figures } from "./ui.js";
import { welcomeIfNew } from "./welcome.js";

let h; // helpers from app.js: api, fmt, monthLabel, go

const $ = (s) => document.querySelector(s);
const PRIORITY = { 1: "High", 2: "Normal", 3: "Low" };

/** What to buy next. With a buy order: its first item, whether it fits yet or not, then the ones
 *  after it that fit too. Without one: the highest-priority open wish the Buffer covers (ties keep
 *  the list's order: due date, then oldest), or the cheapest if none fit. */
export function nextToBuy(roots, buffer) {
  const status = affordInOrder(roots, buffer);
  const fits = (t) => !!status.get(t.id)?.ok;
  const queue = buyQueue(roots);
  if (queue.length) return { item: queue[0], fits: fits(queue[0]), others: queue.slice(1).filter(fits), inOrder: true };
  const open = roots.filter((r) => r.kind === "wish" && !r.done && r.hasCost && r.left > 0);
  const [item, ...others] = open.filter(fits).sort((a, b) => a.priority - b.priority);
  if (item) return { item, fits: true, others, inOrder: false };
  const cheapest = [...open].sort((a, b) => a.left - b.left)[0];
  return { item: cheapest || null, fits: false, others: [], inOrder: false };
}

function row(label, value, cls = "") {
  return el("div", { class: `tl-row ${cls}` }, el("span", {}, label), el("b", { class: "num" }, value));
}

// The Buffer drawn to scale: what's free to spend, then the minimum that stays put.
function bufferFigures(r, buffer) {
  const { fmt, go } = h;
  const avail = spendable(buffer);
  const free = buffer && buffer.balance > 0 ? Math.max(0, Math.min(100, (avail / buffer.balance) * 100)) : 0;
  return el(
    "button",
    { class: "home-hero", type: "button", onclick: () => go("budget", "savings"), "aria-label": "Open Savings" },
    figures(
      [buffer ? `Available from ${buffer.name}` : "Available", avail == null ? "Not set up" : fmt(avail), avail < 0 ? "neg" : "spend"],
      buffer && [`${buffer.name} balance`, fmt(buffer.balance)],
      buffer && ["Minimum to keep", fmt(buffer.min)],
      ["All savings", fmt(r.logged)]
    ),
    buffer ? el("div", { class: "bar buffer-bar", "aria-hidden": "true" }, el("i", { style: `width:${free}%` })) : null
  );
}

function spending(r, month) {
  const { fmt, go, monthLabel } = h;
  const buys = r.purchases.filter((p) => p.date.startsWith(month));
  const bought = buys.reduce((s, p) => s + p.amount_cents, 0);
  const spent = r.total + bought;
  const saved = Object.values(r.thisMonth).reduce((s, v) => s + v, 0);
  // Share of the salary gone to bills and buys.
  const pctOf = (v) => (r.base > 0 ? Math.max(0, Math.min(100, (v / r.base) * 100)) : 0);
  return el(
    "section",
    {},
    el("h2", {}, `Spent in ${monthLabel(month).split(" ")[0]}`),
    el(
      "button",
      { class: "home-block", type: "button", onclick: () => go("budget", "buys") },
      el("div", { class: "home-big" },
        el("b", { class: "num" }, fmt(spent)),
        r.base > 0 ? el("span", { class: "sub" }, `of ${fmt(r.base)} salary`) : null),
      r.base > 0
        ? el("div", { class: "bar salary-bar", "aria-hidden": "true" },
            el("i", { style: `width:${pctOf(spent)}%` },
              el("i", { class: "bills", style: `flex-grow:${r.total}` }),
              el("i", { class: "buys", style: `flex-grow:${bought}` })))
        : null,
      row(el("span", {}, el("i", { class: "key bills" }), "Bills"), fmt(r.total)),
      row(el("span", {}, el("i", { class: "key buys" }), buys.length ? `${buys.length} purchase${buys.length > 1 ? "s" : ""}` : "Purchases"), fmt(bought)),
      row("Saved", saved ? fmt(saved) : "Not logged", saved ? "" : "muted-val")
    )
  );
}

function nextBuy(roots, buffer) {
  const { fmt, go } = h;
  const avail = spendable(buffer);
  const n = nextToBuy(roots, buffer);
  const body = [];
  if (!n.item) {
    body.push(el("div", { class: "home-empty" }, "Nothing priced on the wishlist"));
  } else {
    const t = n.item;
    body.push(
      el("div", { class: "home-big" }, el("b", {}, t.title), el("span", { class: "sub" }, `${PRIORITY[t.priority]} priority`)),
      row("Price", fmt(t.left)),
      n.fits ? row("Left after buying", fmt(avail - t.left)) : row("Short", fmt(t.left - (avail ?? 0)), "neg-val")
    );
    if (n.others.length) {
      body.push(el("div", { class: "home-also" }, n.inOrder ? "Then" : "Or instead"), ...n.others.slice(0, 4).map((o) => row(o.title, fmt(o.left))));
      if (n.others.length > 4) body.push(el("div", { class: "home-more" }, `${n.others.length - 4} more within reach`));
    }
  }
  return el(
    "section",
    {},
    el("h2", {}, n.fits ? "Next you can afford" : "Next to buy"),
    el("button", { class: "home-block", type: "button", onclick: () => go("todo", n.item && n.item.kind !== "wish" ? "all" : "wish") }, ...body)
  );
}

let asked = 0;

export async function loadHome(helpers) {
  h = helpers;
  const turn = ++asked;
  const month = localMonth();
  const [plan, todos] = await Promise.all([h.api(`/plan/${month}`), h.api("/todos")]);
  if (turn !== asked) return; // a newer load is on its way
  const r = compute(plan);
  const roots = buildTree(todos.items);
  $("#home-figs").replaceChildren(bufferFigures(r, todos.buffer));
  $("#home").replaceChildren(el("div", { class: "home-grid" }, spending(r, month), nextBuy(roots, todos.buffer)));
  fillBars($("#view-home"));
  if (!$("#view-home").hidden) welcomeIfNew(plan, todos, h);
}
