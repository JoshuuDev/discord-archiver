import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  bumpSectionVersion,
  compareMessageIds,
  invalidateOverlayCache,
  rangesOverlap,
} from "@/lib/overlay";

interface Ctx {
  params: Promise<{ id: string }>;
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
  const {
    startMessageId,
    endMessageId,
    nickname,
    avatarKey,
    baseSectionVersion,
  } = body as {
    startMessageId?: string;
    endMessageId?: string;
    nickname?: string;
    avatarKey?: string | null;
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
    startMessageId: existing.startMessageId,
    endMessageId: existing.endMessageId,
  };

  const record = await prisma.characterSplit.update({
    where: { id },
    data: {
      startMessageId: start,
      endMessageId: end,
      nickname: nickname?.trim() || existing.nickname,
      avatarKey: avatarKey === undefined ? existing.avatarKey : avatarKey,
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
