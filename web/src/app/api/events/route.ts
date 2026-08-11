import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { createRateLimiter } from "@/lib/contact";
import { eventBatchSchema, handleTrackEvent } from "@/lib/analytics/events";

export const dynamic = "force-dynamic";

/**
 * Public client-events beacon: view/scroll/click events from the reader.
 * Rate-limited per IP (in-memory — single long-lived container, same
 * rationale as the contact limiter), zod-validated, best-effort writes.
 */
const limiter = createRateLimiter(120, 60_000);

export async function POST(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!limiter.allow(ip)) {
    return NextResponse.json({ ok: false, error: "rate limited" }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = eventBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid event" }, { status: 400 });
  }

  const session = await auth();
  const userId = session?.user?.discordId ?? null;

  const events = Array.isArray(parsed.data) ? parsed.data : [parsed.data];
  await Promise.allSettled(
    events.map((evt) => handleTrackEvent(evt, { userId, ip }))
  );

  return NextResponse.json({ ok: true });
}
