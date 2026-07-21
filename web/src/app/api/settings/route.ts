import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseSettings } from "@/lib/settings";

/** GET — signed-in user's settings from DB */
export async function GET() {
  const session = await auth();
  const discordId = session?.user?.discordId;
  if (!discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const user = await prisma.appUser.findUnique({
    where: { id: discordId },
    select: { settings: true },
  });

  return NextResponse.json({
    settings: parseSettings(user?.settings),
  });
}

/** PATCH — merge/replace settings for signed-in user */
export async function PATCH(req: NextRequest) {
  const session = await auth();
  const discordId = session?.user?.discordId;
  if (!discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const next = parseSettings(
    (body as { settings?: unknown }).settings ?? body
  );

  const user = await prisma.appUser.update({
    where: { id: discordId },
    data: { settings: next as object },
    select: { settings: true },
  });

  return NextResponse.json({
    ok: true,
    settings: parseSettings(user.settings),
  });
}
