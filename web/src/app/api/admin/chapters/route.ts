import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { invalidateOverlayCache } from "@/lib/overlay";

/** Fields accepted on chapter create/update/delete bodies; garbage degrades per-field. */
const chapterBodySchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  description: z.string().nullable().optional().catch(null),
  order: z.number().optional().catch(undefined),
  orderedIds: z.array(z.string()).optional(),
  sectionIds: z.array(z.string()).optional(),
});

export async function GET() {
  const session = await requireCapability("chapters");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [chapters, guilds] = await Promise.all([
    prisma.chapter.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        order: true,
        sections: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            name: true,
            order: true,
            originChannel: {
              select: {
                guildId: true,
                guild: { select: { name: true } },
              },
            },
            _count: { select: { messages: true } },
          },
        },
        _count: { select: { sections: true } },
      },
    }),
    prisma.guild.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        _count: { select: { channels: true } },
      },
    }),
  ]);

  return NextResponse.json({
    chapters: chapters.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      order: c.order,
      sectionCount: c._count.sections,
      sections: c.sections.map((s) => ({
        id: s.id,
        name: s.name,
        order: s.order,
        guildId: s.originChannel.guildId,
        guildName: s.originChannel.guild.name,
        messageCount: s._count.messages,
      })),
    })),
    guilds,
  });
}

export async function POST(req: NextRequest) {
  const session = await requireCapability("chapters");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = chapterBodySchema.parse(await req.json());
  const name = body.name?.trim() ?? "";
  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  const maxOrder = await prisma.chapter.aggregate({ _max: { order: true } });
  const order = (maxOrder._max.order ?? -1) + 1;

  const chapter = await prisma.chapter.create({
    data: {
      name,
      description: body.description?.trim() || null,
      order,
    },
  });

  return NextResponse.json({ ok: true, chapter });
}

export async function PATCH(req: NextRequest) {
  const session = await requireCapability("chapters");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = chapterBodySchema.parse(await req.json());

  // Reorder chapters: { orderedIds: string[] }
  if (Array.isArray(body.orderedIds) && !body.id) {
    const orderedIds = body.orderedIds;
    await prisma.$transaction(
      orderedIds.map((id, index) =>
        prisma.chapter.update({
          where: { id },
          data: { order: index },
        })
      )
    );
    return NextResponse.json({ ok: true, reordered: orderedIds.length });
  }

  const id = body.id;
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.chapter.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Chapter not found" }, { status: 404 });
  }

  type ChapterUpdateData = { name?: string; description?: string | null; order?: number };
  const data: ChapterUpdateData = {};
  if (body.name !== undefined) {
    const name = body.name.trim();
    if (!name) {
      return NextResponse.json({ error: "Name cannot be empty" }, { status: 400 });
    }
    data.name = name;
  }
  if (body.description !== undefined) {
    data.description = body.description?.trim() || null;
  }
  if (body.order !== undefined && Number.isFinite(body.order)) {
    data.order = body.order;
  }

  // Exclusive section membership
  if (Array.isArray(body.sectionIds)) {
    const sectionIds = body.sectionIds;
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.chapter.update({ where: { id }, data });
      }
      // Clear sections currently on this chapter but not in the new list
      const where: Prisma.SectionWhereInput = { chapterId: id };
      if (sectionIds.length > 0) {
        where.id = { notIn: sectionIds };
      }
      await tx.section.updateMany({
        where,
        data: { chapterId: null },
      });
      // Assign listed sections to this chapter (moves from other chapters)
      if (sectionIds.length > 0) {
        await tx.section.updateMany({
          where: { id: { in: sectionIds } },
          data: { chapterId: id },
        });
      }
    });
  } else if (Object.keys(data).length > 0) {
    await prisma.chapter.update({ where: { id }, data });
  } else {
    return NextResponse.json(
      { error: "Provide name, description, order, sectionIds, or orderedIds" },
      { status: 400 }
    );
  }

  const chapter = await prisma.chapter.findUnique({
    where: { id },
    include: {
      sections: {
        orderBy: { order: "asc" },
        select: { id: true, name: true },
      },
      _count: { select: { sections: true } },
    },
  });

  return NextResponse.json({ ok: true, chapter });
}

export async function DELETE(req: NextRequest) {
  const session = await requireCapability("chapters");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = chapterBodySchema.parse(await req.json());
  const id = body.id;
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  // Campaign-scoped character overrides belong to this chapter: soft-delete them
  // rather than letting the FK-less chapterId go stale (a nulled chapterId would
  // silently turn them into global overrides, which is far too broad).
  const affected = await prisma.speakerOverride.updateMany({
    where: { chapterId: id, deletedAt: null },
    data: { deletedAt: new Date(), updatedById: session.discordId },
  });

  // Sections get chapterId SetNull via FK
  await prisma.chapter.delete({ where: { id } });

  if (affected.count > 0) {
    invalidateOverlayCache();
  }

  return NextResponse.json({
    ok: true,
    message:
      affected.count > 0
        ? `Chapter deleted. ${affected.count} campaign-level character override(s) removed.`
        : "Chapter deleted. Its sections are now unassigned.",
  });
}
