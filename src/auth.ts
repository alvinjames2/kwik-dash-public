import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Context, MiddlewareHandler, Next } from "hono";
import type { AppEnv } from "./types";
import { databaseFor } from "./users";

// Cache the key set per isolate so we don't refetch Access certs on every request.
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksDomain = "";

/**
 * Checks the Cloudflare Access JWT on every /api request.
 * Access already blocks outsiders at the edge; this is a second lock in case
 * the Access app or policy is ever misconfigured. It fails closed.
 * The verified email then decides whose database the request gets.
 */
export const requireAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const env = c.env;

  // Local development only: set DEV_BYPASS_AUTH=true in .dev.vars (never committed).
  // DEV_EMAIL picks whose dashboard to open; without it, the first person in USERS.
  if (env.DEV_BYPASS_AUTH === "true") {
    return openFor(c, env.DEV_EMAIL || Object.keys(env.USERS)[0], next);
  }

  const token = c.req.header("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD || env.ACCESS_AUD.startsWith("REPLACE")) {
    return c.json({ error: "unauthorized" }, 401);
  }

  const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`;
  if (!jwks || jwksDomain !== issuer) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksDomain = issuer;
  }

  let email: string;
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: env.ACCESS_AUD });
    email = String(payload.email ?? "").toLowerCase();
  } catch {
    return c.json({ error: "unauthorized" }, 401);
  }
  return openFor(c, email, next);
};

async function openFor(c: Context<AppEnv>, email: string, next: Next) {
  const db = databaseFor<D1Database>(c.env, email);
  if (!db) return c.json({ error: "forbidden" }, 403);
  c.set("email", email);
  c.set("db", db);
  await next();
  // Tells the service worker whose data this is, so saved copies never cross between people.
  c.header("x-kwik-user", encodeURIComponent(email));
}
