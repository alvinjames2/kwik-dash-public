// How a Guyana payslip is worked out, kept free of the DOM so it can be tested (test/payslip.test.js).
// Amounts are whole dollars, as on the payslip.

/** The official 2026 figures (GRA and NIS), and the workplace pension. Update them here when a
 *  budget changes them. */
export const RATES = {
  year: 2026,
  free: 140_000, // tax-free pay a month, or a third of the pay if that's more
  otFree: 50_000, // tax-free overtime a month
  low: 25, high: 35, // PAYE %
  band: 280_000, // the higher rate starts above this a month
  nis: 5.6, nisCap: 280_000, // NIS %, and the most pay it's charged on
  pension: 3, // % of the basic salary
};

export const nextMonth = (month) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

/** The payslip after f.last. PAYE runs on the whole tax year: work out the tax on everything earned
 *  since January, then take off what was already paid. So it needs last payslip's year-to-date
 *  figures. Without them (alone = true) the month is taxed by itself, which is only close. */
export function payslip(f, r = RATES) {
  const n = (k) => f[k] || 0;
  const month = nextMonth(f.last);
  const january = month.endsWith("-01");
  const alone = !january && !n("ytdTaxable");
  const before = january || alone ? {} : f;
  const months = alone ? 1 : Number(month.slice(5));

  const hourly = Math.round((n("basic") * 12 / 2080) * 100) / 100; // 52 weeks of 40 hours
  const ot15 = Math.round(hourly * 1.5 * n("h15")), ot2 = Math.round(hourly * 2 * n("h2"));
  const taxable = n("basic") + ot15 + ot2 + n("otherTaxed");
  const gross = taxable + n("risk") + n("travel") + n("uniform") + n("otherUntaxed");
  const nis = Math.round((Math.min(Math.max(0, taxable), r.nisCap) * r.nis) / 100);
  const pension = Math.round((n("basic") * r.pension) / 100);

  const ytd = {
    taxable: (before.ytdTaxable || 0) + taxable,
    overtime: (before.ytdOvertime || 0) + Math.min(r.otFree, ot15 + ot2),
    nis: (before.ytdNis || 0) + nis,
  };
  const paid = before.ytdPaye || 0;
  const third = (ytd.taxable - ytd.overtime) / 3;
  const free = Math.max(r.free * months, third);
  const charged = Math.max(0, ytd.taxable - ytd.overtime - free - ytd.nis);
  const atHigh = Math.max(0, charged - r.band * months), atLow = charged - atHigh;
  const lowTax = (atLow * r.low) / 100, highTax = (atHigh * r.high) / 100;
  const paye = Math.max(0, Math.round(lowTax + highTax - paid));
  ytd.paye = paid + paye;

  const deductions = paye + nis + pension + n("advance");
  return {
    month, january, alone, hourly, ot15, ot2, taxable, gross, nis, nisAtCap: taxable >= r.nisCap, pension, paye, deductions,
    net: gross - deductions, ytd, paid, free, byThird: third > r.free * months, charged, atLow, atHigh, lowTax, highTax,
  };
}

/** The Calculator's net pay for a month, to suggest as that month's total pay on Extra pay.
 *  calc is the saved form. null if the month isn't filled in, or its PAYE is only an estimate. */
export function suggestedPay(calc, month) {
  if (!calc?.last) return null;
  if (nextMonth(calc.last) !== month) return calc.nets?.[month] ?? null; // a month already saved there
  const p = calc.basic ? payslip(calc, { ...RATES, ...calc.rates }) : null;
  return p && !p.alone && p.net > 0 ? p.net : null;
}
