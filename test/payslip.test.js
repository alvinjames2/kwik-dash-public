// The Calculator tab's payslip. All figures are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { RATES, nextMonth, payslip, suggestedPay } from "../public/payslip.js";
import { typed } from "../public/calculator.js";

const pay = { last: "2026-05", basic: 208_000, h15: 10, h2: 5, risk: 10_000 };

test("overtime is paid on the basic salary's hourly rate", () => {
  const p = payslip(pay);
  assert.deepEqual([p.month, p.hourly, p.ot15, p.ot2, p.gross], ["2026-06", 1200, 18_000, 12_000, 248_000]);
});

test("without year-to-date amounts the month is taxed by itself", () => {
  const p = payslip(pay);
  assert.equal(p.alone, true);
  assert.equal(p.nis, 13_328); // 5.6% of 238,000
  assert.equal(p.paye, 13_668); // 25% of 238,000 − 30,000 − 140,000 − 13,328
  assert.equal(p.pension, 6240);
  assert.equal(p.net, 248_000 - 13_328 - 13_668 - 6240);
});

test("a year entered month by month adds up to the tax on the whole year", () => {
  let f = { last: "2025-12", basic: 400_000, ytdTaxable: 9e6, ytdPaye: 9e5 }; // last year's totals don't count
  let paye = 0;
  for (let i = 0; i < 12; i++) {
    const p = payslip({ ...f, h2: i % 2 ? 60 : 0 });
    assert.equal(p.alone, false);
    paye += p.paye;
    f = { ...f, last: p.month, ytdTaxable: p.ytd.taxable, ytdOvertime: p.ytd.overtime, ytdNis: p.ytd.nis, ytdPaye: p.ytd.paye };
  }
  assert.equal(f.last, "2026-12");
  // 60 hours at 2 = 276,924, six times; 50,000 of each is tax-free. A third of the rest beats 140,000 a month.
  const rest = 4_800_000 + 6 * (Math.round(2307.69 * 120) - 50_000);
  const charged = rest - rest / 3 - 12 * 15_680;
  assert.ok(Math.abs(paye - (3_360_000 * 0.25 + (charged - 3_360_000) * 0.35)) <= 1);
});

test("NIS stops at its ceiling", () => {
  const p = payslip({ last: "2025-12", basic: 500_000 });
  assert.deepEqual([p.nis, p.nisAtCap], [15_680, true]);
});

test("an empty calculator is all zeros", () => {
  const p = payslip({ last: "2026-11" });
  assert.deepEqual([p.gross, p.paye, p.nis, p.pension, p.deductions, p.net], [0, 0, 0, 0, 0, 0]);
});

test("months and typed amounts", () => {
  assert.equal(nextMonth("2026-12"), "2027-01");
  assert.equal(nextMonth("2026-09"), "2026-10");
  assert.deepEqual([typed("$1,250.5"), typed(""), typed("-5"), typed("-5", true), typed("abc")], [1250.5, 0, null, -5, null]);
});

test("Extra pay is offered the net pay of the month it's for, once it's filled in", () => {
  const f = { ...pay, ytdTaxable: 1_000_000, ytdNis: 50_000, ytdPaye: 40_000, nets: { "2026-05": 190_000 } };
  assert.equal(suggestedPay(f, "2026-06"), payslip(f).net);
  assert.equal(suggestedPay({ ...f, rates: { nis: 0 } }, "2026-06"), payslip(f, { ...RATES, nis: 0 }).net);
  assert.equal(suggestedPay(f, "2026-05"), 190_000);
  assert.equal(suggestedPay(f, "2026-07"), null);
  assert.equal(suggestedPay(pay, "2026-06"), null); // only an estimate
  assert.equal(suggestedPay({ ...f, basic: 0 }, "2026-06"), null);
  assert.equal(suggestedPay(null, "2026-06"), null);
});
