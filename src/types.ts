// The databases are left out on purpose: requests use c.get("db"), the signed-in person's own.
export interface Env {
  USERS: Record<string, string>;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  CURRENCY: string;
  DEV_BYPASS_AUTH?: string;
  DEV_EMAIL?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { email: string; db: D1Database };
};
