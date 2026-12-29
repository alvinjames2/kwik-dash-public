// Monthly plan API: salary, expenses, savings accounts and transfers.
// The server stores inputs only; every derived number (totals, excess, splits,
// months-to-reach) is computed in public/plan.js.
import { Hono } from "hono";
import type { AppEnv } from "./types";
import { RECORD_MONTHS_SQL, currentMonth } from "./month-sql";
import { BadRequest, body, cents, int, isBlank, month, oneOf, str } from "./validate";

const plan = new Hono<AppEnv>();

const optCents = (v: unknown, field: string) => (isBlank(v) ? null : cents(v, field, { allowZero: true }));
const optPosInt = (v: unknown, field: string) => {
  if (isBlank(v)) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0 || n > 120) throw new BadRequest(`${field} must be a whole number from 1 to 120`);
  return n;
};
const percentBp = (v: unknown, field: string) => {
  if (isBlank(v)) throw new BadRequest(`${field} can't be blank`);
  const n = typeof v === "string" ? Number(v.replace("%", "")) : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) throw new BadRequest(`${field} must be 0 to 100`);
  return Math.round(n * 100);
};

/** Changes the salary or a bill, first writing down the finished months as they were. */
async function changePlan(db: D1Database, change: D1PreparedStatement) {
  const res = await db.batch([db.prepare(RECORD_MONTHS_SQL).bind(currentMonth()), change]);
  return res[1].results[0];
}

/** Builds "col = ?n" lists for PATCH routes. */
function updater() {
  const sets: string[] = [];
  const vals: unknown[] = [];
  return {
    sets,
    vals,
    add(col: string, v: unknown) {
      vals.push(v);
      sets.push(`${col} = ?${vals.length}`);
    },
  };
}

// Everything the plan screen needs, in one round trip. The data is tiny
// (a handful of expenses and accounts, three transfers a month).
plan.get("/:month", async (c) => {
  const m = month(c.req.param("month"));
  const db = c.get("db");
  const [settings, expenses, accounts, pay, transfers, months, purchases, records, calculator] = await db.batch([
    db.prepare(`SELECT key, value_cents FROM plan_settings`),
    db.prepare(`SELECT * FROM plan_expenses ORDER BY sort, id`),
    db.prepare(`SELECT * FROM savings_accounts ORDER BY archived, sort, id`),
    db.prepare(`SELECT * FROM pay_months WHERE month = ?1`).bind(m),
    db.prepare(`SELECT month, account_id, amount_cents FROM savings_transfers ORDER BY month`),
    db.prepare(`SELECT month, total_pay_cents, note FROM pay_months`),
    // Purchases out of the Buffer (Budget › Purchases); small, a few a month.
    db.prepare(`SELECT * FROM purchases WHERE reverted_at IS NULL ORDER BY date DESC, id DESC`),
    db.prepare(`SELECT month, base_cents, expenses FROM month_records ORDER BY month`),
    db.prepare(`SELECT data FROM calculator WHERE id = 1`), // its net pay is suggested on Extra pay
  ]);
  const s: Record<string, number | null> = {};
  for (const r of settings.results as { key: string; value_cents: number | null }[]) s[r.key] = r.value_cents;
  return c.json({
    month: m,
    settings: s,
    expenses: expenses.results,
    accounts: accounts.results,
    pay: pay.results[0] ?? null,
    transfers: transfers.results,
    notes: months.results,
    purchases: purchases.results,
    calculator: calculator.results[0] ? JSON.parse((calculator.results[0] as { data: string }).data) : null,
    records: (records.results as { month: string; base_cents: number; expenses: string }[]).map((r) => ({
      ...r,
      expenses: JSON.parse(r.expenses),
    })),
  });
});

/* ── settings ── */

const SETTING_KEYS = ["base_salary", "buffer_min", "buffer_actual"] as const;

plan.put("/settings/:key", async (c) => {
  const key = oneOf(c.req.param("key"), "key", SETTING_KEYS);
  const b = await body(c);
  const v = key === "base_salary" ? cents(b.amount, "amount", { allowZero: true }) : optCents(b.amount, "amount");
  const db = c.get("db");
  const save = db
    .prepare(
      `INSERT INTO plan_settings (key, value_cents) VALUES (?1, ?2)
       ON CONFLICT (key) DO UPDATE SET value_cents = excluded.value_cents`
    )
    .bind(key, v);
  await (key === "base_salary" ? changePlan(db, save) : save.run());
  return c.json({ ok: true });
});

/* ── expenses ── */

plan.post("/expenses", async (c) => {
  const b = await body(c);
  const db = c.get("db");
  const add = db
    .prepare(
      `INSERT INTO plan_expenses (name, amount_cents, category, paid_by, sort)
       VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(sort), 0) + 1 FROM plan_expenses)) RETURNING *`
    )
    .bind(
      str(b.name, "name", { max: 80 }),
      cents(b.amount, "amount", { allowZero: true }),
      str(b.category, "category", { max: 40, optional: true }),
      b.paid_by === undefined ? "digital" : oneOf(b.paid_by, "paid_by", ["cash", "digital"] as const)
    );
  return c.json(await changePlan(db, add), 201);
});

