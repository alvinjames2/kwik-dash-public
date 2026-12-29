// Calculator tab: keeps what was typed in, so it's there on every device. The payslip itself is
// worked out in public/payslip.js.
import { Hono } from "hono";
import type { AppEnv } from "./types";
import { BadRequest, body, month } from "./validate";

const calculator = new Hono<AppEnv>();

const FIELDS = ["basic", "h15", "h2", "risk", "travel", "uniform", "advance", "ytdTaxable", "ytdOvertime", "ytdNis", "ytdPaye"];
const SIGNED = ["otherTaxed", "otherUntaxed"]; // money taken off is typed with a minus
const RATES = ["free", "otFree", "low", "high", "band", "nis", "nisCap", "pension"];

function numbers(from: Record<string, unknown>, fields: string[], signed = false) {
  const out: Record<string, number> = {};
  for (const f of fields) {
    const v = from[f];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e9 || (v < 0 && !signed)) throw new BadRequest(`${f} must be a number`);
    out[f] = v;
  }
  return out;
}

// Net pay of the months already saved, for Extra pay to suggest. Only the newest year is kept.
function nets(from: unknown) {
  const all = Object.entries(from && typeof from === "object" ? from : {}).sort(([a], [b]) => b.localeCompare(a)).slice(0, 12);
  for (const [m] of all) month(m);
  return numbers(Object.fromEntries(all), all.map(([m]) => m), true);
}

calculator.get("/", async (c) => {
  const row = await c.get("db").prepare(`SELECT data FROM calculator WHERE id = 1`).first<{ data: string }>();
  return c.json(row ? JSON.parse(row.data) : {});
});

// Body: the whole form. rates holds only the ones changed from the official figures.
calculator.put("/", async (c) => {
  const b = await body(c);
  const rates = b.rates && typeof b.rates === "object" ? (b.rates as Record<string, unknown>) : {};
  const data = { last: month(b.last), ...numbers(b, FIELDS), ...numbers(b, SIGNED, true), rates: numbers(rates, RATES), nets: nets(b.nets) };
  await c.get("db")
    .prepare(`INSERT INTO calculator (id, data) VALUES (1, ?1) ON CONFLICT (id) DO UPDATE SET data = excluded.data`)
    .bind(JSON.stringify(data))
    .run();
  return c.json({ ok: true });
});

export default calculator;
