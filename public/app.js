// kwik·dash front-end. Plain JS, no build step.
// API calls are kept to a minimum (one load per screen) to stay well inside the free limits.

import { loadPlan } from "./plan.js";
import { loadHome } from "./home.js";
import { el, figures, onceAtATime } from "./ui.js";
import { buildTree, spendable as bufferSpendable, affordStatus, localDate, localMonth, sortTodos } from "./money.js";

const $ = (s) => document.querySelector(s);
let currency = localStorage.getItem("currency") || "GYD";
let curMonth = localMonth();

/* ---------- helpers ---------- */

async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      ...opts,
      redirect: "manual",
      headers: { "content-type": "application/json", ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    toast(navigator.onLine && $("#offline").hidden ? "Network error" : "Offline: can't save", true);
    throw new Error("No connection");
  }
  noteOffline(res.headers.get("x-kwik-offline"));
  // Access session expired → Access redirects to its login page. Reload to sign in again.
  // Only once a minute: if signing in didn't help, reloading again and again won't either.
  if (res.type === "opaqueredirect" || res.status === 401) {
    if (Date.now() - Number(sessionStorage.getItem("authReload") || 0) > 60_000) {
      sessionStorage.setItem("authReload", Date.now());
      location.reload();
    }
    throw new Error("Couldn't sign you in");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    toast(data.error || `Error ${res.status}`, true);
    throw new Error(data.error || `Error ${res.status}`);
  }
  return data;
}

const fmt = (cents) =>
  new Intl.NumberFormat("en-GY", { style: "currency", currency, maximumFractionDigits: cents % 100 ? 2 : 0 }).format(
    cents / 100
  );

const today = () => localDate();

// The service worker (sw.js) answers from the phone's saved copy when the network is down,
// and marks those answers with x-kwik-offline = when the copy was saved.
function noteOffline(savedAt) {
  const bar = $("#offline");
  if (!savedAt) {
    bar.hidden = true;
    return;
  }
  const d = new Date(savedAt);
  const when = isNaN(d)
    ? ""
    : ` · saved ${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  bar.querySelector("span").textContent = savedAt === "none" ? "Offline" : `Offline${when}`;
  bar.hidden = false;
}

let toastTimer;
function toast(msg, error = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "show" + (error ? " error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), 2500);
}

/* ---------- tabs ---------- */

// Highlights the chosen button in a group, for eyes and for screen readers.
function mark(button, on) {
  button.classList.toggle("active", on);
  button.setAttribute("aria-pressed", on);
}

function show(view) {
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
  document.querySelectorAll(".tabs button").forEach((b) => mark(b, b.dataset.view === view));
  location.hash = view;
  return attempt(() => (view === "budget" ? loadBudget() : view === "todo" ? loadTodos() : loadHome({ api, fmt, monthLabel, go })));
}

// Runs a screen's load. If it fails, says so in a bar with a Try again button instead of
// leaving the screen blank.
let attempts = 0;
async function attempt(load) {
  const bar = $("#load-error");
  const turn = ++attempts;
  try {
    await load();
    if (turn === attempts) bar.hidden = true;
  } catch (e) {
    console.error(e);
    if (turn !== attempts) return; // something newer is loading; it has the say
    bar.querySelector("span").textContent = `Couldn't load this. ${e.message}`;
    bar.hidden = false;
  }
}

// Jump from a Home card to the page behind it: a Budget sub-tab or a To-do filter.
function go(view, sub) {
  if (view === "budget" && sub) { budgetSub = sub; localStorage.setItem("budgetSub", sub); }
  if (view === "todo" && sub) { todoFilter = sub; localStorage.setItem("todoFilter", sub); $("#todo-form").kind.value = sub; }
  show(view);
  scrollTo(0, 0);
}
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));

/* ---------- todos + wishlist ---------- */

let todoFilter = localStorage.getItem("todoFilter") || "all";
const collapsed = new Set(JSON.parse(localStorage.getItem("todoCollapsed") || "[]"));
let openEditor = null; // { id, mode: "edit" | "sub" }

