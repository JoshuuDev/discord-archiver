import { NextRequest, NextResponse } from "next/server";
import {
  contactSchema,
  createRateLimiter,
  isSpam,
  sendContactEmail,
} from "@/lib/contact";

// Per-IP sliding window: 3 messages per hour. In-memory is fine — the web
// app is a single long-lived container.
const contactLimiter = createRateLimiter(3, 60 * 60 * 1000);

/** First X-Forwarded-For entry (set by Caddy), or a shared fallback. */
function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded ? forwarded.split(",")[0].trim() : "unknown";
}

export async function POST(req: NextRequest) {
  if (!contactLimiter.allow(clientIp(req))) {
    return NextResponse.json(
      { error: "Too many messages. Please try again later." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 }
    );
  }

  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message ?? "Invalid input.";
    return NextResponse.json({ error: first }, { status: 400 });
  }

  // Honeypot: act as if the message was accepted so bots never learn the
  // field exists — but do not send anything.
  if (isSpam(parsed.data)) {
    return NextResponse.json({ ok: true });
  }

  try {
    await sendContactEmail(parsed.data);
  } catch (err) {
    // Log for the operator; keep the visitor-facing message generic.
    console.error("Contact form: failed to send message", err);
    return NextResponse.json(
      { error: "Could not send your message. Please try again later." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
