export interface Env {
  DB: D1Database;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ALLOWED_EMAIL: string;
  CURRENCY: string;
  DEV_BYPASS_AUTH?: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { email: string };
};
