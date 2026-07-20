import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { snowflakeCompare } from "@/lib/toc";

interface IncomingSection {
  name: string;
  messageId: string | null;
  channelId: string | null;
  guildId: string | null;
  /** Display order from TOC parse sequence. Future rename/reorder only touch name/order. */
  order?: number;
  warning?: string;
}

export async function POST(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const incoming = body.sections as IncomingSection[];

  if (!Array.isArray(incoming) || incoming.length === 0) {
    return NextResponse.json({ error: "No sections provided" }, { status: 400 });
  }

  // Keep only sections that have a usable link; preserve relative parse order
  const valid = incoming.filter((s) => s.messageId && s.channelId);
  const skipped = incoming.filter((s) => !s.messageId || !s.channelId);

  if (valid.length === 0) {
    return NextResponse.json(
      {
        error: "No sections had a valid Discord message link",
        skipped: skipped.map((s) => s.name),
      },
      { status: 400 }
    );
  }

  // Global display order base so multi-channel TOCs still match paste order in the sidebar.
  // order is independent of message chronology (future reorder only rewrites this field).
  const maxOrder = await prisma.section.aggregate({ _max: { order: true } });
  let orderCursor = (maxOrder._max.order ?? -1) + 1;

  // Rank by client-provided order (parse sequence) so future pre-submit reorder works;
  // then assign dense sequential values from the global base to avoid colliding with existing rows.
  const ranked = valid
    .map((s, index) => ({
      s,
      rank:
        typeof s.order === "number" && Number.isFinite(s.order) ? s.order : index,
    }))
    .sort((a, b) => a.rank - b.rank);

  // Create sections in TOC/display order first — before message assignment.
  // Snowflake sort is used only later for chronological message ranges.
  type DbSection = {
    id: string;
    name: string;
    startMessageId: string;
    channelId: string;
    guildId: string;
  };
  const dbSections: DbSection[] = [];

  for (const { s } of ranked) {
    const channelId = s.channelId!;
    const guildId = s.guildId || "unknown";

    await prisma.guild.upsert({
      where: { id: guildId },
      create: { id: guildId, name: "Imported" },
      update: {},
    });
    await prisma.channel.upsert({
      where: { id: channelId },
      create: {
        id: channelId,
        guildId,
        name: "imported",
      },
      update: {},
    });

    const section = await prisma.section.create({
      data: {
        name: s.name,
        originChannelId: channelId,
        startMessageId: s.messageId!,
        // Display order = TOC paste order (not snowflake chronology).
        order: orderCursor++,
      },
    });

    dbSections.push({
      id: section.id,
      name: section.name,
      startMessageId: s.messageId!,
      channelId,
      guildId,
    });
  }

  // Message assignment: group by channel, sort by snowflake for chronological ranges only.
  // Do not use this sort for Section.order.
  const byChannel = new Map<string, DbSection[]>();
  for (const s of dbSections) {
    const list = byChannel.get(s.channelId) || [];
    list.push(s);
    byChannel.set(s.channelId, list);
  }

  const createdSections: { id: string; name: string; assigned: number }[] = [];
  let totalAssigned = 0;

  for (const [channelId, channelSections] of byChannel) {
    const sorted = [...channelSections].sort((a, b) =>
      snowflakeCompare(a.startMessageId, b.startMessageId)
    );

    // Assign messages to ranges: [start_i, start_{i+1}) in chronological order
    for (let i = 0; i < sorted.length; i++) {
      const current = sorted[i];
      const next = sorted[i + 1];

      const startMsg = await prisma.message.findUnique({
        where: { id: current.startMessageId },
        select: { createdAt: true },
      });

      let endMsg: { createdAt: Date } | null = null;
      if (next) {
        endMsg = await prisma.message.findUnique({
          where: { id: next.startMessageId },
          select: { createdAt: true },
        });
      }

      let result;
      if (startMsg && (endMsg || !next)) {
        // Prefer timestamp range – more reliable if messages were extracted out of order
        result = await prisma.message.updateMany({
          where: {
            channelId,
            createdAt: {
              gte: startMsg.createdAt,
              ...(endMsg ? { lt: endMsg.createdAt } : {}),
            },
          },
          data: { sectionId: current.id },
        });
      } else {
        // Fallback: pure snowflake range on id
        const candidates = await prisma.message.findMany({
          where: { channelId, sectionId: null },
          select: { id: true },
          orderBy: { id: "asc" },
        });

        const idsInRange = candidates
          .filter((m) => {
            const afterStart = snowflakeCompare(m.id, current.startMessageId) >= 0;
            const beforeNext = next
              ? snowflakeCompare(m.id, next.startMessageId) < 0
              : true;
            return afterStart && beforeNext;
          })
          .map((m) => m.id);

        if (idsInRange.length > 0) {
          result = await prisma.message.updateMany({
            where: { id: { in: idsInRange } },
            data: { sectionId: current.id },
          });
        } else {
          result = { count: 0 };
        }
      }

      if (next) {
        await prisma.section.update({
          where: { id: current.id },
          data: { endMessageId: next.startMessageId },
        });
      }

      createdSections.push({
        id: current.id,
        name: current.name,
        assigned: result.count,
      });
      totalAssigned += result.count;
    }
  }

  // Report created sections in parse/display order (not snowflake order)
  const byId = new Map(createdSections.map((c) => [c.id, c]));
  const orderedReport = dbSections.map((s) => byId.get(s.id)!).filter(Boolean);

  return NextResponse.json({
    ok: true,
    created: orderedReport.length,
    totalAssigned,
    sections: orderedReport,
    skipped: skipped.map((s) => ({ name: s.name, reason: s.warning || "missing link" })),
    message:
      totalAssigned === 0
        ? "Sections created but no messages were assigned. Make sure you ran /extract on the channel first."
        : `Created ${orderedReport.length} sections and assigned ${totalAssigned} messages.`,
  });
}
