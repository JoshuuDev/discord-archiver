import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  bumpGlobalVersion,
  bumpSectionVersion,
  invalidateOverlayCache,
} from "@/lib/overlay";

/**
 * Revert an edit event by applying the inverse of payloadBefore/After.
 * Soft-deletes creates; restores soft-deletes; re-applies previous speaker/split state.
 */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const editEventId = body.editEventId as string | undefined;
  if (!editEventId) {
    return NextResponse.json({ error: "editEventId required" }, { status: 400 });
  }

  const event = await prisma.editEvent.findUnique({ where: { id: editEventId } });
  if (!event) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const before = event.payloadBefore as Record<string, unknown> | null;
  const after = event.payloadAfter as Record<string, unknown> | null;

  if (event.sectionId) {
    const bump = await bumpSectionVersion(event.sectionId, null);
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  } else if (event.entityType === "SpeakerOverride") {
    await bumpGlobalVersion(null);
  }

  if (event.entityType === "SpeakerOverride") {
    const entity = await prisma.speakerOverride.findUnique({
      where: { id: event.entityId },
    });
    if (!entity) {
      return NextResponse.json({ error: "Entity gone" }, { status: 404 });
    }

    if (event.type === "SPEAKER_UPSERT") {
      if (!before) {
        // was create → soft-delete
        await prisma.speakerOverride.update({
          where: { id: entity.id },
          data: {
            deletedAt: new Date(),
            version: { increment: 1 },
            updatedById: user.discordId,
          },
        });
      } else {
        await prisma.speakerOverride.update({
          where: { id: entity.id },
          data: {
            nickname: (before.nickname as string | null) ?? null,
            avatarKey: (before.avatarKey as string | null) ?? null,
            characterPresetId:
              (before.characterPresetId as string | null | undefined) !==
              undefined
                ? ((before.characterPresetId as string | null) ?? null)
                : entity.characterPresetId,
            deletedAt: null,
            version: { increment: 1 },
            updatedById: user.discordId,
          },
        });
      }
    } else if (event.type === "SPEAKER_DELETE" && before) {
      await prisma.speakerOverride.update({
        where: { id: entity.id },
        data: {
          nickname: (before.nickname as string | null) ?? null,
          avatarKey: (before.avatarKey as string | null) ?? null,
          characterPresetId:
            (before.characterPresetId as string | null | undefined) !==
            undefined
              ? ((before.characterPresetId as string | null) ?? null)
              : entity.characterPresetId,
          deletedAt: null,
          version: { increment: 1 },
          updatedById: user.discordId,
        },
      });
    }
  } else if (event.entityType === "CharacterSplit") {
    const entity = await prisma.characterSplit.findUnique({
      where: { id: event.entityId },
    });
    if (!entity) {
      return NextResponse.json({ error: "Entity gone" }, { status: 404 });
    }

    if (event.type === "SPLIT_CREATE" || (event.type === "SPLIT_UPDATE" && !before)) {
      await prisma.characterSplit.update({
        where: { id: entity.id },
        data: {
          deletedAt: new Date(),
          version: { increment: 1 },
          updatedById: user.discordId,
        },
      });
    } else if (event.type === "SPLIT_UPDATE" && before) {
      await prisma.characterSplit.update({
        where: { id: entity.id },
        data: {
          nickname: (before.nickname as string) || entity.nickname,
          avatarKey: (before.avatarKey as string | null) ?? null,
          characterPresetId:
            (before.characterPresetId as string | null | undefined) !==
            undefined
              ? ((before.characterPresetId as string | null) ?? null)
              : entity.characterPresetId,
          startMessageId:
            (before.startMessageId as string) || entity.startMessageId,
          endMessageId: (before.endMessageId as string) || entity.endMessageId,
          deletedAt: null,
          version: { increment: 1 },
          updatedById: user.discordId,
        },
      });
    } else if (event.type === "SPLIT_DELETE" && before) {
      await prisma.characterSplit.update({
        where: { id: entity.id },
        data: {
          nickname: (before.nickname as string) || entity.nickname,
          avatarKey: (before.avatarKey as string | null) ?? null,
          characterPresetId:
            (before.characterPresetId as string | null | undefined) !==
            undefined
              ? ((before.characterPresetId as string | null) ?? null)
              : entity.characterPresetId,
          startMessageId:
            (before.startMessageId as string) || entity.startMessageId,
          endMessageId: (before.endMessageId as string) || entity.endMessageId,
          deletedAt: null,
          version: { increment: 1 },
          updatedById: user.discordId,
        },
      });
    }
  } else {
    return NextResponse.json(
      { error: "Unknown entity type" },
      { status: 400 }
    );
  }

  await prisma.editEvent.create({
    data: {
      sectionId: event.sectionId,
      type: "REVERT",
      entityType: event.entityType,
      entityId: event.entityId,
      authorId: user.discordId,
      summary: `Reverted: ${event.summary}`,
      payloadBefore: (after as object) ?? undefined,
      payloadAfter: (before as object) ?? { revertedFrom: event.id },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true });
}