function dueLabel(d) {
  if (!d) return null;
  const t = today();
  if (d === t) return ["today", "Due today"];
  const [y, m, day] = d.split("-").map(Number);
  const when = new Date(y, m - 1, day).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.slice(0, 4) !== t.slice(0, 4) && { year: "numeric" }) });
  return d < t ? ["overdue", `Overdue since ${when}`] : ["", `Due ${when}`];
}

async function patchTodo(id, body) {
  await api(`/todos/${id}`, { method: "PATCH", body });
  await loadTodos();
}

async function removeTodo(t) {
  const extra = t.count ? ` and its ${t.count} sub-item${t.count > 1 ? "s" : ""}` : "";
  if (!confirm(`Delete "${t.title}"${extra}?`)) return;
  await api(`/todos/${t.id}`, { method: "DELETE" });
  loadTodos();
}

function toggleEditor(id, mode) {
  openEditor = openEditor && openEditor.id === id && openEditor.mode === mode ? null : { id, mode };
  renderTodos();
}

function editForm(t) {
  const f = el(
    "form",
    {
      class: "panel add editor",
      onsubmit: onceAtATime(async () => {
        const d = new FormData(f);
        await api(`/todos/${t.id}`, { method: "PATCH", body: {
          title: d.get("title"),
          kind: d.get("kind"),
          cost: d.get("cost"),
          url: d.get("url"),
          due_date: d.get("due_date") || null,
          priority: Number(d.get("priority")),
          notes: d.get("notes"),
        } });
        openEditor = null; // only once it's saved, so a failed save keeps the form
        await loadTodos();
      }),
    },
    el("div", { class: "row" },
      el("select", { name: "kind", "aria-label": "Type" },
        el("option", { value: "task", selected: t.kind === "task" }, "To-do"),
        el("option", { value: "wish", selected: t.kind === "wish" }, "Wish")),
      el("input", { name: "title", value: t.title, required: true, maxlength: 200 })),
    el("div", { class: "row" },
      el("input", { name: "cost", inputmode: "decimal", placeholder: "Cost", value: t.cost_cents != null ? t.cost_cents / 100 : "" }),
      el("input", { name: "due_date", type: "date", value: t.due_date || "" }),
      el("select", { name: "priority", "aria-label": "Priority" },
        ...[[1, "High"], [2, "Normal"], [3, "Low"]].map(([v, l]) => el("option", { value: v, selected: t.priority === v }, l)))),
    el("input", { name: "url", type: "url", placeholder: "Link", value: t.url || "", maxlength: 1000 }),
    el("textarea", { name: "notes", placeholder: "Notes", maxlength: 2000, rows: 2 }, t.notes || ""),
    el("div", { class: "row end" },
      el("button", { type: "button", class: "ghost danger", onclick: () => removeTodo(t) }, "Delete"),
      el("button", { type: "button", class: "ghost", onclick: () => toggleEditor(t.id, "sub") }, "Add sub-item"),
      el("span", { class: "gap" }),
      el("button", { type: "button", class: "ghost", onclick: () => toggleEditor(t.id, "edit") }, "Cancel"),
      el("button", { type: "submit", class: "primary" }, "Save"))
  );
  return f;
}

function subForm(t) {
  const f = el(
    "form",
    {
      class: "row sub-add",
      onsubmit: onceAtATime(async () => {
        const d = new FormData(f);
        collapsed.delete(t.id);
        saveCollapsed();
        await api("/todos", { method: "POST", body: { parent_id: t.id, title: d.get("title"), cost: d.get("cost") } });
        await loadTodos();
        // keep the box open for adding several sub-items in a row
        document.querySelector(`[data-sub-for="${t.id}"] input[name=title]`)?.focus();
      }),
    },
    el("input", { name: "title", placeholder: "Sub-item…", required: true, maxlength: 200, autocomplete: "off" }),
    el("input", { name: "cost", inputmode: "decimal", placeholder: "Cost", class: "cost-in" }),
    el("button", { type: "submit", class: "primary" }, "Add")
  );
  f.dataset.subFor = t.id;
  return f;
}

