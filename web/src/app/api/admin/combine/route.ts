import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  buildGapWindows,
  buildSectionRanges,
  buildSourceMessageFilter,
  planCombine,
} from "@/lib/combineRange";
import {
  COMBINE_DETAIL_VERSION,
  formatCombineActionLog,
  parseCombineDetail,
  type CombineActionDetail,
  type CombineGapSnapshot,
  type CombineSectionSnapshot,
  type CombineSourceSnapshot,
} from "@/lib/combineLog";

/** Rows per statement — keeps well under Postgres' 65535 bind-parameter cap. */
const CHUNK = 500;

function jsonInput(value: unknown): Prisma.InputJsonValue {
  // Json columns reject `undefined` members; a round-trip strips them.
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * Combine messages from source channels into origin section(s).
 *
 * Body:
 * - originSectionId?: string  — single-section mode (legacy)
 * - originChannelId?: string  — multi-section: all sections on that channel
 * - sourceChannelIds: string[]
 * - guildId?: string — optional filter (validated against origin)
 *
 * Every run is recorded as a CombineAction row (audit log + rollback map) so it
 * can be inspected and undone from /admin/combine.
 */
export async function POST(req: NextRequest) {
  const session = await requireCapability("combine");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = Date.now();
  const body = await req.json();
  // SAFETY: required fields (sourceChannelIds, an origin id) are validated
  // right after this; optional fields are read defensively below.
  const { originSectionId, originChannelId, sourceChannelIds, guildId } =
    body as {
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

  // Resolve origin sections (+ names for the audit log)
  let originSections: { id: string; originChannelId: string }[] = [];
  let originSectionName: string | null = null;
  let originChannelName: string | null = null;
  let guildName: string | null = null;
  let resolvedGuildId: string | null = guildId ?? null;

  if (originChannelId) {
    const channel = await prisma.channel.findUnique({
      where: { id: originChannelId },
      include: { guild: { select: { id: true, name: true } } },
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
    originChannelName = channel.name;
    guildName = channel.guild?.name ?? null;
    resolvedGuildId = channel.guildId;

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
      include: {
        originChannel: {
          include: { guild: { select: { id: true, name: true } } },
        },
      },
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
    originSectionName = origin.name;
    originChannelName = origin.originChannel.name;
    guildName = origin.originChannel.guild?.name ?? null;
    resolvedGuildId = origin.originChannel.guildId;
    originSections = [
      { id: origin.id, originChannelId: origin.originChannelId },
    ];
  }

  const sectionMeta = await prisma.section.findMany({
    where: { id: { in: originSections.map((s) => s.id) } },
    select: { id: true, name: true, order: true, isCombined: true },
  });
  const metaById = new Map(sectionMeta.map((s) => [s.id, s]));
  const nameById = new Map(sectionMeta.map((s) => [s.id, s.name]));

  // Build time ranges from each origin section's messages
  const messagesBySection = new Map<string, { createdAt: Date }[]>();
  const skippedSections: { sectionId: string; name: string; reason: string }[] =
    [];

  for (const s of originSections) {
    const msgs = await prisma.message.findMany({
      where: { sectionId: s.id },
      select: { createdAt: true },
      orderBy: { createdAt: "asc" },
    });
    const label = nameById.get(s.id) ?? "(unknown section)";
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
          skippedSections.push({
            sectionId: s.id,
            name: label,
            reason:
              "Section has no messages — used the whole origin channel window",
          });
        } else {
          skippedSections.push({
            sectionId: s.id,
            name: label,
            reason: "Section and origin channel both have no messages",
          });
        }
      } else {
        skippedSections.push({
          sectionId: s.id,
          name: label,
          reason: "No messages in section (no time range)",
        });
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

  // Source messages inside the overall window.
  // NOTE: the filter must keep `sectionId IS NULL` rows — a bare Prisma `NOT`
  // drops them silently (see buildSourceMessageFilter) and that is what made
  // every freshly extracted channel combine to zero.
  const sourceMessages = await prisma.message.findMany({
    where: buildSourceMessageFilter({
      channelIds: sourceChannelIds,
      originSectionIds: [...originIds],
      windowStart: minStart,
      windowEnd: maxEnd,
    }),
    select: {
      id: true,
      channelId: true,
      sectionId: true,
      createdAt: true,
    },
  });

  const { assignments, dropped } = planCombine(
    sourceMessages,
    ranges,
    originIds,
    nameById
  );
  // Rows the candidate filter excludes because an earlier run already put them
  // into an origin section — informational (how much of this source is done).
  const skippedAlreadyInOrigin = await prisma.message.count({
    where: {
      channelId: { in: sourceChannelIds },
      createdAt: { gte: minStart, lte: maxEnd },
      sectionId: { in: [...originIds] },
    },
  });

  // Group updates by target section
  const bySection = new Map<string, string[]>();
  for (const p of assignments) {
    const list = bySection.get(p.sectionId) || [];
    list.push(p.messageId);
    bySection.set(p.sectionId, list);
  }

  // Gap windows and how many dropped messages landed in each
  const gapWindows = buildGapWindows(ranges, nameById);
  const gapCounts = new Map<string, number>();
  let droppedOutsideGaps = 0;
  for (const d of dropped) {
    if (!d.gap) {
      droppedOutsideGaps++;
      continue;
    }
    const key = `${d.gap.previousSectionId}->${d.gap.nextSectionId}`;
    gapCounts.set(key, (gapCounts.get(key) ?? 0) + 1);
  }
  const gapSnapshots: CombineGapSnapshot[] = gapWindows
    .map((g) => ({
      previousSectionId: g.previousSectionId,
      previousSectionName: g.previousSectionName ?? null,
      nextSectionId: g.nextSectionId,
      nextSectionName: g.nextSectionName ?? null,
      from: g.from.toISOString(),
      to: g.to.toISOString(),
      messages: gapCounts.get(`${g.previousSectionId}->${g.nextSectionId}`) ?? 0,
    }))
    .filter((g) => g.messages > 0)
    .sort((a, b) => b.messages - a.messages);

  // Source channel snapshots: archive size + candidate pool size
  const sourceChannels = await prisma.channel.findMany({
    where: { id: { in: sourceChannelIds } },
    select: { id: true, name: true, _count: { select: { messages: true } } },
  });
  const candidateCounts = new Map<string, number>();
  for (const m of sourceMessages) {
    candidateCounts.set(m.channelId, (candidateCounts.get(m.channelId) ?? 0) + 1);
  }
  const sourceSnapshots: CombineSourceSnapshot[] = sourceChannels.map((c) => ({
    id: c.id,
    name: c.name,
    messages: c._count.messages,
    messagesInWindow: candidateCounts.get(c.id) ?? 0,
  }));

  const sectionSnapshots: CombineSectionSnapshot[] = originSections.map((s) => {
    const meta = metaById.get(s.id);
    const range = ranges.find((r) => r.sectionId === s.id);
    const existing = messagesBySection.get(s.id)?.length ?? 0;
    const assignedCount = bySection.get(s.id)?.length ?? 0;
    return {
      sectionId: s.id,
      name: meta?.name ?? "(unknown section)",
      order: meta?.order ?? 0,
      startTime: range ? range.startTime.toISOString() : null,
      endTime: range ? range.endTime.toISOString() : null,
      existingMessages: existing,
      assigned: assignedCount,
      isCombinedBefore: meta?.isCombined ?? false,
      isCombinedAfter: assignedCount > 0 ? true : meta?.isCombined ?? false,
    };
  });

  // Audit row first: the plan is fully known up front, so the log entry exists
  // even if the writes below fail (the failure is recorded in the detail).
  const action = await prisma.combineAction.create({
    data: {
      actorId: session.discordId,
      actorName: session.name ?? session.discordId,
      originMode: originChannelId ? "channel" : "section",
      originSectionId: originSectionId ?? null,
      originSectionName,
      originChannelId: originChannelId ?? null,
      originChannelName,
      guildId: resolvedGuildId,
      guildName,
      sourceChannels: jsonInput(sourceSnapshots),
      assigned: assignments.length,
      sectionsTouched: bySection.size,
      gapsFound: dropped.length,
    },
  });

  const previousSectionById = new Map(
    sourceMessages.map((m) => [m.id, m.sectionId])
  );
  const mapRows = assignments.map((p) => ({
    actionId: action.id,
    messageId: p.messageId,
    previousSectionId: previousSectionById.get(p.messageId) ?? null,
    targetSectionId: p.sectionId,
  }));

  const buildDetail = (extra: {
    updatesApplied: number;
    auditRows: number;
    error?: string;
  }): CombineActionDetail => ({
    version: COMBINE_DETAIL_VERSION,
    sections: sectionSnapshots,
    gaps: gapSnapshots,
    sources: sourceSnapshots,
    diagnostics: {
      durationMs: Date.now() - startedAt,
      window: { from: minStart.toISOString(), to: maxEnd.toISOString() },
      originSections: originSections.length,
      rangesBuilt: ranges.length,
      skippedSections,
      candidatesScanned: sourceMessages.length,
      skippedAlreadyInOrigin,
      droppedInGaps: dropped.length,
      gapWindowsWithMessages: gapSnapshots.length,
      assignments: assignments.length,
      updatesApplied: extra.updatesApplied,
      auditRows: extra.auditRows,
      ...(extra.error ? { error: extra.error } : {}),
      ...(droppedOutsideGaps > 0
        ? { droppedOutsideGapWindows: droppedOutsideGaps }
        : {}),
    },
  });

  let updatesApplied = 0;
  try {
    // One transaction: message moves, isCombined flags and the rollback map
    // either all land or none do. Array form (no interactive timeout) keeps a
    // 10k+ message run from tripping Prisma's 5s transaction default.
    const ops: Prisma.PrismaPromise<unknown>[] = [];
    for (const [sectionId, ids] of bySection) {
      for (let i = 0; i < ids.length; i += CHUNK) {
        ops.push(
          prisma.message.updateMany({
            where: { id: { in: ids.slice(i, i + CHUNK) } },
            data: { sectionId },
          })
        );
      }
      ops.push(
        prisma.section.update({
          where: { id: sectionId },
          data: { isCombined: true },
        })
      );
    }
    for (let i = 0; i < mapRows.length; i += CHUNK) {
      ops.push(
        prisma.combineActionMessage.createMany({
          data: mapRows.slice(i, i + CHUNK),
        })
      );
    }

    const results = await prisma.$transaction(ops);
    for (const r of results) {
      if (r && typeof r === "object" && "count" in r) {
        updatesApplied += Number((r as { count: number }).count);
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failed = buildDetail({
      updatesApplied: 0,
      auditRows: 0,
      error: message,
    });
    await prisma.combineAction
      .update({
        where: { id: action.id },
        data: { detail: jsonInput(failed), assigned: 0, sectionsTouched: 0 },
      })
      .catch(() => undefined);
    console.error(
      JSON.stringify({
        tag: "combine",
        event: "action_failed",
        id: action.id,
        actor: session.name ?? session.discordId,
        origin: originChannelName ?? originSectionName ?? null,
        sources: sourceSnapshots.map((s) => s.name),
        error: message,
      })
    );
    return NextResponse.json(
      {
        error: `Combine failed and was rolled back: ${message}`,
        actionId: action.id,
      },
      { status: 500 }
    );
  }

  const detail = buildDetail({ updatesApplied, auditRows: mapRows.length });
  await prisma.combineAction.update({
    where: { id: action.id },
    data: { detail: jsonInput(detail) },
  });

  console.log(
    formatCombineActionLog({
      id: action.id,
      createdAt: action.createdAt,
      actorId: session.discordId,
      actorName: session.name ?? null,
      originMode: originChannelId ? "channel" : "section",
      originSectionId: originSectionId ?? null,
      originSectionName,
      originChannelId: originChannelId ?? null,
      originChannelName,
      guildName,
      sourceChannelNames: sourceSnapshots.map((s) => s.name),
      assigned: assignments.length,
      sectionsTouched: bySection.size,
      gapsFound: dropped.length,
      detail,
    })
  );

  const gapNote =
    dropped.length > 0
      ? ` ${dropped.length} message(s) matched no section (${gapSnapshots.length} gap window(s)) and were not moved.`
      : "";

  return NextResponse.json({
    ok: true,
    actionId: action.id,
    assigned: assignments.length,
    sectionsTouched: bySection.size,
    gapsFound: dropped.length,
    gapWindows: gapSnapshots,
    originMode: originChannelId ? "channel" : "section",
    timeRange: {
      from: minStart.toISOString(),
      to: maxEnd.toISOString(),
    },
    durationMs: detail.diagnostics.durationMs,
    sections: sectionSnapshots
      .filter((s) => s.assigned > 0)
      .map((s) => ({
        sectionId: s.sectionId,
        name: s.name,
        assigned: s.assigned,
      })),
    skippedSections,
    message: `Moved ${assignments.length} messages into ${bySection.size} origin section(s).${gapNote}`,
  });
}

/** Combine audit log: recent runs, with the state undo needs. */
export async function GET() {
  const session = await requireCapability("combine");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const actions = await prisma.combineAction.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { _count: { select: { messages: true } } },
  });

  return NextResponse.json({
    ok: true,
    actions: actions.map((a) => ({
      id: a.id,
      createdAt: a.createdAt.toISOString(),
      actorId: a.actorId,
      actorName: a.actorName,
      originMode: a.originMode,
      originSectionId: a.originSectionId,
      originSectionName: a.originSectionName,
      originChannelId: a.originChannelId,
      originChannelName: a.originChannelName,
      guildId: a.guildId,
      guildName: a.guildName,
      sourceChannels: a.sourceChannels,
      assigned: a.assigned,
      // Rows in the rollback map: what undo can actually walk back.
      mappedMessages: a._count.messages,
      sectionsTouched: a.sectionsTouched,
      gapsFound: a.gapsFound,
      detail: parseCombineDetail(a.detail),
      undoneAt: a.undoneAt ? a.undoneAt.toISOString() : null,
      undoneBy: a.undoneBy,
    })),
  });
}
