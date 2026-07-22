import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET() {
  const session = await requireAdmin();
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
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  const maxOrder = await prisma.chapter.aggregate({ _max: { order: true } });
  const order = (maxOrder._max.order ?? -1) + 1;

  const chapter = await prisma.chapter.create({
    data: {
      name,
      description:
        typeof body.description === "string" ? body.description.trim() || null : null,
      order,
    },
  });

  return NextResponse.json({ ok: true, chapter });
}

export async function PATCH(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();

  // Reorder chapters: { orderedIds: string[] }
  if (Array.isArray(body.orderedIds) && !body.id) {
    const orderedIds = body.orderedIds as string[];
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

  const id = body.id as string | undefined;
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.chapter.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Chapter not found" }, { status: 404 });
  }

  const data: { name?: string; description?: string | null; order?: number } = {};
  if (typeof body.name === "string") {
    const name = body.name.trim();
    if (!name) {
      return NextResponse.json({ error: "Name cannot be empty" }, { status: 400 });
    }
    data.name = name;
  }
  if (body.description !== undefined) {
    data.description =
      typeof body.description === "string"
        ? body.description.trim() || null
        : null;
  }
  if (typeof body.order === "number" && Number.isFinite(body.order)) {
    data.order = body.order;
  }

  // Exclusive section membership
  if (Array.isArray(body.sectionIds)) {
    const sectionIds = body.sectionIds as string[];
    await prisma.$transaction(async (tx) => {
      if (Object.keys(data).length > 0) {
        await tx.chapter.update({ where: { id }, data });
      }
      // Clear sections currently on this chapter but not in the new list
      await tx.section.updateMany({
        where: {
          chapterId: id,
          ...(sectionIds.length > 0 ? { id: { notIn: sectionIds } } : {}),
        },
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
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const id = body.id as string | undefined;
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  // Sections get chapterId SetNull via FK
  await prisma.chapter.delete({ where: { id } });

  return NextResponse.json({
    ok: true,
    message: "Chapter deleted. Its sections are now unassigned.",
  });
}
