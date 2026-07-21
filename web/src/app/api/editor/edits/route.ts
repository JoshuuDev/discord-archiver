import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sectionId = req.nextUrl.searchParams.get("sectionId");
  const limit = Math.min(
    Number(req.nextUrl.searchParams.get("limit") || 50),
    100
  );

  const edits = await prisma.editEvent.findMany({
    where: sectionId
      ? { OR: [{ sectionId }, { sectionId: null }] }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  const authorIds = [...new Set(edits.map((e) => e.authorId))];
  const authors = await prisma.appUser.findMany({
    where: { id: { in: authorIds } },
    select: { id: true, username: true, displayName: true },
  });
  const nameMap = new Map(
    authors.map((a) => [a.id, a.displayName || a.username])
  );

  return NextResponse.json({
    edits: edits.map((e) => ({
      id: e.id,
      sectionId: e.sectionId,
      type: e.type,
      entityType: e.entityType,
      entityId: e.entityId,
      authorId: e.authorId,
      authorName: nameMap.get(e.authorId) ?? null,
      summary: e.summary,
      createdAt: e.createdAt.toISOString(),
    })),
  });
}
