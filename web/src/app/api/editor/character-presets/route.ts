import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { toPresetDto } from "@/lib/characterPresets";

/** GET — list global + own user presets for the editor selector (?q= optional) */
export async function GET(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const q = req.nextUrl.searchParams.get("q")?.trim() || "";

  const presets = await prisma.characterPreset.findMany({
    where: {
      deletedAt: null,
      OR: [{ ownerId: null }, { ownerId: user.discordId }],
      ...(q
        ? { name: { contains: q, mode: "insensitive" as const } }
        : {}),
    },
    orderBy: [{ name: "asc" }],
  });

  // Prefer user's private presets first, then global; name already asc within groups
  const sorted = [...presets].sort((a, b) => {
    const aUser = a.ownerId ? 0 : 1;
    const bUser = b.ownerId ? 0 : 1;
    if (aUser !== bUser) return aUser - bUser;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return NextResponse.json({
    presets: sorted.map((p) => toPresetDto(p)),
  });
}
