// Budget › Purchases: what was bought out of the Buffer account.
// Wishes, and to-dos with a price, ticked off on the To-do page show up here by themselves (syncPurchases);
// other purchases are typed in by hand. Every row with from_buffer = 1 comes off the Buffer balance.
import { Hono } from "hono";
import type { AppEnv } from "./types";
import { BadRequest, body, cents, date, int, str } from "./validate";
import { SYNC_SQL } from "./buffer-sql";

const purchases = new Hono<AppEnv>();

/** Brings the list's purchases in line with the to-do list (rules in buffer-sql.ts). */
export const syncPurchases = (db: D1Database) => db.batch(SYNC_SQL.map((q) => db.prepare(q)));

purchases.post("/", async (c) => {
  const b = await body(c);
  const row = await c.get("db").prepare(
    `INSERT INTO purchases (name, amount_cents, date) VALUES (?1, ?2, ?3) RETURNING *`
  )
    .bind(str(b.name, "name", { max: 200 }), cents(b.amount, "amount"), date(b.date, "date"))
    .first();
  return c.json(row, 201);
});

purchases.patch("/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const b = await body(c);
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = ?${vals.length}`);
  };
  if ("name" in b) add("name", str(b.name, "name", { max: 200 }));
  if ("amount" in b) add("amount_cents", cents(b.amount, "amount", { allowZero: true }));
  if ("date" in b) add("date", date(b.date, "date"));
  if ("from_buffer" in b) add("from_buffer", b.from_buffer ? 1 : 0);
  if (!sets.length) throw new BadRequest("Nothing to update");
  vals.push(id);
  const row = await c.get("db").prepare(`UPDATE purchases SET ${sets.join(", ")} WHERE id = ?${vals.length} RETURNING *`)
    .bind(...vals)
    .first();
  return row ? c.json(row) : c.json({ error: "Not found" }, 404);
});

// Only hand-typed purchases can be deleted. One from the To-do page goes away when the item is
// ticked back open on the To-do page, or can be marked as not paid from the Buffer.
purchases.delete("/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const db = c.get("db");
  const p = await db.prepare(`SELECT todo_id FROM purchases WHERE id = ?1`).bind(id).first<{ todo_id: number | null }>();
  if (!p) return c.json({ error: "Not found" }, 404);
  if (p.todo_id != null) throw new BadRequest("Purchases from your list are removed by unticking the item on the To-do page");
  await db.prepare(`DELETE FROM purchases WHERE id = ?1`).bind(id).run();
  return c.body(null, 204);
});

export default purchases;
