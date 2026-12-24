// Catches a broken front-end before it's deployed. The files in public/ have no build step, so
// nothing else would notice a typo: this checks syntax, imports and names that don't exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const dir = fileURLToPath(new URL("../public/", import.meta.url));
const scripts = readdirSync(dir).filter((f) => f.endsWith(".js"));

// Only errors that mean "this will break", not type opinions about plain JS.
const BREAKS = new Set([
  2300, 2451, // declared twice
  2304, 2552, 18004, // name doesn't exist
  2305, 2307, 2613, 2614, 2724, // import doesn't exist
  2448, 2588, // used before it's declared, assigning to a const
]);

function problems(files, lib) {
  const program = ts.createProgram(files.map((f) => dir + f), {
    allowJs: true, checkJs: true, noEmit: true, strict: false, types: [], lib,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler,
  });
  return program.getSourceFiles().filter((s) => s.fileName.startsWith(dir)).flatMap((s) => [
    ...program.getSyntacticDiagnostics(s),
    ...program.getSemanticDiagnostics(s).filter((d) => BREAKS.has(d.code)),
  ].map((d) => `${s.fileName.slice(dir.length)}:${s.getLineAndCharacterOfPosition(d.start).line + 1} ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`));
}

test("the app's scripts have no syntax errors, missing imports or unknown names", () => {
  assert.deepEqual(problems(scripts.filter((f) => f !== "sw.js"), ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"]), []);
});

test("neither does the offline service worker", () => {
  assert.deepEqual(problems(["sw.js"], ["lib.es2022.d.ts", "lib.webworker.d.ts"]), []);
});

test("every script and stylesheet is saved for offline use", () => {
  const sw = readFileSync(dir + "sw.js", "utf8");
  for (const f of readdirSync(dir).filter((f) => /\.(js|css)$/.test(f) && f !== "sw.js")) assert.ok(sw.includes(`"/${f}"`), `${f} is missing from SHELL in sw.js`);
});

test("no inline scripts: the security policy (_headers) would block them", () => {
  assert.doesNotMatch(readFileSync(dir + "index.html", "utf8"), /<script(?![^>]*\bsrc=)|\son\w+=/i);
});
