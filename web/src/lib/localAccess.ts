import { cookies, headers } from "next/headers";

/**
 * Local-admin auto-login helpers.
 *
 * "Local" means the request's real client address is loopback. All client
 * traffic reaches the app through Caddy, which APPENDS the true peer IP as the
 * LAST X-Forwarded-For entry — so only the rightmost entry is trusted, and an
 * external client's spoofed `X-Forwarded-For: 127.0.0.1` (landing left of its
 * real IP) can never pass as local. Requests without X-Forwarded-For are only
 * trusted outside production: the host dev server binds 127.0.0.1 (unreachable
 * externally), while prod traffic always arrives via Caddy, which always sets
 * the header.
 */

/** Marks that the local auto-grant has already been used in this browser. */
export const LOCAL_ADMIN_GRANTED_COOKIE = "archiver.local_admin_granted";

/** Loopback address forms (IPv4, IPv6, IPv4-mapped, bracketed). */
const LOOPBACK = new Set([
  "127.0.0.1",
  "::1",
  "[::1]",
  "::ffff:127.0.0.1",
]);

/** True when the request's real client address is loopback. */
export async function isLocalRequest(): Promise<boolean> {
  const h = await headers();
  const xff = h.get("x-forwarded-for");
  if (xff) {
    const entries = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = entries[entries.length - 1] ?? "";
    const ip = last.split(":")[0]; // strip IPv4 port if present
    return LOOPBACK.has(last) || LOOPBACK.has(ip);
  }
  // No proxy in front: direct connection. Only reachable on the loopback-bound
  // dev server (NODE_ENV=development); prod always goes through Caddy.
  return process.env.NODE_ENV !== "production";
}

/** Whether the local auto-grant has already been used in this browser. */
export async function isLocalAdminGranted(): Promise<boolean> {
  const jar = await cookies();
  return jar.has(LOCAL_ADMIN_GRANTED_COOKIE);
}

/**
 * Auth.js session cookie name + Secure flag, replicating @auth/core's own
 * inference (env URL first, else x-forwarded-proto — see
 * @auth/core/src/lib/utils/env.ts and assert.ts "useSecureCookies").
 *
 * The cookie name doubles as the JWT HKDF salt, so minting and reading must
 * agree exactly — keep this in sync if Auth.js defaults ever change.
 */
export async function authSessionCookie(): Promise<{
  name: string;
  secure: boolean;
}> {
  const envUrl = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
  let secure: boolean;
  if (envUrl) {
    try {
      secure = new URL(envUrl).protocol === "https:";
    } catch {
      secure = false;
    }
  } else {
    const h = await headers();
    const proto = (h.get("x-forwarded-proto") ?? "https").split(",")[0].trim();
    const normalized = proto.endsWith(":") ? proto : `${proto}:`;
    secure = normalized === "https:";
  }
  return {
    name: secure ? "__Secure-authjs.session-token" : "authjs.session-token",
    secure,
  };
}