const saveCollapsed = () => localStorage.setItem("todoCollapsed", JSON.stringify([...collapsed]));

const PRIORITY = { 1: "High", 2: "Normal", 3: "Low" };

function costCell(t) {
  if (!t.hasCost) return null;
  const partly = t.kids.length && t.left !== t.total && !t.done;
  return el(
    "div",
    { class: "cost" },
    el("b", {}, fmt(partly ? t.left : t.total)),
    partly ? el("small", {}, `left of ${fmt(t.total)}`) : t.kids.length && t.cost_cents ? el("small", {}, `incl. ${fmt(t.cost_cents)} own`) : null,
    afford(t)
  );
}

// parent: the item this one sits under. A sub-item only names its type or priority when it
// differs from its parent's (Normal goes unsaid); a top-level item's priority is the heading it's listed under.
function todoNode(t, parent = null) {
  const due = dueLabel(t.due_date);
  const isCollapsed = collapsed.has(t.id);
  const meta = [];
  if (parent ? t.kind !== parent.kind : todoFilter === "all") meta.push(el("span", {}, t.kind === "wish" ? "Wish" : "To-do"));
  if (parent && !t.done && t.priority !== 2 && t.priority !== parent.priority) meta.push(el("span", {}, `${PRIORITY[t.priority]} priority`));
  if (due && !t.done) meta.push(el("span", { class: due[0] }, due[1]));
  if (t.kids.length)
    meta.push(el("button", {
      type: "button",
      class: "twist" + (isCollapsed ? "" : " open"),
      "aria-expanded": String(!isCollapsed),
      onclick: (e) => {
        e.stopPropagation();
        isCollapsed ? collapsed.delete(t.id) : collapsed.add(t.id);
        saveCollapsed();
        renderTodos();
      },
    }, `${t.doneCount} of ${t.count} sub-items done`));
  if (t.url) meta.push(el("a", { href: t.url, target: "_blank", rel: "noopener noreferrer", class: "link", onclick: (e) => e.stopPropagation() }, "Open link"));
  if (t.notes) meta.push(el("span", { class: "note" }, t.notes));

  const li = el(
    "li",
    { class: `node${t.done ? " is-done" : ""}` },
    el(
      "div",
      { class: "item" },
      el("button", {
        class: "check" + (t.done ? " done" : ""),
        "aria-label": `${t.done ? "Mark not done" : t.kind === "wish" ? "Mark bought" : "Mark done"}: ${t.title}`,
        onclick: () => patchTodo(t.id, { done: !t.done }),
      }),
      el(
        "div",
        { class: "main", onclick: () => toggleEditor(t.id, "edit") },
        el("div", { class: "title" },
          // A real button so the keyboard can open the editor; the tap itself is handled by .main.
          el("button", { type: "button", class: "title-open", "aria-expanded": String(openEditor?.id === t.id && openEditor.mode === "edit") }, t.title)),
        meta.length ? el("div", { class: "meta" }, ...meta) : null
      ),
      costCell(t),
      // On a phone these two are in the editor instead, so the title keeps its room.
      el("button", { class: "del", "aria-label": `Add sub-item to ${t.title}`, title: "Add sub-item", onclick: () => toggleEditor(t.id, "sub") }, "+"),
      el("button", { class: "del", "aria-label": `Delete ${t.title}`, title: "Delete", onclick: () => removeTodo(t) }, "×")
    )
  );
  if (openEditor?.id === t.id) li.append(openEditor.mode === "edit" ? editForm(t) : subForm(t));
  if (t.kids.length && !isCollapsed) li.append(el("ul", { class: "list tree kids" }, ...t.kids.map((k) => todoNode(k, t))));
  return li;
}

