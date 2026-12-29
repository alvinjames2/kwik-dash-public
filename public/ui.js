// Small shared pieces of UI: element builder, forms that can't be sent twice, tap-to-edit fields.

import { savingLabel } from "./motion.js";

export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k); // text is appended as text, never parsed as HTML
  return n;
}

/** Shrinks text that's too wide for its box. The CSS multiplies its font sizes by the variable
 *  `name`; this lowers it from 1 (never under `min`) until used() is no wider than the box.
 *  Amounts vary a lot in length ("GYD 500" to "GYD 1,000,000.50"), so no fixed size fits all. */
export function shrinkToFit(box, used, { name = "--fit", min = 0.4 } = {}) {
  box.style.removeProperty(name);
  let fit = 1;
  // Gaps and labels don't shrink along, so one step may not be enough.
  for (let i = 0; i < 6 && fit > min && used() > box.clientWidth; i++) {
    fit = Math.max(min, fit * Math.min(0.995, box.clientWidth / used()));
    box.style.setProperty(name, fit.toFixed(4));
  }
}

/** Runs fn when the box is first shown, when its width changes, and once the font has loaded. */
export function onWidth(box, fn) {
  let last = 0;
  const run = () => box.clientWidth && fn();
  new ResizeObserver(() => {
    if (box.clientWidth === last) return;
    last = box.clientWidth;
    run();
  }).observe(box);
  document.fonts.ready.then(run);
  return box;
}

// On a phone the big figure has a line to itself; on a laptop they all share one.
function fitFigures(box) {
  const [big, ...rest] = box.children;
  if (!big) return;
  const width = (from, to) => to.getBoundingClientRect().right - from.getBoundingClientRect().left;
  if (getComputedStyle(box).display === "flex") {
    box.style.removeProperty("--fit-big");
    return shrinkToFit(box, () => width(big, box.lastElementChild));
  }
  const text = document.createRange(); // the text itself: its box is as wide as the line below makes it
  text.selectNodeContents(big.lastElementChild);
  shrinkToFit(box, () => text.getBoundingClientRect().width, { name: "--fit-big" });
  if (rest.length) shrinkToFit(box, () => width(rest[0], rest.at(-1)));
}

/** The headline figures in a screen's green band: the first is the big one.
 *  Each is [label, value, class]; value is text or an element (a tap-to-edit figure). */
export function figures(...figs) {
  const box = el("div", { class: "figs" }, ...figs.filter(Boolean).map(([label, value, cls = ""]) =>
    el("div", { class: `fig ${cls}` }, el("div", { class: "label" }, label), el("div", { class: "value" }, value))));
  return onWidth(box, () => fitFigures(box));
}

/** Submit handler that ignores further taps until the first save has finished, so a slow
 *  connection can't add the same thing twice. A failed save has already shown a toast. */
export function onceAtATime(save) {
  let busy = false;
  return async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const form = e.currentTarget;
    const btn = form.querySelector("[type=submit]");
    const finish = savingLabel(form, btn);
    let worked = false;
    if (btn) btn.disabled = true;
    try {
      await save(form);
      worked = true;
    } catch {
      // what was typed stays in the form, ready to try again
    } finally {
      busy = false;
      if (btn) btn.disabled = false;
      finish(worked);
    }
  };
}

const FIELD = {
  money: { inputmode: "decimal" },
  number: { inputmode: "numeric" },
  text: { maxlength: 300 },
  date: { type: "date", required: true },
};

/** A value that turns into a field when tapped. Enter or ✓ saves, Esc or ✕ puts it back.
 *  save(value) must reject if it didn't work; the field then stays open. */
export function editable(text, label, current, save, { type = "text", cls = "" } = {}) {
  const button = el("button", { type: "button", class: `plan ${cls}`, title: label, onclick: open }, text);

  function open() {
    const input = el("input", { ...FIELD[type], "aria-label": label, placeholder: type === "text" ? label : null, value: current ?? "", autocomplete: "off" });
    const close = () => {
      form.replaceWith(button);
      button.focus();
    };
    const form = el(
      "form",
      {
        class: `inline-edit ${type}`,
        onsubmit: onceAtATime(() => save(input.value.trim())),
        onkeydown: (e) => {
          if (e.key === "Escape") close();
        },
      },
      input,
      el("button", { type: "submit", class: "ok", "aria-label": "Save" }, "✓"),
      el("button", { type: "button", class: "no", "aria-label": "Cancel", onclick: close }, "✕")
    );
    button.replaceWith(form);
    input.focus();
    if (type !== "date") input.select();
  }
  return button;
}
