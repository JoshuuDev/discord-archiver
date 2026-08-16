/**
 * Assign messages to sections by chronological range within a channel.
 *
 * Ranges are [start_i, start_{i+1}) using timestamps when start messages exist,
 * otherwise Discord snowflake id order. Only messages with matching channelId
 * are updated — combined-section messages from other channels are left alone.
 *
 * Display order (Section.order) is never derived here.
 */

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { snowflakeCompare } from "@/lib/toc";

export interface AssignableSection {
  id: string;
  startMessageId: string;
  name?: string;
}

/** Result of a Prisma updateMany (rows affected). */
type UpdateCount = { count: number };

export interface SectionAssignResult {
  sectionId: string;
  name?: string;
  assigned: number;
  skipped?: string;
}

/**
 * Assign messages for one channel's sections. Sorts by start snowflake.
 * Updates Section.endMessageId when a next section start exists.
 */
export async function assignMessagesForChannelSections(
  channelId: string,
  sections: AssignableSection[]
): Promise<SectionAssignResult[]> {
  const withStart = sections.filter((s) => s.startMessageId);
  if (withStart.length === 0) return [];

  const sorted = [...withStart].sort((a, b) =>
    snowflakeCompare(a.startMessageId, b.startMessageId)
  );

  const results: SectionAssignResult[] = [];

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

    let result: UpdateCount;
    if (startMsg && (endMsg || !next)) {
      // Prefer timestamp range – more reliable if messages were extracted out of order
      const createdAtFilter: Prisma.DateTimeFilter = { gte: startMsg.createdAt };
      if (endMsg) {
        createdAtFilter.lt = endMsg.createdAt;
      }
      result = await prisma.message.updateMany({
        where: {
          channelId,
          createdAt: createdAtFilter,
        },
        data: { sectionId: current.id },
      });
    } else {
      // Fallback: pure snowflake range on id (includes re-range of existing assignments)
      const candidates = await prisma.message.findMany({
        where: { channelId },
        select: { id: true },
        orderBy: { id: "asc" },
      });

      const idsInRange = candidates
        .filter((m) => {
          const afterStart =
            snowflakeCompare(m.id, current.startMessageId) >= 0;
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
    } else {
      await prisma.section.update({
        where: { id: current.id },
        data: { endMessageId: null },
      });
    }

    results.push({
      sectionId: current.id,
      name: current.name,
      assigned: result.count,
    });
  }

  return results;
}

/**
 * Re-assign messages for many sections grouped by origin channel.
 * When refreshing a subset, still loads all sections on those channels that have
 * startMessageId so range boundaries stay consistent — but only rewrites
 * sectionIds for the full channel range set (all sections on that channel with starts).
 *
 * If sectionIds is provided, only channels that contain at least one of those
 * sections are refreshed; all start-bearing sections on those channels participate
 * so boundaries remain correct.
 */
export async function refreshSectionAssignments(options?: {
  sectionIds?: string[];
}): Promise<{
  totalAssigned: number;
  sections: SectionAssignResult[];
  skipped: { id: string; name: string; reason: string }[];
  channelsProcessed: number;
}> {
  const where = options?.sectionIds?.length
    ? { id: { in: options.sectionIds } }
    : {};

  const seedSections = await prisma.section.findMany({
    where,
    select: {
      id: true,
      name: true,
      startMessageId: true,
      originChannelId: true,
    },
  });

  const skipped: { id: string; name: string; reason: string }[] = [];
  const channelIds = new Set<string>();

  for (const s of seedSections) {
    if (!s.startMessageId) {
      skipped.push({
        id: s.id,
        name: s.name,
        reason: "No startMessageId",
      });
      continue;
    }
    channelIds.add(s.originChannelId);
  }

  // Load all start-bearing sections on affected channels for correct ranges
  const channelSections = await prisma.section.findMany({
    where: {
      originChannelId: { in: [...channelIds] },
      startMessageId: { not: null },
    },
    select: {
      id: true,
      name: true,
      startMessageId: true,
      originChannelId: true,
    },
  });

  const byChannel = new Map<string, AssignableSection[]>();
  for (const s of channelSections) {
    if (!s.startMessageId) continue;
    const list = byChannel.get(s.originChannelId) || [];
    list.push({
      id: s.id,
      name: s.name,
      startMessageId: s.startMessageId,
    });
    byChannel.set(s.originChannelId, list);
  }

  const allResults: SectionAssignResult[] = [];
  let totalAssigned = 0;

  for (const [channelId, sections] of byChannel) {
    const results = await assignMessagesForChannelSections(channelId, sections);
    for (const r of results) {
      totalAssigned += r.assigned;
      allResults.push(r);
    }
  }

  return {
    totalAssigned,
    sections: allResults,
    skipped,
    channelsProcessed: byChannel.size,
  };
}