// The open list is always sorted by priority first, so each priority gets a heading once
// instead of a label on every row.
function byPriority(open) {
  return open.flatMap((t, i) => [
    ...(i && open[i - 1].priority === t.priority ? [] : [el("li", { class: `group p${t.priority}` }, el("h3", {}, `${PRIORITY[t.priority]} priority`))]),
    todoNode(t),
  ]);
}

let todoItems = [];
// Both sorts apply at once: priority groups first, then price within each group.
// Each button flips its own direction (remembered). Price goes by what's still to spend.
let todoSort = { prio: "high", price: "high", ...JSON.parse(localStorage.getItem("todoSortV3") || "null") };
const sortOpen = (list) => sortTodos(list, todoSort);
function renderSortBtns() {
  document.querySelectorAll("#todo-sort button").forEach((b) => {
    const k = b.dataset.key, high = todoSort[k] === "high", name = k === "prio" ? "Priority" : "Price";
    b.textContent = `${name}: ${high ? "high to low" : "low to high"}`;
    b.title = "Tap to flip";
  });
}
let buffer = null; // { name, balance, min } from the Budget plan, or null if not set up

// What can be spent: the Buffer balance above its "don't spend below" minimum.
const spendable = () => bufferSpendable(buffer);

// "Can afford" / "Short by …" for an open item with a cost; parents go by what's left of their total.
function afford(t) {
  const fit = affordStatus(t, buffer);
  if (!fit) return null;
  return fit.ok ? el("span", { class: "afford ok" }, "Can afford") : el("span", { class: "afford short" }, `Short ${fmt(fit.short)}`);
}

function bufferFig() {
  if (!buffer) return ["Available", "No Buffer set up"];
  return [
    `Available from ${buffer.name}`,
    [
      fmt(spendable()),
      el(
        "button",
        { class: "link-btn", title: "Change the minimum on Budget › Savings", onclick: () => go("budget", "savings") },
        `After ${fmt(buffer.min)} minimum`
      ),
    ],
    spendable() < 0 ? "neg" : "spend",
  ];
}

function renderTodos() {
  document.querySelectorAll("#todo-filter button").forEach((b) => mark(b, b.dataset.filter === todoFilter));
  const roots = buildTree(todoItems).filter((r) => todoFilter === "all" || r.kind === todoFilter);
  const open = sortOpen(roots.filter((r) => !r.done));
  const done = roots.filter((r) => r.done).sort((a, b) => (b.completed_at || "").localeCompare(a.completed_at || ""));

  const left = open.reduce((a, r) => a + r.left, 0);
  const total = open.reduce((a, r) => a + r.total, 0);
  const wishLeft = open.filter((r) => r.kind === "wish").reduce((a, r) => a + r.left, 0);
  // One headline figure; the others only show when they'd say something different.
  const figs = [[todoFilter === "wish" ? "Still to buy" : "Still to spend", fmt(left)]];
  if (total !== left) figs.push(["Planned total", fmt(total)]);
  if (todoFilter === "all" && wishLeft && wishLeft !== left) figs.push(["Wishlist left", fmt(wishLeft)]);
  $("#todo-stats").replaceChildren(figures(...figs, bufferFig()));
  $("#open-count").textContent = open.length || "";
  $("#todo-open").replaceChildren(
    ...(open.length ? byPriority(open) : [el("li", { class: "empty" }, "Nothing open")])
  );
  $("#todo-done").replaceChildren(...done.map((t) => todoNode(t)));
  if (openEditor) document.querySelector(".editor input[name=title], .sub-add input[name=title]")?.focus();
}

let todosAsked = 0;
async function loadTodos() {
  const turn = ++todosAsked;
  const data = await api("/todos");
  if (turn !== todosAsked) return; // a newer load is on its way
  ({ items: todoItems, buffer } = data);
  renderTodos();
}

document.querySelectorAll("#todo-filter button").forEach((b) =>
  b.addEventListener("click", () => {
    todoFilter = b.dataset.filter;
    localStorage.setItem("todoFilter", todoFilter);
    if (todoFilter !== "all") $("#todo-form").kind.value = todoFilter;
    renderTodos();
  })
);

