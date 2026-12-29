// Two people, one address: each sign-in opens only that person's own database. Runs the real
// API with really signed Access tokens, on two SQLite databases built from the real migrations.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const root = fileURLToPath(new URL("../", import.meta.url));
const TEAM = "team.example.com";
let app, env, key, db1, db2;

// The parts of D1 that the API uses, on node:sqlite.
function d1(db) {
  const prepare = (sql, args = []) => {
    const rows = () => db.prepare(sql).all(...args).map((r) => ({ ...r }));
    return {
      bind: (...a) => prepare(sql, a),
      all: async () => ({ results: rows(), meta: {} }),
      first: async () => rows()[0] ?? null,
      run: async () => ({ results: rows(), meta: { changes: Number(db.prepare("SELECT changes() AS n").get().n) } }),
    };
  };
  return { prepare, batch: async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out; } };
}

function open(dir) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(dir + f, "utf8"));
  return db;
}

before(async () => {
  execFileSync("node", [`${root}scripts/second-db.mjs`, "--local"]);
  const { outputFiles } = await build({ entryPoints: [`${root}src/index.ts`], bundle: true, format: "esm", platform: "node", write: false });
  app = (await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`)).default;
  const pair = await generateKeyPair("RS256", { extractable: true });
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k", alg: "RS256" };
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  db1 = open(`${root}migrations/`);
  db2 = open(`${root}.migrations-2/`);
  env = { DB: d1(db1), DB_2: d1(db2), USERS: { "One@example.com": "DB", "two@example.com": "DB_2", "lost@example.com": "DB_9" }, ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: "aud", CURRENCY: "GYD" };
});

async function call(email, path, { method = "GET", body, signKey = key } = {}) {
  const token = await new SignJWT({ email }).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(`https://${TEAM}`).setAudience("aud").setExpirationTime("5m").sign(signKey);
  return app.request(`https://x.test/api${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { "Cf-Access-Jwt-Assertion": token, "content-type": "application/json" },
  }, env);
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.ok, `${a[1]}: ${r.status}`); return r.status === 204 ? null : r.json(); };

test("the second person starts blank", async () => {
  const p = await ok("two@example.com", "/plan/2026-12");
  assert.deepEqual([p.expenses, p.transfers, p.purchases, p.pay], [[], [], [], null]);
  assert.deepEqual(p.accounts.map((a) => a.name), ["Buffer"]);
  assert.ok(!p.settings.base_salary);
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM todos").get().n, 0);
});

test("what one person adds or deletes, the other never sees", async () => {
  await ok("one@example.com", "/todos", { method: "POST", body: { title: "Mine" } });
  await ok("two@example.com", "/todos", { method: "POST", body: { title: "Theirs" } });
  const one = JSON.stringify(await ok("one@example.com", "/todos"));
  const two = JSON.stringify(await ok("two@example.com", "/todos"));
  assert.ok(one.includes("Mine") && !one.includes("Theirs"));
  assert.ok(two.includes("Theirs") && !two.includes("Mine"));

  const before = db1.prepare("SELECT COUNT(*) AS n FROM todos").get().n;
  const id = db2.prepare("SELECT id FROM todos").get().id;
  await ok("two@example.com", `/todos/${id}`, { method: "DELETE" });
  assert.equal(db1.prepare("SELECT COUNT(*) AS n FROM todos").get().n, before);
});

test("overlapping requests from both people stay apart", async () => {
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => ok(i % 2 ? "two@example.com" : "one@example.com", "/plan/2026-12")));
  answers.forEach((p, i) => assert.equal(p.expenses.length > 0, i % 2 === 0));
});

test("each person's widgets show only their own data", async () => {
  await ok("one@example.com", "/todos", { method: "POST", body: { title: "OnlyOne", cost: 5 } });
  const one = JSON.stringify(await ok("one@example.com", "/widgets")), two = JSON.stringify(await ok("two@example.com", "/widgets"));
  assert.ok(one.includes("OnlyOne") && !two.includes("OnlyOne"));
  assert.equal((await call("three@example.com", "/widgets")).status, 403);
});

test("anyone else is refused", async () => {
  assert.equal((await call("three@example.com", "/todos")).status, 403);
  assert.equal((await call("", "/todos")).status, 403);
  assert.equal((await call("lost@example.com", "/todos")).status, 403); // listed, but no such database
  assert.equal((await app.request("https://x.test/api/todos", {}, env)).status, 401);
  const forged = (await generateKeyPair("RS256")).privateKey;
  assert.equal((await call("one@example.com", "/todos", { signKey: forged })).status, 401);
});

test("each answer says whose it is", async () => {
  const r = await call("two@example.com", "/me");
  assert.equal(r.headers.get("x-kwik-user"), "two%40example.com");
  assert.equal((await r.json()).email, "two@example.com");
});

test("the calculator starts empty and is saved per person", async () => {
  assert.deepEqual(await ok("one@example.com", "/calculator"), {});
  const form = { last: "2026-11", basic: 100000, h15: 2.5, otherTaxed: -500, rates: { nis: 6 }, nets: { "2026-10": 90000 } };
  await ok("one@example.com", "/calculator", { method: "PUT", body: { ...form, surprise: 1 } });
  assert.deepEqual(await ok("one@example.com", "/calculator"), form);
  assert.deepEqual(await ok("two@example.com", "/calculator"), {});
  assert.deepEqual((await ok("one@example.com", "/plan/2026-12")).calculator, form);
  assert.equal((await ok("two@example.com", "/plan/2026-12")).calculator, null);
  for (const bad of [{ nets: { soon: 1 } }, { basic: -1 }, { basic: "5" }, { last: "soon" }, { rates: { low: -2 } }])
    assert.equal((await call("one@example.com", "/calculator", { method: "PUT", body: { ...form, ...bad } })).status, 400);
});

test("everyone in wrangler.jsonc has a database of their own, set up without the sample data", () => {
  const text = readFileSync(`${root}wrangler.jsonc`, "utf8").replace(/^\s*\/\/.*$/gm, "");
  const { vars, d1_databases } = JSON.parse(text);
  const used = Object.values(vars.USERS);
  assert.equal(new Set(used).size, used.length); // nobody shares
  for (const key of ["binding", "database_name"]) assert.equal(new Set(d1_databases.map((d) => d[key])).size, d1_databases.length);
  const scripts = JSON.parse(readFileSync(`${root}package.json`, "utf8")).scripts["db:migrate:remote"];
  for (const binding of used) {
    const db = d1_databases.find((d) => d.binding === binding);
    assert.ok(db, binding);
    assert.equal(db.migrations_dir, binding === "DB" ? "migrations" : ".migrations-2");
    assert.ok(scripts.includes(`apply ${binding} --remote`), `${binding} is migrated`);
  }
});
