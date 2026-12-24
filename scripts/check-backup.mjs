// Restores a D1 export into an in-memory SQLite and checks the data is really there.
// Usage: node scripts/check-backup.mjs <file.sql>
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(process.argv[2], "utf8"));
const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
for (const table of ["plan_settings", "savings_accounts"]) if (!count(table)) throw new Error(`${table} is empty in the backup`);
for (const table of ["todos", "plan_expenses", "savings_transfers", "purchases"]) count(table); // throws if the table is missing
if (db.prepare("PRAGMA foreign_key_check").all().length) throw new Error("The backup has broken links between tables");
console.log("Backup restores fine");
