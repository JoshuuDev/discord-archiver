import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAnyCapability, requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { refreshSectionAssignments } from "@/lib/sectionAssign";

const sectionsBodySchema = z
  .object({
    orderedIds: z.array(z.string()).optional(),
    updates: z
      .array(z.object({ id: z.string().optional(), name: z.string().optional() }))
      .optional(),
    id: z.string().optional(),
    name: z.string().optional(),
    ids: z.array(z.string()).optional(),
    action: z.string().optional(),
    sectionIds: z.array(z.string()).optional(),
  })
  .catch({});

export async function GET(req: NextRequest) {
  // The chapter editor lists sections too.
  const session = await requireAnyCapability("sections", "chapters");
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
  const session = await requireCapability("sections");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = sectionsBodySchema.parse(await req.json());

  // Reorder: { orderedIds: string[] }
  if (body.orderedIds) {
    const orderedIds = body.orderedIds;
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
  if (body.updates) {
    const updates: { id: string; name: string }[] = [];
    for (const u of body.updates) {
      if (!u.id || !u.name || !u.name.trim()) {
        return NextResponse.json(
          { error: "Each update needs id and non-empty name" },
          { status: 400 }
        );
      }
      updates.push({ id: u.id, name: u.name });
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

  if (body.id && body.name !== undefined) {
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
  const session = await requireCapability("sections");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = sectionsBodySchema.parse(await req.json());
  const ids = body.ids;
  if (!ids || ids.length === 0) {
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
  const session = await requireCapability("sections");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = sectionsBodySchema.parse(await req.json());
  if (body.action !== "refreshAssignments") {
    return NextResponse.json(
      { error: 'Unknown action. Use action: "refreshAssignments"' },
      { status: 400 }
    );
  }

  const sectionIds = body.sectionIds;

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
