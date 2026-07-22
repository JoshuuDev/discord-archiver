import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { refreshSectionAssignments } from "@/lib/sectionAssign";

export async function GET(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const guildId = req.nextUrl.searchParams.get("guildId");

  const sections = await prisma.section.findMany({
    where: guildId
      ? { originChannel: { guildId } }
      : undefined,
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      order: true,
      chapterId: true,
      startMessageId: true,
      endMessageId: true,
      isCombined: true,
      originChannelId: true,
      originChannel: {
        select: {
          id: true,
          name: true,
          guildId: true,
          guild: { select: { id: true, name: true } },
        },
      },
      chapter: { select: { id: true, name: true } },
      _count: { select: { messages: true } },
    },
  });

  return NextResponse.json({
    sections: sections.map((s) => ({
      id: s.id,
      name: s.name,
      order: s.order,
      chapterId: s.chapterId,
      chapterName: s.chapter?.name ?? null,
      startMessageId: s.startMessageId,
      endMessageId: s.endMessageId,
      isCombined: s.isCombined,
      originChannelId: s.originChannelId,
      channelName: s.originChannel.name,
      guildId: s.originChannel.guildId,
      guildName: s.originChannel.guild.name,
      messageCount: s._count.messages,
    })),
  });
}

export async function PATCH(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();

  // Reorder: { orderedIds: string[] }
  if (Array.isArray(body.orderedIds)) {
    const orderedIds = body.orderedIds as string[];
    if (orderedIds.length === 0) {
      return NextResponse.json({ error: "orderedIds is empty" }, { status: 400 });
    }

    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.section.update({
          where: { id },
          data: { order: index },
        })
      )
    );

    return NextResponse.json({ ok: true, reordered: orderedIds.length });
  }

  // Rename: { id, name } or { updates: [{ id, name }] }
  if (Array.isArray(body.updates)) {
    const updates = body.updates as { id: string; name: string }[];
    for (const u of updates) {
      if (!u.id || typeof u.name !== "string" || !u.name.trim()) {
        return NextResponse.json(
          { error: "Each update needs id and non-empty name" },
          { status: 400 }
        );
      }
    }
    await prisma.$transaction(
      updates.map((u) =>
        prisma.section.update({
          where: { id: u.id },
          data: { name: u.name.trim() },
        })
      )
    );
    return NextResponse.json({ ok: true, updated: updates.length });
  }

  if (body.id && typeof body.name === "string") {
    const name = body.name.trim();
    if (!name) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    const section = await prisma.section.update({
      where: { id: body.id },
      data: { name },
      select: { id: true, name: true, order: true },
    });
    return NextResponse.json({ ok: true, section });
  }

  return NextResponse.json(
    { error: "Provide orderedIds, { id, name }, or updates[]" },
    { status: 400 }
  );
}

export async function DELETE(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const ids = body.ids as string[] | undefined;
  if (!Array.isArray(ids) || ids.length === 0) {
    return NextResponse.json({ error: "ids required" }, { status: 400 });
  }

  // Messages get sectionId SetNull via FK; overlay rows with string sectionId may orphan
  const result = await prisma.section.deleteMany({
    where: { id: { in: ids } },
  });

  return NextResponse.json({
    ok: true,
    deleted: result.count,
    message: `Deleted ${result.count} section(s). Messages are no longer assigned to them.`,
  });
}

export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  if (body.action !== "refreshAssignments") {
    return NextResponse.json(
      { error: 'Unknown action. Use action: "refreshAssignments"' },
      { status: 400 }
    );
  }

  const sectionIds = Array.isArray(body.sectionIds)
    ? (body.sectionIds as string[])
    : undefined;

  const result = await refreshSectionAssignments({ sectionIds });

  return NextResponse.json({
    ok: true,
    ...result,
    message:
      result.totalAssigned === 0 && result.sections.length === 0
        ? "No sections with start messages to refresh."
        : `Refreshed ${result.sections.length} section(s) across ${result.channelsProcessed} channel(s); assigned ${result.totalAssigned} messages.`,
  });
}
