// Small hand-written validators: no extra dependency, keeps the Worker bundle
// small and well under the free plan's 10 ms CPU per request.

export class BadRequest extends Error {}

/** The JSON object a request sent. */
export async function body(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== "object") throw new BadRequest("Body must be JSON");
  return b as Record<string, unknown>;
}

/** Nothing typed: missing, null, or only spaces. */
export const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && !v.trim());

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function str(v: unknown, field: string, { max = 500, optional = false } = {}): string | null {
  if (v === undefined || v === null || v === "") {
    if (optional) return null;
    throw new BadRequest(`${field} is required`);
  }
  if (typeof v !== "string") throw new BadRequest(`${field} must be text`);
  const s = v.trim();
  if (!s && !optional) throw new BadRequest(`${field} is required`);
  if (s.length > max) throw new BadRequest(`${field} is too long (max ${max})`);
  return s || null;
}

export function date(v: unknown, field: string, optional = false): string | null {
  if ((v === undefined || v === null || v === "") && optional) return null;
  if (typeof v !== "string" || !DATE_RE.test(v)) throw new BadRequest(`${field} must be YYYY-MM-DD`);
  // Feb 31 fits the pattern but rolls over to March, so it doesn't come back the same.
  if (new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) throw new BadRequest(`${field} isn't a real date`);
  return v;
}

export function month(v: unknown): string {
  if (typeof v !== "string" || !MONTH_RE.test(v)) throw new BadRequest("month must be YYYY-MM");
  return v;
}

/** Accepts a number or numeric string in dollars, returns integer cents. */
export function cents(v: unknown, field: string, { allowZero = false } = {}): number {
  if (isBlank(v)) throw new BadRequest(`${field} can't be blank`); // Number("") is 0, which would save silently
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new BadRequest(`${field} must be a number`);
  const c = Math.round(n * 100);
  if (c < 0 || (!allowZero && c === 0)) throw new BadRequest(`${field} must be greater than 0`);
  if (c > 100_000_000_000) throw new BadRequest(`${field} is too large`);
  return c;
}

export function int(v: unknown, field: string): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) throw new BadRequest(`${field} must be a valid id`);
  return n;
}

export function oneOf<T extends string | number>(v: unknown, field: string, options: readonly T[]): T {
  if (!options.includes(v as T)) throw new BadRequest(`${field} must be one of ${options.join(", ")}`);
  return v as T;
}
