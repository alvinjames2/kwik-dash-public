// kwik·dash front-end. Plain JS, no build step.
// API calls are kept to a minimum (one load per screen) to stay well inside the free limits.

import { loadPlan } from "./plan.js";
import { loadHome } from "./home.js";
import { calculatorSaved, loadCalculator } from "./calculator.js";
import { direction, fillBars, foldAway, glide, lightUp, showNew, slideIn, tick, unfold } from "./motion.js";
import { el, figures, onceAtATime } from "./ui.js";
import { openWelcome } from "./welcome.js";
import { affordInOrder, buildTree, buyPlaces, spendable as bufferSpendable, localDate, localMonth, sortTodos } from "./money.js";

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

let started = false; // the first screen just appears
function show(view) {
  const nav = $(".tabs"), screen = $(`#view-${view}`), page = screen.lastElementChild;
  const dir = started ? direction(nav, (b) => b.dataset.view === view) : 0;
  const opening = !started || dir !== 0;
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v !== screen));
  const paint = () => nav.querySelectorAll("button").forEach((b) => mark(b, b.dataset.view === view));
  started ? glide(nav, paint) : paint();
  started = true;
  location.hash = view;
  if (opening) fillBars(view === "budget" ? $("#budget-plan") : screen, true);
  // A screen opened before still shows its last page while it loads, so it can move at once.
  const drawn = view === "todo" ? todoItems.length > 0 : page.childElementCount > 0;
  if (drawn) slideIn(page, dir);
  const loaded = load(view);
  if (!drawn) loaded.then(() => slideIn(page, dir));
  return loaded;
}

