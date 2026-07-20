import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

interface IncomingSection {
  name: string;
  messageId: string | null;
  channelId: string | null;
  guildId: string | null;
  warning?: string;
}

/**
 * Discord snowflakes are time-ordered. We treat them as strings for comparison
 * (they are fixed-width enough that lexicographic order matches numeric order
 * for IDs generated around the same era).
 */
function snowflakeCompare(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a < b ? -1 : a > b ? 1 : 0;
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

  // Keep only sections that have a usable link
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

  // Group by channel (TOC can theoretically span channels, but usually one)
  const byChannel = new Map<string, IncomingSection[]>();
  for (const s of valid) {
    const list = byChannel.get(s.channelId!) || [];
    list.push(s);
    byChannel.set(s.channelId!, list);
  }

  const createdSections: { id: string; name: string; assigned: number }[] = [];
  let totalAssigned = 0;

  for (const [channelId, channelSections] of byChannel) {
    // Ensure guild + channel exist
    const guildId = channelSections[0].guildId || "unknown";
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

    // Sort by start message ID (oldest first)
    const sorted = [...channelSections].sort((a, b) =>
      snowflakeCompare(a.messageId!, b.messageId!)
    );

    // Create section rows first
    const dbSections: { id: string; name: string; startMessageId: string }[] = [];
    let orderBase = await prisma.section.count({
      where: { originChannelId: channelId },
    });

    for (const s of sorted) {
      const section = await prisma.section.create({
        data: {
          name: s.name,
          originChannelId: channelId,
          startMessageId: s.messageId!,
          order: orderBase++,
        },
      });
      dbSections.push({
        id: section.id,
        name: section.name,
        startMessageId: s.messageId!,
      });
    }

    // Assign messages to ranges: [start_i, start_{i+1})
    for (let i = 0; i < dbSections.length; i++) {
      const current = dbSections[i];
      const next = dbSections[i + 1];

      // Build the where clause for the range
      // We use createdAt when possible for robustness, but fall back to id ordering.
      // First look up the actual timestamps of the boundary messages if they exist.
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
        // Prisma doesn't support string range comparison easily for snowflakes,
        // so we fetch candidate IDs and update in batches.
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

      // Also set endMessageId on the section for reference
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

  return NextResponse.json({
    ok: true,
    created: createdSections.length,
    totalAssigned,
    sections: createdSections,
    skipped: skipped.map((s) => ({ name: s.name, reason: s.warning || "missing link" })),
    message:
      totalAssigned === 0
        ? "Sections created but no messages were assigned. Make sure you ran /extract on the channel first."
        : `Created ${createdSections.length} sections and assigned ${totalAssigned} messages.`,
  });
}
