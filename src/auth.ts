import { createRemoteJWKSet, jwtVerify } from "jose";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "./types";

// Cache the key set per isolate so we don't refetch Access certs on every request.
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksDomain = "";

/**
 * Checks the Cloudflare Access JWT on every /api request.
 * Access already blocks outsiders at the edge; this is a second lock in case
 * the Access app or policy is ever misconfigured. It fails closed.
 */
export const requireAccess: MiddlewareHandler<AppEnv> = async (c, next) => {
  const env = c.env;

  // Local development only: set DEV_BYPASS_AUTH=true in .dev.vars (never committed).
  if (env.DEV_BYPASS_AUTH === "true") {
    c.set("email", "dev@localhost");
    return next();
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

  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: env.ACCESS_AUD });
    const email = String(payload.email ?? "").toLowerCase();
    if (!email || (env.ALLOWED_EMAIL && email !== env.ALLOWED_EMAIL.toLowerCase())) {
      return c.json({ error: "forbidden" }, 403);
    }
    c.set("email", email);
  } catch {
    return c.json({ error: "unauthorized" }, 401);
  }
  return next();
};
