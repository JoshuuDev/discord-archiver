import { NextRequest, NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { assignMessagesForChannelSections } from "@/lib/sectionAssign";
import { readJsonBody, tocSubmitSchema } from "@/lib/editorRequests";

interface IncomingSection {
  name: string;
  messageId: string | null;
  channelId: string | null;
  guildId: string | null;
  /** Display order from TOC parse sequence. Rename/reorder only touch name/order. */
  order?: number;
  warning?: string;
}

export async function POST(req: NextRequest) {
  const session = await requireCapability("toc");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = await readJsonBody(req, tocSubmitSchema);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }
  const incoming: IncomingSection[] = parsed.data.sections.map((s) => ({
    ...s,
    guildId: s.guildId ?? null,
    order: s.order ?? undefined,
  }));

  if (incoming.length === 0) {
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
  // order is independent of message chronology (reorder only rewrites this field).
  const maxOrder = await prisma.section.aggregate({ _max: { order: true } });
  let orderCursor = (maxOrder._max.order ?? -1) + 1;

  // Rank by client-provided order (parse sequence); assign dense sequential values.
  const ranked = valid
    .map((s, index) => ({
      s,
      rank:
        s.order !== undefined && Number.isFinite(s.order) ? s.order : index,
    }))
    .sort((a, b) => a.rank - b.rank);

  type DbSection = {
    id: string;
    name: string;
    startMessageId: string;
    channelId: string;
    guildId: string;
  };
  const dbSections: DbSection[] = [];
  const guildIds = new Set<string>();

  for (const { s } of ranked) {
    const channelId = s.channelId!;
    const guildId = s.guildId || "unknown";
    guildIds.add(guildId);

    // Prefer existing guild name; only create stub if missing
    const existingGuild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { id: true },
    });
    if (!existingGuild) {
      await prisma.guild.create({
        data: { id: guildId, name: "Imported" },
      });
    }

    const existingChannel = await prisma.channel.findUnique({
      where: { id: channelId },
      select: { id: true },
    });
    if (!existingChannel) {
      await prisma.channel.create({
        data: {
          id: channelId,
          guildId,
          name: "imported",
        },
      });
    }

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

  // Message assignment: group by channel. Snowflake sort is only for ranges.
  const byChannel = new Map<string, DbSection[]>();
  for (const s of dbSections) {
    const list = byChannel.get(s.channelId) || [];
    list.push(s);
    byChannel.set(s.channelId, list);
  }

  // For correct range boundaries, include existing start-bearing sections on each channel
  const createdSections: { id: string; name: string; assigned: number }[] = [];
  let totalAssigned = 0;

  for (const [channelId, newOnChannel] of byChannel) {
    const existing = await prisma.section.findMany({
      where: {
        originChannelId: channelId,
        startMessageId: { not: null },
      },
      select: {
        id: true,
        name: true,
        startMessageId: true,
      },
    });

    const assignable = existing
      .filter((s): s is typeof s & { startMessageId: string } => !!s.startMessageId)
      .map((s) => ({
        id: s.id,
        name: s.name,
        startMessageId: s.startMessageId,
      }));

    const results = await assignMessagesForChannelSections(channelId, assignable);
    const newIds = new Set(newOnChannel.map((s) => s.id));
    for (const r of results) {
      if (newIds.has(r.sectionId)) {
        createdSections.push({
          id: r.sectionId,
          name: r.name || newOnChannel.find((s) => s.id === r.sectionId)?.name || "",
          assigned: r.assigned,
        });
        totalAssigned += r.assigned;
      }
    }
    // Ensure every newly created section appears in the report even if assign returned nothing
    for (const s of newOnChannel) {
      if (!createdSections.some((c) => c.id === s.id)) {
        createdSections.push({ id: s.id, name: s.name, assigned: 0 });
      }
    }
  }

  // Report created sections in parse/display order (not snowflake order)
  const byId = new Map(createdSections.map((c) => [c.id, c]));
  const orderedReport = dbSections.map((s) => byId.get(s.id)!).filter(Boolean);

  return NextResponse.json({
    ok: true,
    created: orderedReport.length,
    totalAssigned,
    guildCount: guildIds.size,
    sections: orderedReport,
    skipped: skipped.map((s) => ({
      name: s.name,
      reason: s.warning || "missing link",
    })),
    message:
      totalAssigned === 0
        ? "Sections created but no messages were assigned. Make sure you ran /extract on the channel first."
        : `Created ${orderedReport.length} sections and assigned ${totalAssigned} messages` +
          (guildIds.size > 1 ? ` across ${guildIds.size} guilds.` : "."),
  });
}
