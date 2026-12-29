// Calculator: next month's payslip from the basic salary and overtime hours. The sums are in
// payslip.js; this draws the form and the result. The form is saved per person, and starts at zero.

import { localMonth } from "./money.js";
import { RATES, nextMonth, payslip } from "./payslip.js";
import { unfold } from "./motion.js";
import { editable, el, figures } from "./ui.js";

const $ = (s) => document.querySelector(s);
const HOURS = ["h15", "h2"];
const ONCE = [...HOURS, "advance", "otherTaxed", "otherUntaxed"]; // back to zero for the next month
const SIGNED = ["otherTaxed", "otherUntaxed"];

let h; // helpers from app.js: api, fmt, monthLabel, toast
let form = null; // what's typed in; rates holds only the changed ones
let undo = null; // the form before it moved to the next month
let saving = Promise.resolve();
let pending = 0; // a save waiting for a pause in the typing

const rates = () => ({ ...RATES, ...form.rates });
const gyd = (n) => h.fmt(Math.round(n * 100));
const name = (month) => h.monthLabel(month).split(" ")[0];
const plain = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** What was typed as a number: blank is 0, and null if it isn't one. */
export function typed(text, signed = false) {
  const s = text.replace(/[,$%\s]/g, "");
  const n = s === "" ? 0 : Number(s);
  return Number.isFinite(n) && (signed || n >= 0) && Math.abs(n) <= 1e9 ? n : null;
}

function monthBefore(month) {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

// One at a time, so an older save can't land after a newer one.
function save() {
  clearTimeout(pending);
  pending = 0;
  const now = JSON.parse(JSON.stringify(form));
  const done = saving.then(() => h.api("/calculator", { method: "PUT", body: now }));
  saving = done.catch(() => {}); // api() has said so
  return done;
}

// Saves a moment after the last key, or at once when the app is left.
function saveSoon() {
  clearTimeout(pending);
  pending = setTimeout(quietly, 700);
}
const quietly = () => void save().catch(() => {});
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => document.hidden && pending && quietly());

/** A labelled field. It recalculates and saves while you type. */
function field(label, key, { of = form, shown = of[key] || 0, set = (n) => (of[key] = n), hint = null } = {}) {
  const signed = SIGNED.includes(key);
  const input = el("input", {
    name: key, inputmode: signed ? "text" : "decimal", autocomplete: "off", placeholder: "0", value: shown ? plain(shown) : "",
    oninput: () => {
      const n = typed(input.value, signed);
      input.setAttribute("aria-invalid", n === null);
      if (n === null) return;
      set(n);
      drawResult();
      saveSoon();
    },
    onkeydown: (e) => e.key === "Enter" && input.blur(),
  });
  return el("label", { class: "tl-row" }, el("span", {}, label, hint), input);
}

/** An amount that's the same every month: entered once, then it just shows. Tap it to change it. */
function fixed(label, key, hint = null) {
  const change = async (text) => {
    const n = typed(text);
    if (n === null) {
      h.toast("Enter an amount", true);
      throw new Error("Not an amount");
    }
    const old = form[key];
    form[key] = n;
    try {
      await save();
    } catch (e) {
      form[key] = old;
      throw e;
    }
    draw();
  };
  return el("div", { class: "tl-row" }, el("span", {}, label, hint),
    editable(form[key] ? gyd(form[key]) : "Add", `${label} each month`, form[key] || "", change, { type: "money" }));
}

const small = (text, id) => el("small", { id }, text);

