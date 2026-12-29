// The small movements: tabs that glide, bars that fill, forms that slide open.
// Screens are redrawn from scratch after every change, so each helper works out what's different
// between the old and new page itself. All of it is skipped when the phone asks for less motion
// (the CSS side of that is at the end of styles.css).

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const OUT = "cubic-bezier(.16, 1, .3, 1)";

/** A short tick of the phone's vibration. Laptops and iPhones ignore it. */
export function buzz() {
  if (!calm()) navigator.vibrate?.(18);
}

/* ---------- tabs ---------- */

/** Runs mark(), which moves the "active" class in a row of tabs, and glides the highlight from the
 *  old tab to the new one: the front edge shoots ahead, the back catches up, and it settles with a
 *  small bounce. Only a stand-in moves; before and after, the highlight is the tab's own. */
export function glide(row, mark) {
  const running = row.querySelector(".glider");
  const from = row.querySelector("button.active");
  const start = running || from;
  const old = start && { left: start.offsetLeft, width: start.offsetWidth };
  mark();
  const to = row.querySelector("button.active");
  if (!old?.width || !to || to === from || calm()) return;
  running?.remove();

  const a = old.left, b = a + old.width, c = to.offsetLeft, d = c + to.offsetWidth;
  const right = c > a, over = 5;
  const at = (l, r, more) => ({ left: `${l}px`, width: `${r - l}px`, ...more });
  const thin = row.matches("nav") ? ["none", "scaleY(.82)", "scaleY(1.04)", "none"] : ["none", "none", "none", "none"];
  const glider = document.createElement("i");
  glider.className = "glider";
  glider.style.height = `${to.offsetHeight}px`;
  glider.style.top = `${to.offsetTop}px`;
  row.classList.add("gliding");
  row.append(glider);
  const move = glider.animate([
    at(a, b, { transform: thin[0], easing: "cubic-bezier(.3, 0, .3, 1)" }),
    at(right ? a + (c - a) * 0.3 : c - over, right ? d + over : b - (b - d) * 0.3, { transform: thin[1], offset: 0.42, easing: "cubic-bezier(.3, 0, .3, 1)" }),
    at(right ? c + over : c, right ? d : d - over, { transform: thin[2], offset: 0.78, easing: "ease-in-out" }),
    at(c, d, { transform: thin[3] }),
  ], { duration: 480, fill: "forwards" });
  move.onfinish = () => {
    glider.remove();
    row.classList.remove("gliding");
  };
}

/** Which way a row of tabs moves to get to the one that has() picks: 1 right, -1 left, 0 not at all. */
export function direction(row, has) {
  const tabs = [...row.querySelectorAll("button")];
  return Math.sign(tabs.findIndex(has) - tabs.findIndex((b) => b.classList.contains("active")));
}

/** The page comes in from the side its tab is on. */
export function slideIn(page, dir) {
  if (!dir || !page || calm()) return;
  page.animate([{ transform: `translateX(${dir * 64}px)`, opacity: 0.15 }, { transform: "none", opacity: 1 }], { duration: 420, easing: OUT });
}

/* ---------- bars ---------- */

const opened = new WeakMap(); // screen → when its bars began to fill (null: not drawn yet)

/** Fills a screen's bars from empty when it's opened. Call it again after each redraw: a redraw
 *  halfway carries on from the same point, and a later one leaves the bars alone. */
export function fillBars(screen, opening = false) {
  if (opening) opened.set(screen, null);
  if (!opened.has(screen) || calm()) return;
  const bars = screen.querySelectorAll(".bar > i");
  if (!bars.length) return;
  const start = opened.get(screen) ?? performance.now();
  opened.set(screen, start);
  const elapsed = performance.now() - start;
  bars.forEach((bar, i) => {
    const delay = Math.min(i, 6) * 70;
    if (elapsed >= 750 + delay) return;
    bar.animate({ width: ["0%", bar.style.width] }, { duration: 750, delay, easing: OUT, fill: "backwards" }).currentTime = elapsed;
  });
}

/* ---------- things that open and close ---------- */

const flat = { height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px", opacity: 0, overflow: "clip" };
function full(box) {
  const { marginTop, marginBottom, paddingTop, paddingBottom } = getComputedStyle(box);
  return { height: `${box.offsetHeight}px`, marginTop, marginBottom, paddingTop, paddingBottom, opacity: 1, overflow: "clip" };
}

/** Slides open something that was just added to the page. */
export function unfold(box) {
  if (box?.offsetHeight && !calm()) box.animate([{ ...flat }, full(box)], { duration: 280, easing: OUT });
}

/** Slides something shut; it stays shut until the redraw takes it away. */
export async function foldAway(box) {
  if (!box?.offsetHeight || calm()) return;
  box.animate([full(box), { ...flat }], { duration: 200, easing: "ease-in-out", fill: "forwards" });
  await wait(200); // not the animation's own end, which never comes if the box is redrawn first
}

/* ---------- saving ---------- */

/** While a form saves, its button says so (once it takes long enough to notice).
 *  Returns what to call afterwards; if it worked, the button shows a check for a moment. */
export function savingLabel(form, button) {
  if (!button?.classList.contains("primary")) return () => {};
  const label = (button.dataset.label ??= button.textContent);
  const slow = setTimeout(() => (button.textContent = "Saving…"), 150);
  return (worked) => {
    clearTimeout(slow);
    button.textContent = label;
    if (!worked) return;
    // The redraw may have put a new copy of the form in this one's place.
    const shown = form.isConnected ? button : form.dataset.form && document.querySelector(`[data-form="${form.dataset.form}"] button.primary`);
    if (!shown) return;
    shown.dataset.label = label;
    shown.textContent = label === "Add" ? "✓ Added" : "✓ Saved";
    setTimeout(() => {
      if (!shown.disabled) shown.textContent = label;
    }, 1200);
  };
}

const rows = (list) => [...list.querySelectorAll("[data-id]")];

/** Runs load(), which redraws the list, then lights up the rows that weren't there before. */
export async function showNew(list, load) {
  const before = new Set(rows(list).map((r) => r.dataset.id));
  await load();
  rows(list).filter((r) => !before.has(r.dataset.id)).forEach(lightUp);
}

export function lightUp(row) {
  row?.classList.add("lit");
}

/** Plays the tick on a to-do. Resolves when there's been time to see it. */
export async function tick(li) {
  li.classList.add("ticking");
  buzz();
  if (!calm()) await wait(480);
}
