import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { resolveCharacterPresetId } from "@/lib/characterPresets";
import {
  compareMessageIds,
  OverlaySaveRejected,
  overlaySaveResponse,
  rangesOverlap,
  withOverlayBump,
} from "@/lib/overlay";

/** A character may cover several ranges (one row each) — cap the fan-out. */
const MAX_RANGES = 20;

/** POST — create a character (one non-overlapping split row per range) */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: all required fields are validated below; optional fields are read
  // defensively (?? / !== undefined) throughout.
  const {
    sectionId,
    discordUserId,
    nickname,
    avatarKey,
    characterPresetId: requestPresetId,
    baseSectionVersion,
  } = body as {
    sectionId: string;
    discordUserId: string;
    nickname: string;
    avatarKey?: string | null;
    characterPresetId?: string | null;
    baseSectionVersion?: number | null;
  };

  // `ranges` is the current shape; startMessageId/endMessageId stay supported
  // as a single-range payload.
  const rawRanges = (Array.isArray(body?.ranges)
    ? body.ranges
    : [
        {
          startMessageId: body?.startMessageId,
          endMessageId: body?.endMessageId,
        },
      ]) as { startMessageId?: string; endMessageId?: string }[];

  if (!sectionId || !discordUserId || !nickname?.trim()) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }
  if (rawRanges.length === 0) {
    return NextResponse.json(
      { error: "Select at least one message" },
      { status: 400 }
    );
  }
  if (rawRanges.length > MAX_RANGES) {
    return NextResponse.json(
      { error: `Too many ranges for one character (max ${MAX_RANGES})` },
      { status: 400 }
    );
  }

  // Normalize order inside each range.
  const ranges: { start: string; end: string }[] = [];
  for (const r of rawRanges) {
    if (!r?.startMessageId || !r?.endMessageId) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }
    let start = r.startMessageId;
    let end = r.endMessageId;
    if (compareMessageIds(start, end) > 0) {
      [start, end] = [end, start];
    }
    ranges.push({ start, end });
  }

  // Defense in depth: the editor sends maximal runs (which cannot overlap),
  // but a hand-rolled payload must not be able to write overlapping rows.
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      if (
        rangesOverlap(ranges[i].start, ranges[i].end, ranges[j].start, ranges[j].end)
      ) {
        return NextResponse.json(
          { error: "Ranges overlap each other" },
          { status: 400 }
        );
      }
    }
  }

  // Validate every endpoint is a message from this author in this section.
  const endpointIds = [...new Set(ranges.flatMap((r) => [r.start, r.end]))];
  const msgs = await prisma.message.findMany({
    where: {
      sectionId,
      authorId: discordUserId,
      id: { in: endpointIds },
    },
    select: { id: true },
  });
  if (msgs.length !== endpointIds.length) {
    return NextResponse.json(
      { error: "Start/end messages not found for this user in section" },
      { status: 400 }
    );
  }

  const finalNickname = nickname.trim();
  const finalAvatarKey = avatarKey ?? null;

  const presetRes = await resolveCharacterPresetId({
    requestPresetId,
    existingPresetId: null,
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

  // Bump, overlap check and writes commit together. The bump locks the section's
  // version row, so a concurrent save for this section waits here and then sees
  // these rows in its own overlap check.
  let records;
  try {
    records = await withOverlayBump(
      { scope: "section", sectionId },
      baseSectionVersion ?? null,
      async (tx) => {
        const existing = await tx.characterSplit.findMany({
          where: {
            sectionId,
            discordUserId,
            deletedAt: null,
          },
        });

        for (const r of ranges) {
          for (const e of existing) {
            if (rangesOverlap(r.start, r.end, e.startMessageId, e.endMessageId)) {
              throw new OverlaySaveRejected(
                {
                  error:
                    "This range overlaps an existing character for the same user. Edit or delete the other character first.",
                },
                400
              );
            }
          }
        }

        const created = [];
        for (const r of ranges) {
          created.push(
            await tx.characterSplit.create({
              data: {
                sectionId,
                discordUserId,
                startMessageId: r.start,
                endMessageId: r.end,
                nickname: finalNickname,
                avatarKey: finalAvatarKey,
                characterPresetId: presetRes.characterPresetId,
                createdById: user.discordId,
                updatedById: user.discordId,
              },
            })
          );
        }

        await tx.editEvent.create({
          data: {
            sectionId,
            type: "SPLIT_CREATE",
            entityType: "CharacterSplit",
            entityId: created[0].id,
            authorId: user.discordId,
            summary: `Character “${finalNickname}” for ${discordUserId}${
              ranges.length > 1 ? ` (${ranges.length} ranges)` : ""
            }`,
            payloadAfter: {
              nickname: finalNickname,
              avatarKey: finalAvatarKey,
              characterPresetId: presetRes.characterPresetId,
              startMessageId: ranges[0].start,
              endMessageId: ranges[0].end,
              ranges: ranges.map((r) => ({
                startMessageId: r.start,
                endMessageId: r.end,
              })),
              discordUserId,
              sectionId,
            },
          },
        });

        return created;
      }
    );
  } catch (err) {
    if (err instanceof OverlaySaveRejected) return overlaySaveResponse(err);
    throw err;
  }

  return NextResponse.json({ ok: true, splits: records, split: records[0] });
}
