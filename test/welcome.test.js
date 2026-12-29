// Welcome cards: they open by themselves only on a dashboard with nothing in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isBlank } from "../public/welcome.js";

const empty = { settings: { base_salary: 0, buffer_min: 0, buffer_actual: null }, expenses: [], transfers: [], purchases: [], accounts: [{ id: 1, name: "Buffer" }] };

test("a new person's dashboard, with only the starting Buffer account, is blank", () => {
  assert.equal(isBlank(empty, { items: [] }), true);
});

test("anything typed in means it isn't blank", () => {
  assert.equal(isBlank({ ...empty, settings: { base_salary: 100 } }, { items: [] }), false);
  for (const list of ["expenses", "transfers", "purchases"]) assert.equal(isBlank({ ...empty, [list]: [{}] }, { items: [] }), false, list);
  assert.equal(isBlank(empty, { items: [{}] }), false);
});
