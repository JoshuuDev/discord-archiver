import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: sectionId } = await context.params;
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const limitRaw = Number(url.searchParams.get("limit") || MESSAGE_PAGE_SIZE);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : MESSAGE_PAGE_SIZE), 100);

  const section = await prisma.section.findUnique({
    where: { id: sectionId },
    select: { id: true },
  });
  if (!section) {
    return NextResponse.json({ error: "Section not found" }, { status: 404 });
  }

  const rows = await prisma.message.findMany({
    where: { sectionId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    ...(cursor
      ? {
          cursor: { id: cursor },
          skip: 1,
        }
      : {}),
    include: {
      attachments: true,
    },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const messages = await mapMessagesToDto(page, sectionId);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  return NextResponse.json({
    messages,
    nextCursor,
    hasMore,
  });
}
