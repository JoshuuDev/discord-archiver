import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { clientIp } from "@/lib/clientIp";
import {
  contactSchema,
  isSpam,
  requiresLogin,
  sendContactEmail,
  type SessionIdentity,
} from "@/lib/contact";
import { createRateLimiter } from "@/lib/searchGuards";

// Per-IP: a burst of 3 messages, refilled at 3 per hour. In-memory is fine —
// the web app is a single long-lived container.
const contactLimiter = createRateLimiter({
  capacity: 3,
  refillPerSecond: 3 / 3600,
});

export async function POST(req: NextRequest) {
  if (!contactLimiter.take(clientIp(req))) {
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

  // Data-privacy requests need the sender's identity: require sign-in.
  const session = await auth();
  if (requiresLogin(parsed.data.type) && !session?.user?.discordId) {
    return NextResponse.json(
      { error: "Please sign in with Discord to submit this request." },
      { status: 401 }
    );
  }

  const identity: SessionIdentity | null = session?.user?.discordId
    ? {
        discordId: session.user.discordId,
        username: session.user.username ?? null,
        name: session.user.name ?? null,
        email: session.user.email ?? null,
        role: session.user.role ?? null,
      }
    : null;

  try {
    await sendContactEmail(parsed.data, identity);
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
