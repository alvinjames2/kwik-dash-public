// Typing money in: dollars → whole cents (cents() in src/validate.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cents, date, BadRequest } from "../src/validate.ts";

test("dollars become whole cents", () => {
  assert.equal(cents("1500", "amount"), 150000);
  assert.equal(cents("19.99", "amount"), 1999);
  assert.equal(cents("0.1", "amount"), 10);
  assert.equal(cents(250.5, "amount"), 25050);
});

test("commas and spaces are fine", () => {
  assert.equal(cents("250,000", "amount"), 25000000);
  assert.equal(cents(" 1,234.56 ", "amount"), 123456);
});

test("zero only where allowed", () => {
  assert.throws(() => cents("0", "amount"), BadRequest);
  assert.equal(cents("0", "amount", { allowZero: true }), 0);
});

test("negative, empty-looking, text and huge amounts are refused", () => {
  for (const bad of ["-5", "abc", "12abc", "$100", "Infinity", "", "  ", null, undefined, {}]) {
    assert.throws(() => cents(bad, "amount"), BadRequest, String(bad));
  }
  assert.throws(() => cents("2000000000", "amount"), BadRequest);
});

test("blank is refused even where zero is allowed (it used to save as 0)", () => {
  assert.throws(() => cents("", "amount", { allowZero: true }), BadRequest);
  assert.throws(() => cents(" ", "amount", { allowZero: true }), BadRequest);
});

test("only real dates", () => {
  assert.equal(date("2028-02-29", "date"), "2028-02-29");
  for (const bad of ["2026-02-31", "2027-02-29", "2026-04-31", "2026-13-01", "31/12/2026"]) {
    assert.throws(() => date(bad, "date"), BadRequest, bad);
  }
});