function load(view) {
  return attempt(() => (view === "budget" ? calculatorSaved().then(() => loadBudget()) : view === "todo" ? loadTodos() : view === "calculator" ? loadCalculator({ api, fmt, monthLabel, toast }) : loadHome({ api, fmt, monthLabel, go })));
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
  if (view === "todo" && sub) { todoFilter = sub; localStorage.setItem("todoFilter", sub); if (sub !== "all") $("#todo-form").kind.value = sub; }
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

const rowOf = (id) => document.querySelector(`#view-todo [data-id="${id}"]`);

// Ticking plays at once, while it saves. A main item then closes up on its way to Recently done.
async function setDone(t, li) {
  if (li.dataset.saving) return;
  li.dataset.saving = "1";
  const saved = api(`/todos/${t.id}`, { method: "PATCH", body: { done: !t.done } });
  try {
    await Promise.all([saved, t.done ? null : tick(li)]);
  } catch {
    li.classList.remove("ticking"); // not saved; api() has said so
    delete li.dataset.saving;
    return;
  }
  // A sub-item with open ones below it closes up too, on its way to the bottom of its list.
  const next = li.nextElementSibling;
  if (!t.done && (!t.parent_id || (next && !next.classList.contains("is-done")))) await foldAway(li);
  await loadTodos();
}

async function removeTodo(t) {
  const extra = t.count ? ` and its ${t.count} sub-item${t.count > 1 ? "s" : ""}` : "";
  if (!confirm(`Delete "${t.title}"${extra}?`)) return;
  await api(`/todos/${t.id}`, { method: "DELETE" });
  loadTodos();
}

async function toggleEditor(id, mode) {
  openEditor = openEditor && openEditor.id === id && openEditor.mode === mode ? null : { id, mode };
  if (!openEditor) await foldAway($("#view-todo :is(.editor, .sub-add)"));
  renderTodos();
  if (openEditor) unfold($("#view-todo :is(.editor, .sub-add)"));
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
        await foldAway(f);
        await loadTodos();
        lightUp(rowOf(t.id));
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
        await showNew($("#todo-open"), loadTodos);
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

// The number in front of an item while sorting by buy order: pick its place, 1 = buy first.
function placePicker(t, parent) {
  const place = todoSort.price === "order" && buyAt.get(t.id);
  if (!place) return null;
  const pick = el(
    "select",
    {
      class: "place" + (place.position ? "" : " unset"),
      "data-place": t.id,
      "aria-label": `Buy order in ${parent ? parent.title : `${PRIORITY[t.priority]} priority`}: ${t.title}`,
      title: "Buy order",
      onchange: async () => {
        pick.disabled = true;
        try {
          await api(`/todos/${t.id}/buy-order`, { method: "PUT", body: { position: Number(pick.value) || null } });
          await loadTodos();
        } catch {
          renderTodos(); // not saved: show the old number again
        }
        document.querySelector(`[data-place="${t.id}"]`)?.focus(); // redrawn, so keep the keyboard's place
      },
    },
    el("option", { value: "", selected: !place.position }, "–"),
    ...Array.from({ length: place.last }, (_, i) => el("option", { value: i + 1, selected: place.position === i + 1 }, String(i + 1)))
  );
  return pick;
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
      onclick: async (e) => {
        e.stopPropagation();
        isCollapsed ? collapsed.delete(t.id) : collapsed.add(t.id);
        saveCollapsed();
        if (!isCollapsed) await foldAway(li.querySelector(".kids"));
        renderTodos();
        if (isCollapsed) unfold(rowOf(t.id)?.querySelector(".kids"));
      },
    }, `${t.doneCount} of ${t.count} sub-items done`));
  if (t.url) meta.push(el("a", { href: t.url, target: "_blank", rel: "noopener noreferrer", class: "link", onclick: (e) => e.stopPropagation() }, "Open link"));
  if (t.notes) meta.push(el("span", { class: "note" }, t.notes));

  const li = el(
    "li",
    { class: `node${t.done ? " is-done" : ""}`, "data-id": t.id },
    el(
      "div",
      { class: "item" },
      el("button", {
        class: "check" + (t.done ? " done" : ""),
        "aria-label": `${t.done ? "Mark not done" : t.kind === "wish" ? "Mark bought" : "Mark done"}: ${t.title}`,
        onclick: () => setDone(t, li),
      }),
      placePicker(t, parent),
      el(
        "div",
        { class: "main", onclick: () => toggleEditor(t.id, "edit") },
        el("div", { class: "title" },
          // A real button so the keyboard can open the editor; the tap itself is handled by .main.
          el("button", { type: "button", class: "title-open", "aria-expanded": String(openEditor?.id === t.id && openEditor.mode === "edit") }, el("span", {}, t.title))),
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
// Each button changes its own part (remembered). Price goes by what's still to spend; its third
// setting is the buy-first order you give items by hand.
let todoSort = { prio: "high", price: "high", ...JSON.parse(localStorage.getItem("todoSortV3") || "null") };
let buyAt = new Map(); // item id → { position, last }
function renderSortBtns() {
  document.querySelectorAll("#todo-sort button").forEach((b) => {
    const k = b.dataset.key, by = todoSort[k], name = k === "prio" ? "Priority" : "Price";
    b.textContent = by === "order" ? "Buy order" : `${name}: ${by === "high" ? "high to low" : "low to high"}`;
    b.title = "Tap to change";
  });
}
let buffer = null; // { name, balance, min } from the Budget plan, or null if not set up

// What can be spent: the Buffer balance above its "don't spend below" minimum.
const spendable = () => bufferSpendable(buffer);

// "Can afford" / "Short …" for an open main item with a cost, following the buy order whichever
// way the list is sorted. Parents go by what's left of their total, so sub-items have no label.
let affordable = new Map(); // item id → affordInOrder()
function afford(t) {
  const fit = affordable.get(t.id);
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
  glide($("#todo-filter"), () => document.querySelectorAll("#todo-filter button").forEach((b) => mark(b, b.dataset.filter === todoFilter)));
  renderSortBtns();
  const all = buildTree(todoItems);
  const roots = all.filter((r) => todoFilter === "all" || r.kind === todoFilter);
  buyAt = buyPlaces(all);
  affordable = affordInOrder(all, buffer);
  const open = sortTodos(roots.filter((r) => !r.done), todoSort);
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
    const dir = direction($("#todo-filter"), (x) => x === b);
    todoFilter = b.dataset.filter;
    localStorage.setItem("todoFilter", todoFilter);
    if (todoFilter !== "all") $("#todo-form").kind.value = todoFilter;
    renderTodos();
    slideIn($("#view-todo .lead"), dir);
  })
);

document.querySelectorAll("#todo-sort button").forEach((b) =>
  b.addEventListener("click", () => {
    const k = b.dataset.key;
    const by = todoSort[k];
    todoSort[k] = by === "high" ? "low" : by === "low" && k === "price" ? "order" : "high";
    localStorage.setItem("todoSortV3", JSON.stringify(todoSort));
    renderTodos();
  })
);
renderSortBtns();

// On a phone the add form is just its title until it's used, so the list stays near the top.
$("#todo-form").addEventListener("focusin", (e) => {
  const form = e.currentTarget, more = form.querySelector(".more-fields");
  if (form.classList.contains("open")) return;
  const hidden = !more.offsetHeight; // on a laptop they're always there
  form.classList.add("open");
  if (hidden) unfold(more);
});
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
  await showNew($("#todo-open"), loadTodos);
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

const SUBS = ["budget", "savings", "extra", "log", "buys", "months"];
let budgetSub = SUBS.includes(localStorage.getItem("budgetSub")) ? localStorage.getItem("budgetSub") : "budget";
document.querySelectorAll("#view-budget .subtabs button").forEach((b) =>
  b.addEventListener("click", async () => {
    const dir = direction(subRow, (x) => x === b);
    budgetSub = b.dataset.sub;
    localStorage.setItem("budgetSub", budgetSub);
    if (dir) fillBars($("#budget-plan"), true);
    await attempt(() => loadBudget({ reuse: true }));
    if (budgetSub === b.dataset.sub) slideIn($("#budget-plan"), dir);
  })
);

// The row of Budget tabs scrolls sideways on a phone. Fades the side that has more tabs,
// and keeps the open tab in full view.
const subRow = $("#view-budget .subtabs");
function fadeSubs() {
  subRow.classList.toggle("more-left", subRow.scrollLeft > 2);
  subRow.classList.toggle("more-right", subRow.scrollLeft + subRow.clientWidth < subRow.scrollWidth - 2);
}
function revealSub(smooth) {
  const by = (left) => subRow.scrollBy({ left, behavior: smooth === true && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  const open = subRow.querySelector(".active").getBoundingClientRect(), row = subRow.getBoundingClientRect();
  const edge = 44; // clear of the fade, and shows a bit of the next tab
  if (open.left < row.left + edge) by(open.left - row.left - edge);
  else if (open.right > row.right - edge) by(open.right - row.right + edge);
  fadeSubs();
}
subRow.addEventListener("scroll", fadeSubs, { passive: true });
new ResizeObserver(revealSub).observe(subRow); // first shown, or the phone turned
document.fonts.ready.then(revealSub);

// The budget tab has six pages: Budget, Savings, Extra pay, Transfers, Purchases and Months.
async function loadBudget(opts) {
  glide(subRow, () => subRow.querySelectorAll("button").forEach((b) => mark(b, b.dataset.sub === budgetSub)));
  revealSub(!!opts?.reuse);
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

const currentView = () => (["#budget", "#todo", "#calculator"].includes(location.hash) ? location.hash.slice(1) : "home");

$("#help").addEventListener("click", () => openWelcome({ fmt, go }));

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
