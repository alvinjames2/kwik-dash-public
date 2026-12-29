// Welcome cards: what a new person sees the first time they open an empty dashboard, and
// anyone can reopen from the ? in the header. Swipe or tap Next. Each card shows a
// small copy of the real screen, drawn with the same styles. The figures are one made-up month
// that adds up from card to card.

import { el } from "./ui.js";

const SEEN = "welcomeSeen"; // kept per phone; an empty dashboard is the other half of the test

/** Nothing typed in yet: no salary, bills, savings, purchases or items. */
export const isBlank = (plan, todos) =>
  !plan.settings.base_salary && ![plan.expenses, plan.transfers, plan.purchases, todos.items].some((list) => list?.length);

const row = (label, value) => el("div", { class: "tl-row" }, el("span", {}, label), el("b", { class: "num" }, value));
const bar = (percent, cls = "") => el("div", { class: `bar ${cls}` }, el("i", { style: `width:${percent}%` }));

// The green band's headline figure with a sheet over it, like every screen in the app.
const screen = (label, value, cls, sheet, under = null) => [
  el("div", { class: "w-fig" }, el("span", {}, label), el("b", { class: `num ${cls}` }, value), under),
  el("div", { class: "w-sheet" }, ...sheet),
];

function wish(place, title, price, status, short) {
  return el("li", {}, el("div", { class: "item" },
    el("span", { class: "check" }),
    el("span", { class: "place" }, place),
    el("div", { class: "main" }, el("div", { class: "title" }, title)),
    el("div", { class: "cost" }, el("b", {}, price), el("span", { class: `afford ${short ? "short" : "ok"}` }, status))));
}

const account = (name, percent, amount) => el("div", { class: "acct" },
  el("div", { class: "line" }, el("span", { class: "name" }, name, el("small", {}, `${percent}%`)), el("b", { class: "num" }, amount)),
  bar(percent));

const isPhone = () => matchMedia("(pointer: coarse)").matches;
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

function cards(fmt) {
  const gyd = (n) => fmt(n * 100);
  const list = [
    {
      title: "See what you can spend",
      text: "Kwik puts your budget, savings and wishlist in one place. It never touches your bank: you type in the numbers and it does the sums. The figures on these cards are examples.",
      art: screen("Available from Buffer", gyd(60000), "spend", [
        el("h3", {}, "Next you can afford"),
        el("div", { class: "home-big" }, el("b", {}, "Headphones")),
        row("Price", gyd(25000)),
        row("Left after buying", gyd(35000)),
      ], bar(40, "buffer-bar")),
    },
    {
      title: "Start with your salary and bills",
      text: "On Budget, tap the underlined amount to enter your salary. Then add each monthly bill. What’s left over is your excess.",
      art: screen("Excess", gyd(120000), "", [
        row("Salary", el("span", { class: "w-under" }, gyd(300000))),
        row("Rent", gyd(120000)),
        row("Groceries", gyd(45000)),
        row("Phone", gyd(15000)),
      ]),
    },
    {
      title: "Share it between your savings",
      text: "On Savings, open Edit accounts and give each one a split. You buy things from Buffer, so also set a Buffer minimum: the amount you never want to spend.",
      art: screen("Excess to share", gyd(120000), "", [
        account("Buffer", 50, gyd(60000)),
        account("Emergency", 30, gyd(36000)),
        account("Holiday", 20, gyd(24000)),
      ]),
    },
    {
      title: "Put your wishlist in order",
      text: "On To-do, add what you want to buy. Tap Price until it says Buy order, then number your items. Tick one when you’ve bought it and the cost comes off Buffer.",
      art: screen("Available from Buffer", gyd(60000), "spend", [
        el("ul", { class: "list tree" },
          wish("1", "Headphones", gyd(25000), "Can afford"),
          wish("2", "Desk chair", gyd(30000), "Can afford"),
          wish("3", "Air fryer", gyd(40000), `Short ${gyd(35000)}`, true)),
      ]),
    },
    {
      title: "Save transfers each month",
      text: "After payday, move the money between your real accounts. Then open Transfers, tap Fill planned and Save. Your balances only go up once you’ve saved.",
      art: screen("Moved this month", gyd(120000), "", [
        ...[["Buffer", "60000"], ["Emergency", "36000"], ["Holiday", "24000"]].map(([name, amount]) =>
          el("div", { class: "tl-row" }, el("span", {}, name), el("span", { class: "w-field num" }, amount))),
        el("div", { class: "row w-buttons" }, el("span", { class: "w-ghost" }, "Fill planned"), el("span", { class: "gap" }), el("span", { class: "w-primary" }, "Save")),
      ]),
    },
  ];
  if (isPhone() && !isInstalled()) list.push({
    title: "Put it on your phone",
    text: isApple()
      ? "In Safari, tap Share, then Add to Home Screen. Kwik then opens like any other app."
      : "In Chrome, open the menu, then tap Add to Home screen or Install app. Kwik then opens like any other app.",
    art: [el("div", { class: "w-phone" },
      ...Array.from({ length: 12 }, (_, i) => i === 5
        ? el("div", { class: "w-app" }, el("img", { src: "/icons/icon-192.png", alt: "", width: 60, height: 60 }), "kwik·dash")
        : el("i")))],
  });
  return list;
}

