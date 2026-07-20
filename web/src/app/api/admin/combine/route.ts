import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

/**
 * Combine messages from other channels into an origin section.
 * Uses the origin section's first & last message timestamps (or the
 * origin channel's message range if the section has none yet).
 */
export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const { originSectionId, sourceChannelIds } = body as {
    originSectionId: string;
    sourceChannelIds: string[];
  };

  if (!originSectionId || !Array.isArray(sourceChannelIds) || sourceChannelIds.length === 0) {
    return NextResponse.json(
      { error: "originSectionId and at least one sourceChannelId required" },
      { status: 400 }
    );
  }

  const origin = await prisma.section.findUnique({
    where: { id: originSectionId },
    include: {
      messages: {
        select: { createdAt: true },
        orderBy: { createdAt: "asc" },
        take: 1,
      },
    },
  });

  if (!origin) {
    return NextResponse.json({ error: "Origin section not found" }, { status: 404 });
  }

  // Determine time window from origin section messages
  const first = await prisma.message.findFirst({
    where: { sectionId: originSectionId },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const last = await prisma.message.findFirst({
    where: { sectionId: originSectionId },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });

  // Fallback: use the whole origin channel if section is empty
  let startTime = first?.createdAt;
  let endTime = last?.createdAt;

  if (!startTime || !endTime) {
    const channelFirst = await prisma.message.findFirst({
      where: { channelId: origin.originChannelId },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    const channelLast = await prisma.message.findFirst({
      where: { channelId: origin.originChannelId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    startTime = channelFirst?.createdAt;
    endTime = channelLast?.createdAt;
  }

  if (!startTime || !endTime) {
    return NextResponse.json(
      { error: "Could not determine time range – extract messages into the origin first" },
      { status: 400 }
    );
  }

  // Pull messages from source channels inside the time window that are not already in a section
  // (or that belong to no section). We re-assign them to the origin section.
  const result = await prisma.message.updateMany({
    where: {
      channelId: { in: sourceChannelIds },
      createdAt: {
        gte: startTime,
        lte: endTime,
      },
      // Only touch messages that aren't already in the origin section
      NOT: { sectionId: originSectionId },
    },
    data: {
      sectionId: originSectionId,
    },
  });

  // Mark the section as combined
  await prisma.section.update({
    where: { id: originSectionId },
    data: { isCombined: true },
  });

  return NextResponse.json({
    ok: true,
    assigned: result.count,
    timeRange: {
      from: startTime.toISOString(),
      to: endTime.toISOString(),
    },
    message: `Moved ${result.count} messages into the origin section.`,
  });
}
