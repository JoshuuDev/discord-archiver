import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  buildSectionRanges,
  planCombineAssignments,
} from "@/lib/combineRange";

/**
 * Combine messages from source channels into origin section(s).
 *
 * Body:
 * - originSectionId?: string  — single-section mode (legacy)
 * - originChannelId?: string  — multi-section: all sections on that channel
 * - sourceChannelIds: string[]
 * - guildId?: string — optional filter (validated against origin)
 */
export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: required fields (sourceChannelIds, an origin id) are validated
  // right after this; optional fields are read defensively below.
  const {
    originSectionId,
    originChannelId,
    sourceChannelIds,
    guildId,
  } = body as {
    originSectionId?: string;
    originChannelId?: string;
    sourceChannelIds: string[];
    guildId?: string | null;
  };

  if (
    !Array.isArray(sourceChannelIds) ||
    sourceChannelIds.length === 0 ||
    (!originSectionId && !originChannelId)
  ) {
    return NextResponse.json(
      {
        error:
          "sourceChannelIds and either originSectionId or originChannelId required",
      },
      { status: 400 }
    );
  }

  // Resolve origin sections
  let originSections: {
    id: string;
    originChannelId: string;
  }[] = [];

  if (originChannelId) {
    const channel = await prisma.channel.findUnique({
      where: { id: originChannelId },
    });
    if (!channel) {
      return NextResponse.json(
        { error: "Origin channel not found" },
        { status: 404 }
      );
    }
    if (guildId && channel.guildId !== guildId) {
      return NextResponse.json(
        { error: "Origin channel is not in the selected guild" },
        { status: 400 }
      );
    }
    const sectionWhere: Prisma.SectionWhereInput = { originChannelId };
    if (guildId) {
      sectionWhere.originChannel = { guildId };
    }
    originSections = await prisma.section.findMany({
      where: sectionWhere,
      select: { id: true, originChannelId: true },
      orderBy: { order: "asc" },
    });
    if (originSections.length === 0) {
      return NextResponse.json(
        {
          error:
            "No sections on the origin channel. Create sections first (TOC) or pick a section origin.",
        },
        { status: 400 }
      );
    }
  } else if (originSectionId) {
    const origin = await prisma.section.findUnique({
      where: { id: originSectionId },
      include: { originChannel: true },
    });
    if (!origin) {
      return NextResponse.json(
        { error: "Origin section not found" },
        { status: 404 }
      );
    }
    if (guildId && origin.originChannel.guildId !== guildId) {
      return NextResponse.json(
        { error: "Origin section is not in the selected guild" },
        { status: 400 }
      );
    }
    originSections = [
      { id: origin.id, originChannelId: origin.originChannelId },
    ];
  }

  // Build time ranges from each origin section's messages
  const messagesBySection = new Map<string, { createdAt: Date }[]>();
  for (const s of originSections) {
    const msgs = await prisma.message.findMany({
      where: { sectionId: s.id },
      select: { createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    if (msgs.length === 0) {
      // Fallback: whole origin channel window for empty section (single-section only)
      if (originSections.length === 1) {
        const channelFirst = await prisma.message.findFirst({
          where: { channelId: s.originChannelId },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        });
        const channelLast = await prisma.message.findFirst({
          where: { channelId: s.originChannelId },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        });
        if (channelFirst && channelLast) {
          messagesBySection.set(s.id, [
            { createdAt: channelFirst.createdAt },
            { createdAt: channelLast.createdAt },
          ]);
        }
      }
    } else {
      messagesBySection.set(s.id, msgs);
    }
  }

  const ranges = buildSectionRanges(originSections, messagesBySection);
  if (ranges.length === 0) {
    return NextResponse.json(
      {
        error:
          "Could not determine time range – extract messages into the origin first",
      },
      { status: 400 }
    );
  }

  const originIds = new Set(originSections.map((s) => s.id));
  const minStart = ranges.reduce(
    (a, r) => (r.startTime < a ? r.startTime : a),
    ranges[0].startTime
  );
  const maxEnd = ranges.reduce(
    (a, r) => (r.endTime > a ? r.endTime : a),
    ranges[0].endTime
  );

  // Source messages in overall window
  const sourceMessages = await prisma.message.findMany({
    where: {
      channelId: { in: sourceChannelIds },
      createdAt: { gte: minStart, lte: maxEnd },
      NOT: { sectionId: { in: [...originIds] } },
    },
    select: {
      id: true,
      channelId: true,
      sectionId: true,
      createdAt: true,
    },
  });

  const plan = planCombineAssignments(sourceMessages, ranges, originIds);

  // Group updates by target section
  const bySection = new Map<string, string[]>();
  for (const p of plan) {
    const list = bySection.get(p.sectionId) || [];
    list.push(p.messageId);
    bySection.set(p.sectionId, list);
  }

  let total = 0;
  for (const [sectionId, ids] of bySection) {
    // batch in chunks
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const result = await prisma.message.updateMany({
        where: { id: { in: chunk } },
        data: { sectionId },
      });
      total += result.count;
    }
    await prisma.section.update({
      where: { id: sectionId },
      data: { isCombined: true },
    });
  }

  return NextResponse.json({
    ok: true,
    assigned: total,
    sectionsTouched: bySection.size,
    originMode: originChannelId ? "channel" : "section",
    timeRange: {
      from: minStart.toISOString(),
      to: maxEnd.toISOString(),
    },
    message: `Moved ${total} messages into ${bySection.size} origin section(s).`,
  });
}
