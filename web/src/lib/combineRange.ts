/**
 * Pure helpers for admin combine: assign messages into sections by time range,
 * support channel-as-origin (multi-section) and guild filtering.
 */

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
 * Compute reassignment plan: for each source message not already in a target
 * section, map to a section id if it falls in a range.
 */
export function planCombineAssignments(
  sourceMessages: CombineMessage[],
  ranges: CombineSectionRange[],
  originSectionIds: Set<string>
): { messageId: string; sectionId: string }[] {
  const out: { messageId: string; sectionId: string }[] = [];
  for (const m of sourceMessages) {
    if (m.sectionId && originSectionIds.has(m.sectionId)) continue;
    const sectionId = assignMessageToSection(m.createdAt, ranges);
    if (sectionId) {
      out.push({ messageId: m.id, sectionId });
    }
  }
  return out;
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
