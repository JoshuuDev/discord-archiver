import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { resolveCharacterPresetId } from "@/lib/characterPresets";
import {
  bumpSectionVersion,
  compareMessageIds,
  invalidateOverlayCache,
  rangesOverlap,
} from "@/lib/overlay";
import { getMinioUrl } from "@/lib/utils";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** GET — load a single character split (for edit form prefill) */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const split = await prisma.characterSplit.findUnique({ where: { id } });
  if (!split || split.deletedAt) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  return NextResponse.json({
    split: {
      id: split.id,
      sectionId: split.sectionId,
      discordUserId: split.discordUserId,
      startMessageId: split.startMessageId,
      endMessageId: split.endMessageId,
      nickname: split.nickname,
      avatarKey: split.avatarKey,
      avatarUrl: getMinioUrl(split.avatarKey, "avatars"),
      characterPresetId: split.characterPresetId,
      version: split.version,
    },
  });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const existing = await prisma.characterSplit.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const body = await req.json();
  // SAFETY: all fields are optional here and read defensively (?? existing /
  // !== undefined) below, so no unchecked access follows the cast.
  const {
    startMessageId,
    endMessageId,
    nickname,
    avatarKey,
    characterPresetId: requestPresetId,
    baseSectionVersion,
  } = body as {
    startMessageId?: string;
    endMessageId?: string;
    nickname?: string;
    avatarKey?: string | null;
    characterPresetId?: string | null;
    baseSectionVersion?: number | null;
  };

  let start = startMessageId ?? existing.startMessageId;
  let end = endMessageId ?? existing.endMessageId;
  if (compareMessageIds(start, end) > 0) {
    [start, end] = [end, start];
  }

  const others = await prisma.characterSplit.findMany({
    where: {
      sectionId: existing.sectionId,
      discordUserId: existing.discordUserId,
      deletedAt: null,
      NOT: { id },
    },
  });

  for (const e of others) {
    if (rangesOverlap(start, end, e.startMessageId, e.endMessageId)) {
      return NextResponse.json(
        { error: "Range overlaps another character for this user." },
        { status: 400 }
      );
    }
  }

  const finalNickname = nickname?.trim() || existing.nickname;
  const finalAvatarKey =
    avatarKey === undefined ? existing.avatarKey : avatarKey;

  const presetRes = await resolveCharacterPresetId({
    requestPresetId,
    existingPresetId: existing.characterPresetId,
    nickname: finalNickname,
    avatarKey: finalAvatarKey,
    finalAvatarKey,
    finalNickname,
    actorId: user.discordId,
  });
  if (!presetRes.ok) {
    return NextResponse.json(
      { error: presetRes.error },
      { status: presetRes.status }
    );
  }

  const bump = await bumpSectionVersion(
    existing.sectionId,
    baseSectionVersion ?? null
  );
  if (!bump.ok) {
    return NextResponse.json(
      { error: "Conflict", version: bump.version },
      { status: 409 }
    );
  }

  const before = {
    nickname: existing.nickname,
    avatarKey: existing.avatarKey,
    characterPresetId: existing.characterPresetId,
    startMessageId: existing.startMessageId,
    endMessageId: existing.endMessageId,
  };

  const record = await prisma.characterSplit.update({
    where: { id },
    data: {
      startMessageId: start,
      endMessageId: end,
      nickname: finalNickname,
      avatarKey: finalAvatarKey,
      characterPresetId: presetRes.characterPresetId,
      version: { increment: 1 },
      updatedById: user.discordId,
    },
  });

  await prisma.editEvent.create({
    data: {
      sectionId: existing.sectionId,
      type: "SPLIT_UPDATE",
      entityType: "CharacterSplit",
      entityId: record.id,
      authorId: user.discordId,
      summary: `Updated character “${record.nickname}”`,
      payloadBefore: before,
      payloadAfter: {
        nickname: record.nickname,
        avatarKey: record.avatarKey,
        characterPresetId: record.characterPresetId,
        startMessageId: start,
        endMessageId: end,
      },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true, split: record });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx.params;
  const existing = await prisma.characterSplit.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let baseSectionVersion: number | null = null;
  try {
    const body = await req.json();
    baseSectionVersion = body.baseSectionVersion ?? null;
  } catch {
    // empty body ok
  }

  const bump = await bumpSectionVersion(
    existing.sectionId,
    baseSectionVersion
  );
  if (!bump.ok) {
    return NextResponse.json(
      { error: "Conflict", version: bump.version },
      { status: 409 }
    );
  }

  await prisma.characterSplit.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      version: { increment: 1 },
      updatedById: user.discordId,
    },
  });

  await prisma.editEvent.create({
    data: {
      sectionId: existing.sectionId,
      type: "SPLIT_DELETE",
      entityType: "CharacterSplit",
      entityId: id,
      authorId: user.discordId,
      summary: `Deleted character “${existing.nickname}”`,
      payloadBefore: {
        nickname: existing.nickname,
        avatarKey: existing.avatarKey,
        characterPresetId: existing.characterPresetId,
        startMessageId: existing.startMessageId,
        endMessageId: existing.endMessageId,
        discordUserId: existing.discordUserId,
        sectionId: existing.sectionId,
      },
      payloadAfter: { deleted: true },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true });
}
