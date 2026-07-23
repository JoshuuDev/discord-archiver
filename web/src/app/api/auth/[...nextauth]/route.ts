import { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { AUTH_BASE_PATH, BASE_PATH } from "@/lib/basePath";

/**
 * Next.js basePath can make route handlers see paths without the prefix
 * (e.g. /api/auth/session). Auth.js basePath is /archive/api/auth, so we
 * rewrite the request URL to the full public path before handing off.
 */
function withAuthPathname(req: NextRequest): NextRequest {
  const url = new URL(req.url);
  if (!url.pathname.startsWith(AUTH_BASE_PATH)) {
    // Prefer /api/auth/* → /archive/api/auth/*
    if (url.pathname.startsWith("/api/auth")) {
      url.pathname = `${BASE_PATH}${url.pathname}`;
    } else if (!url.pathname.startsWith(BASE_PATH)) {
      url.pathname = `${BASE_PATH}${url.pathname.startsWith("/") ? "" : "/"}${url.pathname}`;
    }
  }
  return new NextRequest(url, req);
}

export const GET = (req: NextRequest) => handlers.GET(withAuthPathname(req));
export const POST = (req: NextRequest) => handlers.POST(withAuthPathname(req));
