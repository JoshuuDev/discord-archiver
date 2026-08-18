import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parseSettings } from "@/lib/settings";
import { recordSettingsChanges, settingsDiff } from "@/lib/analytics/events";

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
  const patchBody = z
    .object({ settings: z.unknown().optional() })
    .passthrough()
    .safeParse(body);
  if (!patchBody.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const next = parseSettings(patchBody.data.settings ?? body);

  // Analytics: capture per-key before/after diffs (best-effort, server-side).
  const before = await prisma.appUser.findUnique({
    where: { id: discordId },
    select: { settings: true },
  });

  const user = await prisma.appUser.update({
    where: { id: discordId },
    // SAFETY: UserSettings fields are all JSON primitives (boolean | string),
    // so the object is a valid value for the Json `settings` column.
    data: { settings: next as Prisma.InputJsonValue },
    select: { settings: true },
  });

  await recordSettingsChanges(
    discordId,
    settingsDiff(
      { ...parseSettings(before?.settings) },
      { ...parseSettings(user.settings) }
    )
  );

  return NextResponse.json({
    ok: true,
    settings: parseSettings(user.settings),
  });
}
