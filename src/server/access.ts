import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

export type Role = "employee" | "reviewer";
export interface User {
  name: string;
  role: Role;
}
export type Users = Map<string, { password: Buffer; role: Role }>;
export type AppEnv = { Variables: { user?: User } };

const digest = (s: string) => createHash("sha256").update(s).digest();

/** USERS="anna:password:reviewer,ben:password:employee". Unset means no logins (local use only). */
export function usersFromEnv(value: string | undefined): Users | undefined {
  if (!value?.trim()) return undefined;
  const users: Users = new Map();
  for (const entry of value.split(",")) {
    const [name, password, role] = entry.trim().split(":");
    if (!name || !password || (role !== "employee" && role !== "reviewer")) {
      throw new Error('USERS must look like "name:password:employee,name:password:reviewer"');
    }
    users.set(name, { password: digest(password), role });
  }
  return users;
}

/** HTTP Basic login: the browser asks for name and password, so the UI needs no login page. */
export function login(users: Users | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!users) return next();
    const [scheme, encoded] = (c.req.header("authorization") ?? "").split(" ");
    if (scheme === "Basic" && encoded) {
      const decoded = Buffer.from(encoded, "base64").toString("utf8");
      const colon = decoded.indexOf(":");
      const name = decoded.slice(0, colon);
      const user = users.get(name);
      if (user && timingSafeEqual(user.password, digest(decoded.slice(colon + 1)))) {
        c.set("user", { name, role: user.role });
        return next();
      }
    }
    return c.json({ error: "Please log in" }, 401, { "WWW-Authenticate": 'Basic realm="Sourcewise"' });
  };
}

/** Browsers attach the login to requests that other websites trigger, so refuse those. */
export function sameOrigin(allowed: string[] = []): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && c.req.method !== "GET" && !allowed.includes(origin)) {
      const host = URL.canParse(origin) ? new URL(origin).host : "";
      if (host !== (c.req.header("host") ?? new URL(c.req.url).host)) {
        return c.json({ error: "Request from another website refused" }, 403);
      }
    }
    return next();
  };
}

/** At most `limit` calls per person per minute. Without logins, everyone shares one limit. */
export function perMinute(limit: number): MiddlewareHandler<AppEnv> {
  let windowStart = 0;
  let counts = new Map<string, number>();
  return async (c, next) => {
    if (Date.now() - windowStart >= 60_000) {
      windowStart = Date.now();
      counts = new Map();
    }
    const who = c.get("user")?.name ?? "";
    const n = (counts.get(who) ?? 0) + 1;
    counts.set(who, n);
    if (n > limit) return c.json({ error: "Too many questions, try again in a minute" }, 429);
    return next();
  };
}
