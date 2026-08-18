import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  toPresetDto,
  userUsageForPresets,
} from "@/lib/characterPresets";
import { sortPresets, type PresetSortMode } from "@/lib/presetSort";

/** GET — list global + own user presets for the editor selector (?q= &sort=) */
export async function GET(req: NextRequest) {
  const user = await requireEditor();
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
    OR: [{ ownerId: null }, { ownerId: user.discordId }],
  };
  if (q) {
    presetWhere.name = { contains: q, mode: "insensitive" };
  }

  const presets = await prisma.characterPreset.findMany({
    where: presetWhere,
  });

  const userUsage = await userUsageForPresets(
    user.discordId,
    presets.map((p) => p.id)
  );

  const dtos = presets.map((p) => {
    const u = userUsage.get(p.id);
    return toPresetDto(p, undefined, u
      ? { useCount: u.useCount, lastUsedAt: u.lastUsedAt }
      : { useCount: 0, lastUsedAt: null });
  });

  const sorted = sortPresets(
    dtos.map((p) => ({
      ...p,
      pinned: p.pinned,
      userUseCount: p.userUseCount ?? 0,
      userLastUsedAt: p.userLastUsedAt ?? null,
      scope: p.scope,
    })),
    sort,
    { groupByScope: true }
  );

  return NextResponse.json({
    presets: sorted,
    sort,
  });
}
