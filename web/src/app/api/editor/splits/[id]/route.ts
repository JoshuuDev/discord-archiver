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
import type { CharacterSplit } from "@prisma/client";
import {
  readJsonBody,
  splitDeleteSchema,
  splitUpdateSchema,
} from "@/lib/editorRequests";

/** A character may cover several ranges (one row each) — cap the fan-out. */
const MAX_RANGES = 20;

interface Ctx {
  params: Promise<{ id: string }>;
}

type RangeInput = { startMessageId?: string; endMessageId?: string };
type NormalizedRange = { start: string; end: string };

/** Validate + normalize an incoming ranges payload. */
function normalizeRanges(
  raw: RangeInput[]
): { ok: true; ranges: NormalizedRange[] } | { ok: false; error: string } {
  if (raw.length === 0) {
    return { ok: false, error: "Select at least one message" };
  }
  if (raw.length > MAX_RANGES) {
    return {
      ok: false,
      error: `Too many ranges for one character (max ${MAX_RANGES})`,
    };
  }
  const ranges: NormalizedRange[] = [];
  for (const r of raw) {
    if (!r?.startMessageId || !r?.endMessageId) {
      return { ok: false, error: "Missing required fields" };
    }
    let start = r.startMessageId;
    let end = r.endMessageId;
    if (compareMessageIds(start, end) > 0) {
      [start, end] = [end, start];
    }
    ranges.push({ start, end });
  }
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      if (
        rangesOverlap(ranges[i].start, ranges[i].end, ranges[j].start, ranges[j].end)
      ) {
        return { ok: false, error: "Ranges overlap each other" };
      }
    }
  }
  return { ok: true, ranges };
}

/**
 * Every row that makes up one character: same section, same Discord user and
 * the same display fields. A character saved from several ranges is several
 * rows, and edits/deletes apply to the whole set. The addressed row is first.
 */
async function loadCharacterGroup(row: CharacterSplit): Promise<CharacterSplit[]> {
  const rows = await prisma.characterSplit.findMany({
    where: {
      sectionId: row.sectionId,
      discordUserId: row.discordUserId,
      nickname: row.nickname,
      avatarKey: row.avatarKey,
      characterPresetId: row.characterPresetId,
      deletedAt: null,
    },
    orderBy: { startMessageId: "asc" },
  });
  return [row, ...rows.filter((r) => r.id !== row.id)];
}

