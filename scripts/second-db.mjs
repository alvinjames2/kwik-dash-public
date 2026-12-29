// Gets everyone else's databases (DB_2, DB_3, …) ready for wrangler:
//   1. builds .migrations-2: every file in migrations/, except that a file of the same name in
//      migrations-starter/ is used instead (so extra people start blank, without the sample data);
//   2. unless --local, finds each database without an id by name, creates it if it doesn't exist yet,
//      and writes its id into wrangler.jsonc.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
// A database in wrangler.jsonc that still needs its id.
const MISSING = /("database_name": "([^"]+)",\s*"database_id": ")SET_ON_DEPLOY"/;

const out = `${root}.migrations-2/`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const f of readdirSync(`${root}migrations`).filter((f) => f.endsWith(".sql"))) {
  const starter = `${root}migrations-starter/${f}`;
  copyFileSync(existsSync(starter) ? starter : `${root}migrations/${f}`, out + f);
}

const config = `${root}wrangler.jsonc`;
if (!process.argv.includes("--local")) {
  const wrangler = (...args) =>
    execFileSync("npx", ["wrangler", "d1", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  // Wrangler may print notices before the JSON.
  const find = (name) => JSON.parse(wrangler("list", "--json").match(/\[\s*(\{[\s\S]*\})?\s*\]\s*$/)[0]).find((d) => d.name === name)?.uuid;
  for (let m; (m = readFileSync(config, "utf8").match(MISSING)); ) {
    const name = m[2];
    let id = find(name);
    if (!id) {
      wrangler("create", name);
      id = find(name);
    }
    if (!/^[0-9a-f-]{36}$/.test(id ?? "")) throw new Error(`Couldn't find or create the ${name} database`);
    writeFileSync(config, readFileSync(config, "utf8").replace(MISSING, `$1${id}"`));
    console.log(`${name} is ${id}`);
  }
}