function lastPayslip() {
  const january = nextMonth(form.last).endsWith("-01");
  // The past year of payslips, up to this month's.
  const months = [];
  for (let m = localMonth(); months.length < 13; m = monthBefore(m)) months.push(m);
  if (!months.includes(form.last)) months.push(form.last);
  const pick = el("select", {
    name: "last",
    onchange: () => {
      form.last = pick.value;
      undo = null;
      quietly();
      draw();
    },
  }, ...months.sort().reverse().map((m) => el("option", { value: m, selected: m === form.last }, h.monthLabel(m))));
  return el("section", { class: "pl-sec" },
    el("h2", {}, "Last payslip"),
    el("label", { class: "tl-row" }, el("span", {}, "Month"), pick),
    ...(january
      ? [el("p", { class: "hint" }, "The tax year starts again in January, so no YTD amounts are needed.")]
      : [
          el("p", { class: "hint" }, "Copy these from its YTD columns. PAYE is worked out on the whole year."),
          field("Taxable Erns.", "ytdTaxable"),
          field("Overtime Allowance", "ytdOvertime"),
          field("NIS", "ytdNis"),
          field("PAYE", "ytdPaye"),
        ]));
}

function inputs() {
  return el("div", { class: "side calc-form" },
    el("section", { class: "pl-sec" },
      el("h2", {}, "Your pay"),
      fixed("Basic salary", "basic", small("", "calc-hourly")),
      field("Hours at 1.5", "h15", { hint: small("", "calc-r15") }),
      field("Hours at 2", "h2", { hint: small("", "calc-r2") }),
      fixed("Risk", "risk"),
      fixed("Travel", "travel"),
      fixed("Uniform", "uniform"),
      el("details", { class: "fold", open: !!(form.advance || form.otherTaxed || form.otherUntaxed) },
        el("summary", {}, "One-off amounts"),
        field("Salary advance to repay", "advance"),
        field("Other taxed pay", "otherTaxed"),
        field("Other untaxed pay", "otherUntaxed"),
        el("p", { class: "hint" }, "Use a minus for money taken off."))),
    lastPayslip());
}

const row = (label, value, note, cls = "") =>
  el("div", { class: `tl-row ${cls}` }, el("span", {}, label, note ? small(note) : null), el("b", { class: "num" }, value));

function drawResult() {
  const r = rates(), p = payslip(form, r), month = name(p.month);
  $("#calc-figs").replaceChildren(figures(["Net pay", gyd(p.net)], ["Gross pay", gyd(p.gross)], ["Deductions", gyd(p.deductions)]));
  // The hourly rate under each field, and once hours are typed, what they come to.
  for (const [id, times, comesTo] of [["#calc-hourly", 1, 0], ["#calc-r15", 1.5, p.ot15], ["#calc-r2", 2, p.ot2]])
    $(id).textContent = !p.hourly ? "" : comesTo ? `${gyd(comesTo)} in all` : `${gyd(Math.round(p.hourly * times * 100) / 100)} an hour`;
  const open = $("#calc-how")?.open;

  $("#calc-result").replaceChildren(
    el("h2", {}, `${h.monthLabel(p.month)} payslip`),
    p.alone && form.basic ? el("p", { class: "hint warn" }, "PAYE is only an estimate until you add the YTD amounts from your last payslip.") : "",
    // Only what's worked out; what was typed is in the form beside it.
    row("Gross pay", gyd(p.gross), null, "calc-sum"),
    row("PAYE", gyd(p.paye)),
    row("NIS", gyd(p.nis), p.nisAtCap ? "The most it can be in a month" : null),
    row("Pension", gyd(p.pension), `${plain(r.pension)}% of basic salary`),
    ...(form.advance ? [row("Salary advance", gyd(form.advance))] : []),
    row("Total deductions", gyd(p.deductions), null, "calc-sum"),
    row("Net pay", gyd(p.net), null, "calc-sum calc-net"),
    el("details", { class: "fold", id: "calc-how", open },
      el("summary", {}, "How the PAYE is worked out"),
      row(p.alone ? "Taxable pay" : "Taxable pay this year", gyd(p.ytd.taxable)),
      row("Tax-free overtime", gyd(-p.ytd.overtime)),
      row("Tax-free pay", gyd(-p.free), p.byThird ? "A third of the rest" : `${gyd(r.free)} a month`),
      row("NIS", gyd(-p.ytd.nis)),
      row("Taxed", gyd(p.charged), null, "calc-sum"),
      row(`${plain(r.low)}% tax`, gyd(p.lowTax), `On ${gyd(p.atLow)}`),
      ...(p.atHigh ? [row(`${plain(r.high)}% tax`, gyd(p.highTax), `On ${gyd(p.atHigh)}`)] : []),
      ...(p.paid ? [row("PAYE already paid", gyd(-p.paid))] : []),
      row(`PAYE for ${month}`, gyd(p.paye), null, "calc-sum")),
    el("div", { class: "row calc-next" },
      el("button", { type: "button", class: "ghost", disabled: !form.basic || p.alone, onclick: () => moveOn(p) }, `Save ${month} and start ${name(nextMonth(p.month))}`),
      undo ? el("button", { type: "button", class: "ghost", onclick: moveBack }, "Undo") : ""),
  );
}