/** GET — load a character split (for edit form prefill) */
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

  const group = await loadCharacterGroup(split);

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
      rangeCount: group.length,
      ranges: group.map((g) => ({
        startMessageId: g.startMessageId,
        endMessageId: g.endMessageId,
      })),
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

  const parsed = await readJsonBody(req, splitUpdateSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const {
    ranges: rawRanges,
    startMessageId,
    endMessageId,
    nickname,
    avatarKey,
    characterPresetId: requestPresetId,
    baseSectionVersion,
  } = parsed.data;

  const group = await loadCharacterGroup(existing);
  const groupIds = group.map((g) => g.id);

  // The ranges this character should cover afterwards. Absent payload = keep
  // the existing spans and only rename / re-picture the character.
  let wantedRanges: NormalizedRange[] | null = null;
  if (Array.isArray(rawRanges)) {
    const norm = normalizeRanges(rawRanges);
    if (!norm.ok) {
      return NextResponse.json({ error: norm.error }, { status: 400 });
    }
    wantedRanges = norm.ranges;
  } else if (startMessageId || endMessageId) {
    const norm = normalizeRanges([
      {
        startMessageId: startMessageId ?? existing.startMessageId,
        endMessageId: endMessageId ?? existing.endMessageId,
      },
    ]);
    if (!norm.ok) {
      return NextResponse.json({ error: norm.error }, { status: 400 });
    }
    wantedRanges = norm.ranges;
  }

  if (wantedRanges) {
    const endpointIds = [
      ...new Set(wantedRanges.flatMap((r) => [r.start, r.end])),
    ];
    const msgs = await prisma.message.findMany({
      where: {
        sectionId: existing.sectionId,
        authorId: existing.discordUserId,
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

    // Other characters of this user must not overlap the new spans.
    const others = await prisma.characterSplit.findMany({
      where: {
        sectionId: existing.sectionId,
        discordUserId: existing.discordUserId,
        deletedAt: null,
        id: { notIn: groupIds },
      },
    });
    for (const r of wantedRanges) {
      for (const e of others) {
        if (rangesOverlap(r.start, r.end, e.startMessageId, e.endMessageId)) {
          return NextResponse.json(
            { error: "Range overlaps another character for this user." },
            { status: 400 }
          );
        }
      }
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
    ranges: group.map((g) => ({
      startMessageId: g.startMessageId,
      endMessageId: g.endMessageId,
    })),
  };

  /** Fields every row of this character gets on save. */
  const displayFields = {
    nickname: finalNickname,
    avatarKey: finalAvatarKey,
    characterPresetId: presetRes.characterPresetId,
    updatedById: user.discordId,
  };
  const displayUpdate = { ...displayFields, version: { increment: 1 } };

  let finalRanges: NormalizedRange[] = group.map((g) => ({
    start: g.startMessageId,
    end: g.endMessageId,
  }));
  let addressed = existing;

  if (wantedRanges) {
    // Reuse the character's rows (addressed row first), creating rows only for
    // extra ranges and soft-deleting rows the new set no longer needs.
    const reuseIds = [...groupIds];
    const results = await prisma.$transaction(
      wantedRanges.map((r, i) => {
        const reuseId = reuseIds[i];
        if (reuseId) {
          return prisma.characterSplit.update({
            where: { id: reuseId },
            data: {
              startMessageId: r.start,
              endMessageId: r.end,
              ...displayUpdate,
            },
          });
        }
        return prisma.characterSplit.create({
          data: {
            sectionId: existing.sectionId,
            discordUserId: existing.discordUserId,
            startMessageId: r.start,
            endMessageId: r.end,
            createdById: user.discordId,
            ...displayFields,
          },
        });
      })
    );

    const staleIds = reuseIds.slice(wantedRanges.length);
    if (staleIds.length) {
      await prisma.characterSplit.updateMany({
        where: { id: { in: staleIds } },
        data: {
          deletedAt: new Date(),
          version: { increment: 1 },
          updatedById: user.discordId,
        },
      });
    }

    addressed = results[0];
    finalRanges = wantedRanges;
  } else {
    // Rename / re-picture only: apply to every row of this character.
    addressed = await prisma.characterSplit.update({
      where: { id },
      data: displayUpdate,
    });
    if (groupIds.length > 1) {
      await prisma.characterSplit.updateMany({
        where: { id: { in: groupIds.slice(1) } },
        data: displayUpdate,
      });
    }
  }

  await prisma.editEvent.create({
    data: {
      sectionId: existing.sectionId,
      type: "SPLIT_UPDATE",
      entityType: "CharacterSplit",
      entityId: addressed.id,
      authorId: user.discordId,
      summary: `Updated character “${finalNickname}”${
        finalRanges.length > 1 ? ` (${finalRanges.length} ranges)` : ""
      }`,
      payloadBefore: before,
      payloadAfter: {
        nickname: finalNickname,
        avatarKey: finalAvatarKey,
        characterPresetId: presetRes.characterPresetId,
        startMessageId: finalRanges[0].start,
        endMessageId: finalRanges[0].end,
        ranges: finalRanges.map((r) => ({
          startMessageId: r.start,
          endMessageId: r.end,
        })),
      },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true, split: addressed });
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

  // The body is optional here: no body = no conflict check.
  const parsed = await readJsonBody(req, splitDeleteSchema, { allowEmpty: true });
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const baseSectionVersion = parsed.data.baseSectionVersion ?? null;

  const bump = await bumpSectionVersion(existing.sectionId, baseSectionVersion);
  if (!bump.ok) {
    return NextResponse.json(
      { error: "Conflict", version: bump.version },
      { status: 409 }
    );
  }

  const group = await loadCharacterGroup(existing);

  await prisma.characterSplit.updateMany({
    where: { id: { in: group.map((g) => g.id) } },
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
      summary: `Deleted character “${existing.nickname}”${
        group.length > 1 ? ` (${group.length} ranges)` : ""
      }`,
      payloadBefore: {
        nickname: existing.nickname,
        avatarKey: existing.avatarKey,
        characterPresetId: existing.characterPresetId,
        startMessageId: existing.startMessageId,
        endMessageId: existing.endMessageId,
        ranges: group.map((g) => ({
          startMessageId: g.startMessageId,
          endMessageId: g.endMessageId,
        })),
        discordUserId: existing.discordUserId,
        sectionId: existing.sectionId,
      },
      payloadAfter: { deleted: true },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true, deleted: group.length });
}
