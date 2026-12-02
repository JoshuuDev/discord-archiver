import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { SpeakerOverride } from "@prisma/client";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  OverlaySaveRejected,
  overlaySaveResponse,
  speakerWatermark,
  withOverlayBump,
  type OverlayWatermark,
} from "@/lib/overlay";
import { editRevertSchema, readJsonBody } from "@/lib/editorRequests";

/** Shape of the payloadBefore/payloadAfter JSON snapshots written by edit events. */
const editPayloadSchema = z
  .object({
    nickname: z.string().nullable().optional(),
    avatarKey: z.string().nullable().optional(),
    characterPresetId: z.string().nullable().optional(),
    sectionId: z.string().nullable().optional(),
    chapterId: z.string().nullable().optional(),
    scope: z.string().optional(),
    startMessageId: z.string().optional(),
    endMessageId: z.string().optional(),
  })
  .catch({});

/**
 * Revert an edit event by applying the inverse of payloadBefore/After.
 * Soft-deletes creates; restores soft-deletes; re-applies previous speaker/split state.
 */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = await readJsonBody(req, editRevertSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const { editEventId } = parsed.data;
  if (!editEventId) {
    return NextResponse.json({ error: "editEventId required" }, { status: 400 });
  }

  const event = await prisma.editEvent.findUnique({ where: { id: editEventId } });
  if (!event) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Parse the stored JSON snapshots at the boundary: null stays null (a create
  // event has no before-state), malformed values degrade to an empty payload
  // rather than crashing the revert.
  const before = z.union([z.null(), editPayloadSchema]).parse(event.payloadBefore);
  const after = z.union([z.null(), editPayloadSchema]).parse(event.payloadAfter);

  // Scope watermark. A SpeakerOverride row carries its own scope, so bump exactly
  // that one — a campaign edit must invalidate every section in its chapter, and a
  // session edit must not touch the global watermark.
  let speakerEntity: SpeakerOverride | null = null;
  if (event.entityType === "SpeakerOverride") {
    speakerEntity = await prisma.speakerOverride.findUnique({
      where: { id: event.entityId },
    });
    if (!speakerEntity) {
      return NextResponse.json({ error: "Entity gone" }, { status: 404 });
    }
  }
  const wm: OverlayWatermark | null = speakerEntity
    ? speakerWatermark(speakerEntity)
    : event.sectionId
      ? { scope: "section", sectionId: event.sectionId }
      : null;

  // The bump and the revert's writes commit together, so a revert that fails
  // part-way leaves neither the rows nor the version changed.
  try {
    await withOverlayBump(wm, null, async (tx) => {
      if (event.entityType === "SpeakerOverride") {
        const entity = speakerEntity;
        if (!entity) {
          throw new OverlaySaveRejected({ error: "Entity gone" }, 404);
        }

        if (event.type === "SPEAKER_UPSERT") {
          if (!before) {
            // was create → soft-delete
            await tx.speakerOverride.update({
              where: { id: entity.id },
              data: {
                deletedAt: new Date(),
                version: { increment: 1 },
                updatedById: user.discordId,
              },
            });
          } else {
            await tx.speakerOverride.update({
              where: { id: entity.id },
              data: {
                nickname: before.nickname ?? null,
                avatarKey: before.avatarKey ?? null,
                characterPresetId:
                  before.characterPresetId !== undefined
                    ? before.characterPresetId ?? null
                    : entity.characterPresetId,
                chapterId:
                  before.chapterId !== undefined
                    ? before.chapterId ?? null
                    : entity.chapterId,
                deletedAt: null,
                version: { increment: 1 },
                updatedById: user.discordId,
              },
            });
          }
        } else if (event.type === "SPEAKER_DELETE" && before) {
          await tx.speakerOverride.update({
            where: { id: entity.id },
            data: {
              nickname: before.nickname ?? null,
              avatarKey: before.avatarKey ?? null,
              characterPresetId:
                before.characterPresetId !== undefined
                  ? before.characterPresetId ?? null
                  : entity.characterPresetId,
              chapterId:
                before.chapterId !== undefined
                  ? before.chapterId ?? null
                  : entity.chapterId,
              deletedAt: null,
              version: { increment: 1 },
              updatedById: user.discordId,
            },
          });
        }
      } else if (event.entityType === "CharacterSplit") {
        const entity = await tx.characterSplit.findUnique({
          where: { id: event.entityId },
        });
        if (!entity) {
          throw new OverlaySaveRejected({ error: "Entity gone" }, 404);
        }

        if (event.type === "SPLIT_CREATE" || (event.type === "SPLIT_UPDATE" && !before)) {
          await tx.characterSplit.update({
            where: { id: entity.id },
            data: {
              deletedAt: new Date(),
              version: { increment: 1 },
              updatedById: user.discordId,
            },
          });
        } else if (event.type === "SPLIT_UPDATE" && before) {
          await tx.characterSplit.update({
            where: { id: entity.id },
            data: {
              nickname: before.nickname || entity.nickname,
              avatarKey: before.avatarKey ?? null,
              characterPresetId:
                before.characterPresetId !== undefined
                  ? before.characterPresetId ?? null
                  : entity.characterPresetId,
              startMessageId: before.startMessageId || entity.startMessageId,
              endMessageId: before.endMessageId || entity.endMessageId,
              deletedAt: null,
              version: { increment: 1 },
              updatedById: user.discordId,
            },
          });
        } else if (event.type === "SPLIT_DELETE" && before) {
          await tx.characterSplit.update({
            where: { id: entity.id },
            data: {
              nickname: before.nickname || entity.nickname,
              avatarKey: before.avatarKey ?? null,
              characterPresetId:
                before.characterPresetId !== undefined
                  ? before.characterPresetId ?? null
                  : entity.characterPresetId,
              startMessageId: before.startMessageId || entity.startMessageId,
              endMessageId: before.endMessageId || entity.endMessageId,
              deletedAt: null,
              version: { increment: 1 },
              updatedById: user.discordId,
            },
          });
        }
      } else {
        throw new OverlaySaveRejected({ error: "Unknown entity type" }, 400);
      }

      await tx.editEvent.create({
        data: {
          sectionId: event.sectionId,
          type: "REVERT",
          entityType: event.entityType,
          entityId: event.entityId,
          authorId: user.discordId,
          summary: `Reverted: ${event.summary}`,
          payloadBefore: after ?? undefined,
          payloadAfter: before ?? { revertedFrom: event.id },
        },
      });
    });
  } catch (err) {
    // Includes restoring a row whose scope already has another active
    // override (unique violation), reported as a 409 conflict.
    if (err instanceof OverlaySaveRejected) return overlaySaveResponse(err);
    throw err;
  }

  return NextResponse.json({ ok: true });
}
