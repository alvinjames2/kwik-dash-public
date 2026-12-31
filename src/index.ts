import { Hono } from "hono";
import type { AppEnv } from "./types";
import { requireAccess } from "./auth";
import plan from "./plan";
import calculator from "./calculator";
import purchases, { syncPurchases } from "./purchases";
import { BUFFER_BALANCE_SQL, PRICE_FOLLOWS_SQL } from "./buffer-sql";
import { PLACE_SQL } from "./buy-order";
import { TICK_BELOW_SQL, UNTICK_BELOW_SQL } from "./todo-sql";
import { currentMonth } from "./month-sql";
import { widgetData } from "./widget-data";
import { BadRequest, body, cents, date, int, isBlank, oneOf, str } from "./validate";

const app = new Hono<AppEnv>().basePath("/api");

app.use("*", requireAccess);

// Only the dashboard itself may change things. Another site can make a browser send a plain form
// post along with the login cookie, but not a JSON one (that needs permission we never give).
app.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const json = /^application\/json\b/i.test(c.req.header("content-type") ?? "");
    if (!json || c.req.header("sec-fetch-site") === "cross-site") return c.json({ error: "Request refused" }, 403);
  }
  return next();
});

app.onError((err, c) => {
  if (err instanceof BadRequest) return c.json({ error: err.message }, 400);
  if (String(err).includes("UNIQUE constraint failed")) return c.json({ error: "That name already exists" }, 409);
  console.error(err);
  return c.json({ error: "Server error" }, 500);
});

app.get("/me", (c) => c.json({ email: c.get("email"), currency: c.env.CURRENCY || "GYD" }));

/* ───────────── Todos + wishlist ───────────── */

// kind 'task' = to-do, 'wish' = something to buy. Rows nest via parent_id;
// a row's total (own cost + all sub-items) is worked out by the client from the flat list.

const TODO_SORT = `done, priority, due_date IS NULL, due_date, id`;

const optCents = (v: unknown, field: string) =>
  isBlank(v) ? null : cents(v, field, { allowZero: true });

function url(v: unknown): string | null {
  const s = str(v, "url", { max: 1000, optional: true });
  if (s && !/^https?:\/\/\S+$/i.test(s)) throw new BadRequest("url must start with http:// or https://");
  return s;
}

app.get("/todos", async (c) => {
  // Every open top-level item plus the 30 most recently finished ones, each with all of
  // its sub-items, in one query. The client builds the tree and the cost roll-ups.
  const db = c.get("db");
  const [todos, settings, buffer] = await db.batch([
    db.prepare(
    `WITH RECURSIVE
       roots(id) AS (
         SELECT id FROM todos WHERE parent_id IS NULL AND done = 0
         UNION ALL
         SELECT id FROM (SELECT id FROM todos WHERE parent_id IS NULL AND done = 1
                         ORDER BY completed_at DESC LIMIT 30)
       ),
       tree(id) AS (
         SELECT id FROM roots
         UNION ALL
         SELECT t.id FROM todos t JOIN tree ON t.parent_id = tree.id
       )
     SELECT todos.* FROM todos JOIN tree USING (id) ORDER BY ${TODO_SORT}`
    ),
    // Affordability: the Buffer (remainder) account's balance above its "don't spend below" minimum.
    db.prepare(`SELECT key, value_cents FROM plan_settings WHERE key = 'buffer_min'`),
    db.prepare(BUFFER_BALANCE_SQL),
  ]);
  const s: Record<string, number | null> = {};
  for (const r of settings.results as { key: string; value_cents: number | null }[]) s[r.key] = r.value_cents;
  const acct = buffer.results[0] as { name: string; logged: number } | undefined;
  // Same balance as the Buffer card on Budget > Savings: the Transfers tab added up, minus Purchases.
  const balance = acct ? acct.logged : null;
  return c.json({
    items: todos.results,
    buffer: balance == null ? null : { name: acct?.name || "Buffer", balance, min: s.buffer_min ?? 0 },
  });
});

app.post("/todos", async (c) => {
  const b = await body(c);
  const db = c.get("db");
  let parentId: number | null = null;
  let kind = b.kind === undefined ? null : oneOf(b.kind, "kind", ["task", "wish"] as const);
  if (b.parent_id !== undefined && b.parent_id !== null) {
    parentId = int(b.parent_id, "parent_id");
    const parent = await db.prepare(`SELECT kind FROM todos WHERE id = ?1`).bind(parentId).first<{ kind: string }>();
    if (!parent) throw new BadRequest("parent_id does not exist");
    kind ??= parent.kind as "task" | "wish"; // sub-items take their parent's kind unless told otherwise
  }
  const row = await db
    .prepare(
      `INSERT INTO todos (title, notes, due_date, priority, kind, cost_cents, url, parent_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING *`
    )
    .bind(
      str(b.title, "title", { max: 200 }),
      str(b.notes, "notes", { max: 2000, optional: true }),
      date(b.due_date, "due_date", true),
      b.priority === undefined ? 2 : oneOf(Number(b.priority), "priority", [1, 2, 3] as const),
      kind ?? "task",
      optCents(b.cost, "cost"),
      url(b.url),
      parentId
    )
    .first();
  // Adding an open sub-item to a finished parent reopens the parent chain.
  if (parentId) {
    await reopenAncestors(db, parentId);
    await syncPurchases(db);
  }
  return c.json(row, 201);
});