plan.patch("/expenses/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const b = await body(c);
  const u = updater();
  if ("name" in b) u.add("name", str(b.name, "name", { max: 80 }));
  if ("amount" in b) u.add("amount_cents", cents(b.amount, "amount", { allowZero: true }));
  if ("category" in b) u.add("category", str(b.category, "category", { max: 40, optional: true }));
  if ("paid_by" in b) u.add("paid_by", oneOf(b.paid_by, "paid_by", ["cash", "digital"] as const));
  if (!u.sets.length) throw new BadRequest("Nothing to update");
  u.vals.push(id);
  const db = c.get("db");
  const row = await changePlan(
    db,
    db.prepare(`UPDATE plan_expenses SET ${u.sets.join(", ")} WHERE id = ?${u.vals.length} RETURNING *`).bind(...u.vals)
  );
  return row ? c.json(row) : c.json({ error: "Not found" }, 404);
});

plan.delete("/expenses/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const db = c.get("db");
  await changePlan(db, db.prepare(`DELETE FROM plan_expenses WHERE id = ?1`).bind(id));
  return c.body(null, 204);
});

/* ── savings accounts ── */

function accountFields(b: Record<string, unknown>, u: ReturnType<typeof updater>) {
  if ("name" in b) u.add("name", str(b.name, "name", { max: 60 }));
  if ("split" in b) u.add("extra_split_bp", percentBp(b.split, "split"));
  if ("goal" in b) u.add("goal_cents", optCents(b.goal, "goal") || null);
  if ("goal_months" in b) u.add("goal_months", optPosInt(b.goal_months, "goal_months"));
  if ("stretch_months" in b) u.add("stretch_months", optPosInt(b.stretch_months, "stretch_months"));
  if ("notes" in b) u.add("notes", str(b.notes, "notes", { max: 300, optional: true }));
  if ("archived" in b) u.add("archived", b.archived ? 1 : 0);
}

plan.post("/accounts", async (c) => {
  const b = await body(c);
  const row = await c.get("db").prepare(
    `INSERT INTO savings_accounts (name, sort) VALUES (?1, (SELECT COALESCE(MAX(sort), 0) + 1 FROM savings_accounts)) RETURNING *`
  )
    .bind(str(b.name, "name", { max: 60 }))
    .first();
  return c.json(row, 201);
});

plan.patch("/accounts/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const b = await body(c);
  const u = updater();
  accountFields(b, u);
  const db = c.get("db");
  const stmts: D1PreparedStatement[] = [];
  // Making an account the remainder account takes the role away from the old one.
  if (b.is_remainder === true) {
    stmts.push(db.prepare(`UPDATE savings_accounts SET is_remainder = 0 WHERE is_remainder = 1 AND id != ?1`).bind(id));
    u.add("is_remainder", 1);
  } else if (b.is_remainder === false) u.add("is_remainder", 0);
  if (!u.sets.length) throw new BadRequest("Nothing to update");
  u.vals.push(id);
  stmts.push(db.prepare(`UPDATE savings_accounts SET ${u.sets.join(", ")} WHERE id = ?${u.vals.length} RETURNING *`).bind(...u.vals));
  const res = await db.batch(stmts);
  const row = res[res.length - 1].results[0];
  return row ? c.json(row) : c.json({ error: "Not found" }, 404);
});

/* ── this month's pay + transfer log ── */

plan.put("/months/:month", async (c) => {
  const m = month(c.req.param("month"));
  const b = await body(c);
  const db = c.get("db");
  const cur = await db.prepare(`SELECT * FROM pay_months WHERE month = ?1`).bind(m).first<{ total_pay_cents: number | null; note: string | null }>();
  const pay = "total_pay" in b ? optCents(b.total_pay, "total_pay") : cur?.total_pay_cents ?? null;
  const note = "note" in b ? str(b.note, "note", { max: 300, optional: true }) : cur?.note ?? null;
  if (pay === null && note === null) await db.prepare(`DELETE FROM pay_months WHERE month = ?1`).bind(m).run();
  else
    await db
      .prepare(
        `INSERT INTO pay_months (month, total_pay_cents, note) VALUES (?1, ?2, ?3)
         ON CONFLICT (month) DO UPDATE SET total_pay_cents = excluded.total_pay_cents, note = excluded.note`
      )
      .bind(m, pay, note)
      .run();
  return c.json({ ok: true });
});

// Body: { amounts: { [accountId]: number | "" } }. Blank clears that month's entry.
plan.put("/transfers/:month", async (c) => {
  const m = month(c.req.param("month"));
  const b = await body(c);
  if (!b.amounts || typeof b.amounts !== "object") throw new BadRequest("amounts is required");
  const db = c.get("db");
  const stmts = Object.entries(b.amounts as Record<string, unknown>).map(([k, v]) => {
    const id = int(k, "account id");
    const amt = optCents(v, "amount");
    return amt === null
      ? db.prepare(`DELETE FROM savings_transfers WHERE month = ?1 AND account_id = ?2`).bind(m, id)
      : db
          .prepare(
            `INSERT INTO savings_transfers (month, account_id, amount_cents) VALUES (?1, ?2, ?3)
             ON CONFLICT (month, account_id) DO UPDATE SET amount_cents = excluded.amount_cents`
          )
          .bind(m, id, amt);
  });
  if (!stmts.length) throw new BadRequest("Nothing to update");
  if (stmts.length > 20) throw new BadRequest("Too many accounts");
  await db.batch(stmts);
  return c.json({ ok: true });
});

export default plan;