document.querySelectorAll("#todo-sort button").forEach((b) =>
  b.addEventListener("click", () => {
    const k = b.dataset.key;
    todoSort[k] = todoSort[k] === "high" ? "low" : "high";
    localStorage.setItem("todoSortV3", JSON.stringify(todoSort));
    renderSortBtns();
    renderTodos();
  })
);
renderSortBtns();

// On a phone the add form is just its title until it's used, so the list stays near the top.
$("#todo-form").addEventListener("focusin", (e) => e.currentTarget.classList.add("open"));
document.addEventListener("click", (e) => {
  const form = $("#todo-form");
  if (!form.contains(e.target) && !form.elements.title.value) form.classList.remove("open");
});

$("#todo-form").addEventListener("submit", onceAtATime(async (form) => {
  const f = new FormData(form);
  await api("/todos", {
    method: "POST",
    body: {
      kind: f.get("kind"),
      title: f.get("title"),
      cost: f.get("cost"),
      url: f.get("url"),
      due_date: f.get("due_date") || null,
      priority: Number(f.get("priority")),
    },
  });
  const kind = form.kind.value;
  form.reset();
  form.kind.value = kind;
  form.elements.title.focus();
  await loadTodos();
}));

/* ---------- budget ---------- */

function monthLabel(m) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
function shiftMonth(m, delta) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const SUBS = ["budget", "savings", "extra", "log", "buys"];
let budgetSub = SUBS.includes(localStorage.getItem("budgetSub")) ? localStorage.getItem("budgetSub") : "budget";
document.querySelectorAll("#view-budget .subtabs button").forEach((b) =>
  b.addEventListener("click", () => {
    budgetSub = b.dataset.sub;
    localStorage.setItem("budgetSub", budgetSub);
    attempt(() => loadBudget({ reuse: true }));
  })
);

// The budget tab has five pages: Budget, Savings, Extra pay, Transfers and Purchases.
async function loadBudget(opts) {
  document.querySelectorAll("#view-budget .subtabs button").forEach((b) => mark(b, b.dataset.sub === budgetSub));
  // One shared month: the Transfers arrows pick it, and Extra pay and Savings follow it.
  return loadPlan(curMonth, budgetSub, { api, fmt, toast, monthLabel, reload: () => attempt(loadBudget), turnMonth }, opts);
}

// The arrows beside the month on Transfers.
async function turnMonth(delta) {
  curMonth = shiftMonth(curMonth, delta);
  await attempt(loadBudget);
  document.querySelector(`.month-bar button[data-turn="${delta}"]`)?.focus(); // redrawn, so keep the keyboard's place
}

/* ---------- theme ---------- */

function paintThemeToggle() {
  const dark = document.documentElement.dataset.theme === "dark";
  const b = $("#theme-toggle");
  b.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  b.querySelector(".theme-label").textContent = dark ? "Light" : "Dark";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0f6147" : "#137453";
}
$("#theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("theme", next);
  paintThemeToggle();
});
paintThemeToggle();

const currentView = () => (["#budget", "#todo"].includes(location.hash) ? location.hash.slice(1) : "home");

/* ---------- installable app + offline ---------- */

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
// Back online: reload the current screen so the offline bar goes away and the data is fresh.
window.addEventListener("online", () => {
  if (!$("#offline").hidden || !$("#load-error").hidden) start();
});
$("#offline button").addEventListener("click", () => location.reload());
$("#load-error button").addEventListener("click", () => start());

/* ---------- start ---------- */

// The screen and the account load side by side; the screen doesn't wait for the account.
async function start() {
  show(currentView());
  try {
    const me = await api("/me");
    $("#who").textContent = me.email;
    sessionStorage.removeItem("authReload"); // signed in fine
    if (me.currency && me.currency !== currency) {
      currency = me.currency;
      localStorage.setItem("currency", currency);
      show(currentView());
    }
  } catch {
    // the screen's own load shows what went wrong
  }
}
start();
