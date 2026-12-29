// Who may sign in, and which database holds their data. Each person has a database of their own,
// so one person's queries can't reach another's rows.

/** env.USERS (wrangler.jsonc) maps each email to a database binding: { "a@b.c": "DB" }. */
export function databaseFor<T>(env: { USERS?: Record<string, string> }, email: string): T | null {
  const users = Object.entries(env.USERS ?? {});
  const binding = users.find(([address]) => address.toLowerCase() === email.toLowerCase())?.[1];
  return binding ? ((env as Record<string, unknown>)[binding] as T) ?? null : null;
}
