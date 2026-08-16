import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  cascadePresetToLinkedEdits,
  deleteCharacterPreset,
  toPresetDto,
  usageCountsForPresets,
  userUsageForPresets,
} from "@/lib/characterPresets";
import { sortPresets, type PresetSortMode } from "@/lib/presetSort";

/** Fields accepted on character-preset create/update/delete bodies. */
const presetBodySchema = z
  .object({
    id: z.string().optional(),
    name: z.string().optional(),
    note: z.string().nullable().optional(),
    avatarKey: z.string().nullable().optional(),
    pinned: z.boolean().optional(),
    revertLinked: z.boolean().optional(),
  })
  .catch({});

async function requireSignedIn() {
  const session = await auth();
  const discordId = session?.user?.discordId;
  if (!discordId) return null;
  return { discordId };
}

/** GET — list the signed-in user's private character presets (?q= optional) */
export async function GET(req: NextRequest) {
  const user = await requireSignedIn();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";
  const sortParam = req.nextUrl.searchParams.get("sort") || "alpha";
  const sort: PresetSortMode =
    sortParam === "most_used" || sortParam === "recent" || sortParam === "alpha"
      ? sortParam
      : "alpha";

  const presetWhere: Prisma.CharacterPresetWhereInput = {
    deletedAt: null,
    ownerId: user.discordId,
  };
  if (q) {
    presetWhere.name = { contains: q, mode: "insensitive" };
  }

  const presets = await prisma.characterPreset.findMany({
    where: presetWhere,
  });

  const usage = await usageCountsForPresets(presets.map((p) => p.id));
  const userUsage = await userUsageForPresets(
    user.discordId,
    presets.map((p) => p.id)
  );

  const dtos = presets.map((p) => {
    const u = userUsage.get(p.id);
    return toPresetDto(
      p,
      usage.get(p.id) || 0,
      u
        ? { useCount: u.useCount, lastUsedAt: u.lastUsedAt }
        : { useCount: 0, lastUsedAt: null }
    );
  });

  const sorted = sortPresets(
    dtos.map((p) => ({
      ...p,
      userUseCount: p.userUseCount ?? 0,
      userLastUsedAt: p.userLastUsedAt ?? null,
    })),
    sort
  );

  return NextResponse.json({
    presets: sorted,
    sort,
  });
}

/** POST — create a private character preset owned by the signed-in user */
export async function POST(req: NextRequest) {
  const user = await requireSignedIn();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = presetBodySchema.parse(await req.json());
  const { name, note, avatarKey } = body;

  if (!name?.trim()) {
    return NextResponse.json({ error: "name required" }, { status: 400 });
  }

  const record = await prisma.characterPreset.create({
    data: {
      name: name.trim(),
      note: note?.trim() || null,
      avatarKey: avatarKey || null,
      ownerId: user.discordId,
      createdById: user.discordId,
      updatedById: user.discordId,
    },
  });

  return NextResponse.json({ ok: true, preset: toPresetDto(record, 0) });
}

/** PATCH — update own preset and cascade to linked overlay edits */
export async function PATCH(req: NextRequest) {
  const user = await requireSignedIn();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = presetBodySchema.parse(await req.json());
  const { id, name, note, avatarKey, pinned } = body;

  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.characterPreset.findUnique({ where: { id } });
  if (
    !existing ||
    existing.deletedAt ||
    existing.ownerId !== user.discordId
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const nextName = name !== undefined ? name.trim() : existing.name;
  if (!nextName) {
    return NextResponse.json({ error: "name required" }, { status: 400 });
  }

  const nextAvatarKey =
    avatarKey === undefined ? existing.avatarKey : avatarKey || null;
  const nextNote =
    note === undefined ? existing.note : note?.trim() || null;

  const identityChanged =
    nextName !== existing.name || nextAvatarKey !== existing.avatarKey;

  const updateData: Prisma.CharacterPresetUpdateInput = {
    name: nextName,
    note: nextNote,
    avatarKey: nextAvatarKey,
    updatedById: user.discordId,
  };
  if (pinned !== undefined) {
    updateData.pinned = pinned;
  }

  const record = await prisma.characterPreset.update({
    where: { id },
    data: updateData,
  });

  let cascade = { speakerCount: 0, splitCount: 0 };
  if (identityChanged) {
    cascade = await cascadePresetToLinkedEdits({
      presetId: id,
      name: nextName,
      avatarKey: nextAvatarKey,
      actorId: user.discordId,
    });
  }

  const [sc, sp] = await Promise.all([
    prisma.speakerOverride.count({
      where: { characterPresetId: id, deletedAt: null },
    }),
    prisma.characterSplit.count({
      where: { characterPresetId: id, deletedAt: null },
    }),
  ]);

  return NextResponse.json({
    ok: true,
    preset: toPresetDto(record, sc + sp),
    cascade,
  });
}

/** DELETE — soft-delete own preset; unlink or revert linked edits */
export async function DELETE(req: NextRequest) {
  const user = await requireSignedIn();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = presetBodySchema.parse(await req.json());
  const { id, revertLinked } = body;

  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.characterPreset.findUnique({ where: { id } });
  if (
    !existing ||
    existing.deletedAt ||
    existing.ownerId !== user.discordId
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const result = await deleteCharacterPreset({
      presetId: id,
      actorId: user.discordId,
      revertLinked: Boolean(revertLinked),
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof Error && err.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    throw err;
  }
}