/** Shows the cards by themselves, once, to someone whose dashboard is still empty. */
export function welcomeIfNew(plan, todos, helpers) {
  if (!localStorage.getItem(SEEN) && isBlank(plan, todos)) openWelcome(helpers, true);
}

export function openWelcome({ fmt, go }, isNew = false) {
  if (document.querySelector(".welcome")) return; // Home was drawn again behind the cards
  const list = cards(fmt);
  const last = list.length - 1;
  let at = 0;

  const slides = list.map((c) => el("section", { class: "w-card" },
    el("div", { class: "w-art", "aria-hidden": "true" }, ...c.art),
    el("div", { class: "w-text" }, el("h2", {}, c.title), el("p", {}, c.text))));
  const track = el("div", { class: "w-track", tabindex: -1 }, ...slides);
  const dots = list.map(() => el("i"));
  const said = el("span", { class: "sr", role: "status" });
  const back = el("button", { type: "button", class: "ghost", onclick: () => turn(at - 1) }, "Back");
  const next = el("button", { type: "button", class: "primary", onclick: () => (at < last ? turn(at + 1) : finish()) });
  const box = el("dialog", { class: "welcome", "aria-label": "How Kwik works" },
    el("div", { class: "w-top" }, el("div", { class: "brand" }, "kwik", el("i")), el("a", { class: "w-guide", href: "/guide" }, "Full guide"), el("button", { type: "button", class: "w-skip", onclick: () => box.close() }, isNew ? "Skip" : "Close")),
    track,
    el("div", { class: "w-foot" }, back, el("div", { class: "w-dots", "aria-hidden": "true" }, ...dots), next, said));

  function paint() {
    dots.forEach((d, i) => d.classList.toggle("on", i === at));
    slides.forEach((s, i) => s.setAttribute("aria-hidden", i !== at));
    if (at === 0 && document.activeElement === back) next.focus(); // Back is about to disappear
    back.style.visibility = at ? "visible" : "hidden";
    next.textContent = at < last ? "Next" : isNew ? "Start" : "Done";
    said.textContent = `Card ${at + 1} of ${list.length}`;
  }
  function turn(i) {
    at = Math.max(0, Math.min(last, i));
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left: at * track.clientWidth, behavior: calm ? "auto" : "smooth" });
    paint();
  }
  function finish() {
    box.close();
    if (isNew) go("budget", "budget");
  }

  // A swipe moves the row itself; once it settles, the dots and buttons catch up.
  let settle;
  track.addEventListener("scroll", () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      const i = Math.round(track.scrollLeft / track.clientWidth);
      if (i !== at) { at = i; paint(); }
    }, 90);
  }, { passive: true });
  const turned = new ResizeObserver(() => (track.scrollLeft = at * track.clientWidth)); // phone turned
  box.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); turn(at + (e.key === "ArrowRight" ? 1 : -1)); }
  });
  // Skip, the last button, Esc and the phone's back gesture all end up here.
  box.addEventListener("close", () => {
    clearTimeout(settle);
    turned.disconnect();
    box.remove();
    if (isNew) localStorage.setItem(SEEN, "1");
  });

  document.body.append(box);
  paint();
  box.showModal();
  next.focus({ focusVisible: false });
  turned.observe(track);
}