const reopenAncestors = (db: D1Database, id: number) =>
  db
    .prepare(
      `WITH RECURSIVE up(id) AS (
         SELECT ?1
         UNION ALL
         SELECT t.parent_id FROM todos t JOIN up ON t.id = up.id WHERE t.parent_id IS NOT NULL
       )
       UPDATE todos SET done = 0, completed_at = NULL WHERE done = 1 AND id IN (SELECT id FROM up)`
    )
    .bind(id)
    .run();

app.patch("/todos/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  const b = await body(c);
  const db = c.get("db");
  const sets: string[] = [];
  const vals: unknown[] = [];
  const add = (col: string, v: unknown) => {
    vals.push(v);
    sets.push(`${col} = ?${vals.length}`);
  };
  if ("title" in b) add("title", str(b.title, "title", { max: 200 }));
  if ("notes" in b) add("notes", str(b.notes, "notes", { max: 2000, optional: true }));
  if ("due_date" in b) add("due_date", date(b.due_date, "due_date", true));
  if ("priority" in b) {
    add("priority", oneOf(Number(b.priority), "priority", [1, 2, 3] as const));
    // A main item's buy order is a place within one priority, so moving to another drops it.
    // A sub-item's is among its siblings, whatever their priority, so it stays.
    // (The right-hand side sees the row as it was before this update.)
    sets.push(`buy_order = CASE WHEN parent_id IS NOT NULL OR priority = ?${vals.length} THEN buy_order END`);
  }
  if ("kind" in b) add("kind", oneOf(b.kind, "kind", ["task", "wish"] as const));
  let newCost: number | null | undefined;
  if ("cost" in b) add("cost_cents", (newCost = optCents(b.cost, "cost")));
  if ("url" in b) add("url", url(b.url));
  let done: 0 | 1 | null = null;
  if ("done" in b) {
    done = b.done ? 1 : 0;
    add("done", done);
    sets.push(done ? "completed_at = COALESCE(completed_at, datetime('now'))" : "completed_at = NULL");
  }
  if (!sets.length) throw new BadRequest("Nothing to update");
  vals.push(id);
  const update = db.prepare(`UPDATE todos SET ${sets.join(", ")} WHERE id = ?${vals.length} RETURNING *`).bind(...vals);
  // A bought item's purchase follows its price (compares with the old one, so it runs first).
  const first: D1PreparedStatement[] = [];
  if (newCost !== undefined) first.push(db.prepare(PRICE_FOLLOWS_SQL).bind(newCost, id));
  if (done === 0) first.push(db.prepare(UNTICK_BELOW_SQL).bind(id)); // needs to see the item still ticked
  const res = await db.batch([...first, update]);
  const row = res[res.length - 1].results[0];
  if (!row) return c.json({ error: "Not found" }, 404);

  if (done === 1) {
    await db.prepare(TICK_BELOW_SQL).bind(id).run();
  } else if (done === 0) {
    await reopenAncestors(db, id);
  }
  // Ticked-off wishes and priced to-dos are purchases from the Buffer (Budget › Purchases).
  if (done !== null || "kind" in b || "cost" in b) await syncPurchases(db);
  return c.json(row);
});

// Which item (wish or to-do) to buy first: a main item within its priority, a sub-item within its parent. position: 1 = first, null = no order.
app.put("/todos/:id/buy-order", async (c) => {
  const id = int(c.req.param("id"), "id");
  const b = await body(c);
  const position = b.position === null ? null : int(b.position, "position");
  const db = c.get("db");
  const t = await db.prepare(`SELECT done FROM todos WHERE id = ?1`).bind(id).first<{ done: number }>();
  if (!t) return c.json({ error: "Not found" }, 404);
  if (t.done) throw new BadRequest("Only open items have a buy order");
  await (position === null
    ? db.prepare(`UPDATE todos SET buy_order = NULL WHERE id = ?1`).bind(id)
    : db.prepare(PLACE_SQL).bind(id, position)
  ).run();
  return c.body(null, 204);
});

app.delete("/todos/:id", async (c) => {
  const id = int(c.req.param("id"), "id");
  // Removes the item and all of its sub-items (doesn't rely on the foreign-key pragma).
  await c.get("db").prepare(
    `WITH RECURSIVE down(id) AS (
       SELECT ?1
       UNION ALL
       SELECT t.id FROM todos t JOIN down ON t.parent_id = down.id
     )
     DELETE FROM todos WHERE id IN (SELECT id FROM down)`
  )
    .bind(id)
    .run();
  await syncPurchases(c.get("db")); // drops hidden purchases of the deleted items
  return c.body(null, 204);
});

/* ───────────── Monthly plan ───────────── */

app.route("/plan", plan);
app.route("/plan-purchases", purchases);
app.route("/calculator", calculator);

/* ───────────── The Android app's widgets ───────────── */

// Everything they show in one answer: the same two calls as Home, then the dashboard's own sums.
app.get("/widgets", async (c) => {
  const ask = async (path: string) => {
    const res = await app.request(`/api${path}`, { headers: c.req.raw.headers }, c.env);
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    return res.json();
  };
  const [plan, todos] = await Promise.all([ask(`/plan/${currentMonth()}`), ask("/todos")]);
  return c.json(widgetData(plan, todos));
});

app.all("*", (c) => c.json({ error: "Not found" }, 404));

export default app;
