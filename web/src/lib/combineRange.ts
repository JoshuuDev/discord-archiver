/**
 * Pure helpers for admin combine: assign messages into sections by time range,
 * support channel-as-origin (multi-section), guild filtering, and the
 * diagnostics/rollback bookkeeping the combine tool logs.
 */

import type { Prisma } from "@prisma/client";

export type CombineSectionRange = {
  sectionId: string;
  startTime: Date;
  endTime: Date;
};

export type CombineMessage = {
  id: string;
  channelId: string;
  sectionId: string | null;
  createdAt: Date;
};

/** A span between two consecutive origin section ranges. */
export type GapWindow = {
  previousSectionId: string;
  previousSectionName?: string;
  nextSectionId: string;
  nextSectionName?: string;
  from: Date;
  to: Date;
};

/** A source message the range model cannot place anywhere. */
export type DroppedMessage = {
  messageId: string;
  channelId: string;
  createdAt: Date;
  /** Gap the message fell into (null only if ranges are unsorted/overlapping). */
  gap: GapWindow | null;
};

export type CombinePlan = {
  assignments: { messageId: string; sectionId: string }[];
  dropped: DroppedMessage[];
};

/**
 * Build time ranges for each origin section from its existing messages
 * (first/last createdAt). Sections with no messages are skipped.
 */
export function buildSectionRanges(
  sections: { id: string }[],
  messagesBySection: Map<string, { createdAt: Date }[]>
): CombineSectionRange[] {
  const ranges: CombineSectionRange[] = [];
  for (const s of sections) {
    const msgs = messagesBySection.get(s.id) || [];
    if (msgs.length === 0) continue;
    let min = msgs[0].createdAt.getTime();
    let max = min;
    for (const m of msgs) {
      const t = m.createdAt.getTime();
      if (t < min) min = t;
      if (t > max) max = t;
    }
    ranges.push({
      sectionId: s.id,
      startTime: new Date(min),
      endTime: new Date(max),
    });
  }
  // Prefer longer / earlier sections for overlapping ties: sort by start asc
  ranges.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
  return ranges;
}

/**
 * Assign a source message to an origin section whose range contains its
 * createdAt. If multiple ranges match, pick the tightest (smallest duration),
 * then earliest start.
 */
export function assignMessageToSection(
  createdAt: Date,
  ranges: CombineSectionRange[]
): string | null {
  const t = createdAt.getTime();
  let best: CombineSectionRange | null = null;
  let bestSpan = Infinity;
  for (const r of ranges) {
    if (t < r.startTime.getTime() || t > r.endTime.getTime()) continue;
    const span = r.endTime.getTime() - r.startTime.getTime();
    if (
      !best ||
      span < bestSpan ||
      (span === bestSpan &&
        r.startTime.getTime() < best.startTime.getTime())
    ) {
      best = r;
      bestSpan = span;
    }
  }
  return best?.sectionId ?? null;
}

/**
 * Spans between consecutive origin section ranges. Anything inside the overall
 * window that no range covers falls into one of these, so the messages counted
 * here are exactly the ones a range-based combine silently discards.
 * Expects `ranges` sorted by startTime (buildSectionRanges does that).
 */
export function buildGapWindows(
  ranges: CombineSectionRange[],
  names?: Map<string, string>
): GapWindow[] {
  const gaps: GapWindow[] = [];
  for (let i = 0; i < ranges.length - 1; i++) {
    const prev = ranges[i];
    const next = ranges[i + 1];
    if (next.startTime.getTime() <= prev.endTime.getTime()) continue;
    gaps.push({
      previousSectionId: prev.sectionId,
      previousSectionName: names?.get(prev.sectionId),
      nextSectionId: next.sectionId,
      nextSectionName: names?.get(next.sectionId),
      from: prev.endTime,
      to: next.startTime,
    });
  }
  return gaps;
}

/** First gap whose span contains `t`, else null. */
export function gapForTime(t: Date, gaps: GapWindow[]): GapWindow | null {
  const ms = t.getTime();
  for (const g of gaps) {
    if (ms > g.from.getTime() && ms < g.to.getTime()) return g;
  }
  return null;
}

/**
 * Full combine plan: which source messages move into which origin section, and
 * which ones the range model drops (surfaced as `gapsFound`). Messages already
 * sitting in one of the origin sections are skipped.
 */
export function planCombine(
  sourceMessages: CombineMessage[],
  ranges: CombineSectionRange[],
  originSectionIds: Set<string>,
  names?: Map<string, string>
): CombinePlan {
  const gaps = buildGapWindows(ranges, names);
  const assignments: { messageId: string; sectionId: string }[] = [];
  const dropped: DroppedMessage[] = [];

  for (const m of sourceMessages) {
    if (m.sectionId && originSectionIds.has(m.sectionId)) continue;
    const sectionId = assignMessageToSection(m.createdAt, ranges);
    if (sectionId) {
      assignments.push({ messageId: m.id, sectionId });
    } else {
      dropped.push({
        messageId: m.id,
        channelId: m.channelId,
        createdAt: m.createdAt,
        gap: gapForTime(m.createdAt, gaps),
      });
    }
  }

  return { assignments, dropped };
}

/**
 * Compute reassignment plan: for each source message not already in a target
 * section, map to a section id if it falls in a range.
 */
export function planCombineAssignments(
  sourceMessages: CombineMessage[],
  ranges: CombineSectionRange[],
  originSectionIds: Set<string>
): { messageId: string; sectionId: string }[] {
  return planCombine(sourceMessages, ranges, originSectionIds).assignments;
}

/**
 * Candidate-message filter for a combine run.
 *
 * Prisma compiles `NOT` to SQL three-valued logic: `NOT (sectionId IN (...))`
 * evaluates to NULL — not TRUE — for rows whose sectionId IS NULL, so a bare
 * `NOT` silently drops every never-assigned message: exactly the rows a combine
 * is for (freshly extracted channels have sectionId NULL). The explicit
 * `sectionId: null` branch is what keeps them in the candidate set.
 */
export function buildSourceMessageFilter(input: {
  channelIds: string[];
  originSectionIds: string[];
  windowStart: Date;
  windowEnd: Date;
}): Prisma.MessageWhereInput {
  return {
    channelId: { in: input.channelIds },
    createdAt: { gte: input.windowStart, lte: input.windowEnd },
    OR: [
      { sectionId: null },
      { NOT: { sectionId: { in: input.originSectionIds } } },
    ],
  };
}

/** Filter list items that belong to a guild (by origin channel guild id map). */
export function filterByGuild<T extends { id: string }>(
  items: T[],
  guildId: string | null | undefined,
  itemGuildId: (item: T) => string | null | undefined
): T[] {
  if (!guildId) return items;
  return items.filter((i) => itemGuildId(i) === guildId);
}
