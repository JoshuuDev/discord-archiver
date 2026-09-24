import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { mapMessagesToDto, MESSAGE_PAGE_SIZE } from "@/lib/messages";
import { beforeAnchorFilter, PRE_ANCHOR_MESSAGES } from "@/lib/messagePaging";
import { auth } from "@/lib/auth";
import { visibleMessageWhere } from "@/lib/messageVisibility";
import type { AppRole } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * Paging responses are safe to keep briefly in the browser: the archive rows
 * themselves never change, and the only read-time overlay (hidden messages,
 * edits) already carries an in-process cache of its own, so this can only add
 * a few seconds of staleness on a page the reader is scrolling through. It
 * saves the re-fetch when the reader scrolls a session back and forth.
 */
const PAGE_CACHE_HEADER = "private, max-age=30";

const messageInclude = {
  attachments: true,
  channel: { select: { id: true, name: true, guildId: true } },
} satisfies Prisma.MessageInclude;

type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id: sectionId } = await context.params;
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const around = url.searchParams.get("around");
  const before = url.searchParams.get("before");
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

  const baseWhere: Prisma.MessageWhereInput = {
    sectionId,
    ...visibleMessageWhere(role),
  };

  // Backwards page: the older messages a reader reaches by scrolling up, so a
  // session entered in the middle can be read back to its first message.
  if (before) {
    const anchor = await prisma.message.findFirst({
      where: { id: before, sectionId },
      select: { id: true, createdAt: true },
    });
    // An unknown (or foreign) id must not fall through to a default page: the
    // caller would prepend the session's LAST messages above the reader.
    if (!anchor) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }
    const rows = await prisma.message.findMany({
      where: { ...baseWhere, ...beforeAnchorFilter(anchor) },
      // Newest first, so `take` is a backwards window; reversed back into
      // reading order for the client.
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: messageInclude,
    });
    const hasMoreBefore = rows.length > limit;
    const page: MessageRow[] = (hasMoreBefore ? rows.slice(0, limit) : rows).reverse();
    const messages = await mapMessagesToDto(page, sectionId);

    return NextResponse.json(
      {
        messages,
        prevCursor: page[0]?.id ?? null,
        hasMoreBefore,
        nextCursor: null,
        hasMore: false,
      },
      { headers: { "Cache-Control": PAGE_CACHE_HEADER } }
    );
  }

  let messageWhere: Prisma.MessageWhereInput = baseWhere;
  /** Messages just before a jumped-to anchor; part of the same page. */
  let prePage: MessageRow[] = [];
  let hasMoreBefore = false;

  if (around && !cursor) {
    const target = await prisma.message.findFirst({
      where: { id: around, sectionId },
      select: { id: true, createdAt: true },
    });
    if (target) {
      // A little context above the anchor: a search hit or a restored position
      // should not open with the target as the first row on screen.
      const preRows = await prisma.message.findMany({
        where: { ...baseWhere, ...beforeAnchorFilter(target) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: PRE_ANCHOR_MESSAGES + 1,
        include: messageInclude,
      });
      hasMoreBefore = preRows.length > PRE_ANCHOR_MESSAGES;
      prePage = (hasMoreBefore ? preRows.slice(0, PRE_ANCHOR_MESSAGES) : preRows).reverse();

      messageWhere = {
        ...baseWhere,
        OR: [
          { createdAt: { gt: target.createdAt } },
          { createdAt: target.createdAt, id: { gte: target.id } },
        ],
      };
    }
  }

  const baseArgs = {
    where: messageWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: messageInclude,
    cursor: cursor ? { id: cursor } : undefined,
    skip: cursor ? 1 : undefined,
  } satisfies Prisma.MessageFindManyArgs;

  const rows = await prisma.message.findMany(baseArgs);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const combined: MessageRow[] = [...prePage, ...page];
  const messages = await mapMessagesToDto(combined, sectionId);
  const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;

  return NextResponse.json(
    {
      messages,
      nextCursor,
      hasMore,
      prevCursor: combined[0]?.id ?? null,
      hasMoreBefore,
    },
    { headers: { "Cache-Control": PAGE_CACHE_HEADER } }
  );
}