// This month becomes the last payslip: its totals are the next one's YTD amounts.
function moveOn(p) {
  undo = form;
  form = { ...form, last: p.month, ytdTaxable: p.ytd.taxable, ytdOvertime: p.ytd.overtime, ytdNis: p.ytd.nis, ytdPaye: p.ytd.paye,
    nets: { ...form.nets, [p.month]: p.net } }; // Extra pay still suggests it
  for (const k of ONCE) form[k] = 0;
  quietly();
  draw();
  scrollTo(0, 0);
  h.toast(`Now on ${h.monthLabel(nextMonth(form.last))}`);
}

function moveBack() {
  form = undo;
  undo = null;
  quietly();
  draw();
}

// Tax and NIS hardly ever change, so they're one line at the very bottom.
function rateLine(editing = false) {
  const r = rates(), changed = Object.keys(form.rates).length > 0;
  const rate = (label, key) => field(label, key, {
    of: form.rates, shown: r[key],
    set: (n) => { if (n === RATES[key]) delete form.rates[key]; else form.rates[key] = n; },
  });
  const swap = (next) => {
    const line = rateLine(next);
    box.replaceWith(line);
    if (next && !editing) unfold(line.querySelector(".rate-fields"));
  };
  const box = el("div", { class: "calc-rates" },
    el("p", { class: "hint" }, `${changed ? "Your own" : RATES.year} rates: PAYE ${plain(r.low)}% and ${plain(r.high)}%, NIS ${plain(r.nis)}%, pension ${plain(r.pension)}%. `,
      el("button", { type: "button", class: "plan", "aria-expanded": String(editing), onclick: () => swap(!editing) }, editing ? "Done" : "Edit")),
    editing
      ? el("div", { class: "rate-fields" },
          rate("Tax-free pay a month", "free"),
          rate("Tax-free overtime a month", "otFree"),
          rate("PAYE %", "low"),
          rate("Higher PAYE %", "high"),
          rate("Higher PAYE starts above", "band"),
          rate("NIS %", "nis"),
          rate("NIS charged on pay up to", "nisCap"),
          rate("Pension % of basic", "pension"),
          el("button", { type: "button", class: "ghost", onclick: () => { form.rates = {}; quietly(); drawResult(); swap(true); } }, `Use the ${RATES.year} rates`))
      : null);
  return box;
}

function draw() {
  $("#calc").replaceChildren(
    el("div", { class: "cols" }, inputs(), el("section", { class: "lead", id: "calc-result" })),
    rateLine());
  drawResult();
}

/** Resolves once everything typed has been saved, so the next screen reads the newest. */
export function calculatorSaved() {
  if (pending) quietly();
  return saving;
}

let asked = 0;
export async function loadCalculator(helpers) {
  h = helpers;
  const turn = ++asked;
  await calculatorSaved(); // what was just typed, before it's read back
  const saved = await h.api("/calculator");
  if (turn !== asked) return; // a newer load is on its way
  form = { last: monthBefore(localMonth()), ...saved, rates: saved.rates || {} };
  draw();
}
