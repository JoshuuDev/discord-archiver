import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  bumpSectionVersion,
  compareMessageIds,
  invalidateOverlayCache,
  rangesOverlap,
} from "@/lib/overlay";

/** POST — create character split (non-overlapping) */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const {
    sectionId,
    discordUserId,
    startMessageId,
    endMessageId,
    nickname,
    avatarKey,
    baseSectionVersion,
  } = body as {
    sectionId: string;
    discordUserId: string;
    startMessageId: string;
    endMessageId: string;
    nickname: string;
    avatarKey?: string | null;
    baseSectionVersion?: number | null;
  };

  if (!sectionId || !discordUserId || !startMessageId || !endMessageId || !nickname?.trim()) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  // Normalize order
  let start = startMessageId;
  let end = endMessageId;
  if (compareMessageIds(start, end) > 0) {
    [start, end] = [end, start];
  }

  // Validate messages belong to author in section
  const msgs = await prisma.message.findMany({
    where: {
      sectionId,
      authorId: discordUserId,
      id: { in: [start, end] },
    },
    select: { id: true, authorId: true },
  });
  if (msgs.length < 1) {
    return NextResponse.json(
      { error: "Start/end messages not found for this user in section" },
      { status: 400 }
    );
  }

  const existing = await prisma.characterSplit.findMany({
    where: {
      sectionId,
      discordUserId,
      deletedAt: null,
    },
  });

  for (const e of existing) {
    if (rangesOverlap(start, end, e.startMessageId, e.endMessageId)) {
      return NextResponse.json(
        {
          error:
            "This range overlaps an existing character for the same user. Edit or delete the other character first.",
        },
        { status: 400 }
      );
    }
  }

  const bump = await bumpSectionVersion(sectionId, baseSectionVersion ?? null);
  if (!bump.ok) {
    return NextResponse.json(
      { error: "Conflict", version: bump.version },
      { status: 409 }
    );
  }

  const record = await prisma.characterSplit.create({
    data: {
      sectionId,
      discordUserId,
      startMessageId: start,
      endMessageId: end,
      nickname: nickname.trim(),
      avatarKey: avatarKey ?? null,
      createdById: user.discordId,
      updatedById: user.discordId,
    },
  });

  await prisma.editEvent.create({
    data: {
      sectionId,
      type: "SPLIT_CREATE",
      entityType: "CharacterSplit",
      entityId: record.id,
      authorId: user.discordId,
      summary: `Character “${record.nickname}” for ${discordUserId}`,
      payloadAfter: {
        nickname: record.nickname,
        avatarKey: record.avatarKey,
        startMessageId: start,
        endMessageId: end,
        discordUserId,
        sectionId,
      },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true, split: record });
}
