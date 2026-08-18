import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/roles";
import type { AppRole } from "@prisma/client";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: sectionId } = await context.params;
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const around = url.searchParams.get("around");
  const limitRaw = Number(url.searchParams.get("limit") || MESSAGE_PAGE_SIZE);
  const limit = Math.min(Math.max(1, Number.isFinite(limitRaw) ? limitRaw : MESSAGE_PAGE_SIZE), 100);

  const section = await prisma.section.findUnique({
    where: { id: sectionId },
    select: { id: true },
  });
  if (!section) {
    return NextResponse.json({ error: "Section not found" }, { status: 404 });
  }

  const session = await auth();
  const role =
    // SAFETY: the session role is written by the auth callback from the DB
    // role column, whose values are the AppRole enum.
    (session?.user?.role as AppRole | null | undefined) ?? null;
  const isAdmin = canAccessAdmin(role);

  let hiddenIds: string[] = [];
  if (!isAdmin) {
    const allHidden = await prisma.messageContentOverride.findMany({
      where: { hidden: true, deletedAt: null },
      select: { messageId: true },
      take: 20_000,
    });
    hiddenIds = allHidden.map((h: { messageId: string }) => h.messageId);
  }

  const messageWhere: Prisma.MessageWhereInput = { sectionId };
  if (hiddenIds.length) {
    messageWhere.id = { notIn: hiddenIds };
  }

  if (around && !cursor) {
    const target = await prisma.message.findFirst({
      where: { id: around, sectionId },
      select: { id: true, createdAt: true },
    });
    if (target) {
      messageWhere.OR = [
        { createdAt: { gt: target.createdAt } },
        { createdAt: target.createdAt, id: { gte: target.id } },
      ];
    }
  }

  const baseArgs = {
    where: messageWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: {
      attachments: true,
      channel: { select: { id: true, name: true, guildId: true } },
    },
    cursor: cursor ? { id: cursor } : undefined,
    skip: cursor ? 1 : undefined,
  } satisfies Prisma.MessageFindManyArgs;

  const rows = await prisma.message.findMany(baseArgs);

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
