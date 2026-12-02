import { NextRequest, NextResponse } from "next/server";
import { encode } from "next-auth/jwt";
import {
  authSessionCookie,
  isLocalRequest,
  LOCAL_ADMIN_GRANTED_COOKIE,
} from "@/lib/localAccess";
import { BASE_PATH } from "@/lib/basePath";

/**
 * Local-admin auto-login (local connections only).
 *
 * Mints a REAL Auth.js session (JWE-encrypted JWT, same secret) for the
 * synthetic "Local Admin" user (role ADMINISTRATOR) so logout, UserChrome, and
 * every role check behave exactly like a Discord admin session. Also sets the
 * `archiver.local_admin_granted` cookie so the auto-grant fires only once per
 * browser — after sign-out, Discord OAuth can be tested normally.
 *
 * Security: returns 403 unless the request's real client address is loopback
 * (see isLocalRequest — spoofed X-Forwarded-For cannot pass).
 */

const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // seconds; Auth.js default

/**
 * Accepts only same-origin absolute paths. Rejects "//evil", non-paths, and any
 * backslash ("/\\evil" is treated as "//evil" by browsers).
 */
function safeRedirectPath(next: string | null): string {
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\")) {
    return next;
  }
  return `${BASE_PATH}/admin`;
}

export async function GET(req: NextRequest) {
  if (!(await isLocalRequest())) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) {
    return new NextResponse("Server misconfigured", { status: 500 });
  }

  const { name, secure } = await authSessionCookie();
  const token = await encode({
    token: {
      sub: "local",
      name: "Local Admin",
      discordId: "local",
      role: "ADMINISTRATOR",
      username: "Local Admin",
      isAdmin: true,
    },
    secret,
    salt: name,
    maxAge: SESSION_MAX_AGE,
  });

  // Fall back to the referring page path when ?next= is absent (the auto-grant
  // redirect from requireCapability does not pass one, so the tester lands back on
  // the page they were on).
  let next: string | null = req.nextUrl.searchParams.get("next");
  if (!next) {
    const referer = req.headers.get("referer");
    if (referer) {
      try {
        next = new URL(referer).pathname;
      } catch {
        // ignore malformed referer
      }
    }
  }

  const res = NextResponse.redirect(new URL(safeRedirectPath(next), req.url));
  res.cookies.set(name, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  res.cookies.set(LOCAL_ADMIN_GRANTED_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
  });
  return res;
}
