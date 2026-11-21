import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";

/** Where a speaker override applies. Encoded by which id columns are set. */
export type SpeakerScope = "global" | "campaign" | "section";

/** Scope of an override row, derived from which id columns are set. */
export function speakerScopeOf(row: {
  sectionId: string | null;
  chapterId: string | null;
}): SpeakerScope {
  if (row.sectionId) return "section";
  if (row.chapterId) return "campaign";
  return "global";
}

/**
 * Target id columns for a scope. `chapterId` must be resolved server-side from
 * the section being edited (never trusted from the client).
 */
export function speakerScopeColumns(
  scope: SpeakerScope,
  ids: { sectionId: string | null; chapterId: string | null }
): { sectionId: string | null; chapterId: string | null } {
  if (scope === "section") return { sectionId: ids.sectionId, chapterId: null };
  if (scope === "campaign") return { sectionId: null, chapterId: ids.chapterId };
  return { sectionId: null, chapterId: null };
}

/** Precedence: section > campaign > global. */
export function pickSpeakerOverride<
  T extends { sectionId: string | null; chapterId: string | null },
>(
  rows: T[],
  sectionId: string | null,
  chapterId: string | null
): T | null {
  let global: T | null = null;
  let campaign: T | null = null;
  for (const row of rows) {
    if (sectionId && row.sectionId === sectionId) return row;
    if (chapterId && row.sectionId == null && row.chapterId === chapterId) campaign = row;
    if (row.sectionId == null && row.chapterId == null) global = row;
  }
  return campaign ?? global;
}

export interface SpeakerOverrideView {
  id: string;
  discordUserId: string;
  sectionId: string | null;
  chapterId: string | null;
  scope: SpeakerScope;
  nickname: string | null;
  avatarKey: string | null;
  avatarUrl: string | null;
  /** Preset this override was applied from, when it came from one. */
  characterPresetId: string | null;
  version: number;
}

export interface CharacterSplitView {
  id: string;
  sectionId: string;
  discordUserId: string;
  startMessageId: string;
  endMessageId: string;
  nickname: string;
  avatarKey: string | null;
  avatarUrl: string | null;
  /** Preset this split was applied from, when it came from one. */
  characterPresetId: string | null;
  version: number;
}

export interface SectionOverlay {
  sectionId: string;
  /** Campaign (chapter) of this section; null when the section is unassigned. */
  chapterId: string | null;
  sectionVersion: number;
  globalVersion: number;
  chapterVersion: number;
  speakerOverrides: SpeakerOverrideView[];
  characterSplits: CharacterSplitView[];
}

export interface MessageOverlayMeta {
  effectiveAuthorKey: string;
  isEdited: boolean;
  splitId?: string;
  splitVersion?: number;
  speakerVersion?: number;
}

type CacheEntry = { expires: number; data: SectionOverlay };

const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 8_000;

function cacheKey(
  sectionId: string,
  sv: number,
  gv: number,
  cv: number
) {
  return `${sectionId}:s${sv}:g${gv}:c${cv}`;
}

export async function getOverlayVersions(sectionId: string): Promise<{
  sectionVersion: number;
  globalVersion: number;
  chapterVersion: number;
  chapterId: string | null;
}> {
  const [sectionMeta, globalMeta, section] = await Promise.all([
    prisma.sectionOverlayMeta.findUnique({ where: { sectionId } }),
    prisma.globalOverlayMeta.findUnique({ where: { id: "global" } }),
    prisma.section.findUnique({
      where: { id: sectionId },
      select: { chapterId: true },
    }),
  ]);
  const chapterId = section?.chapterId ?? null;
  const chapterMeta = chapterId
    ? await prisma.chapterOverlayMeta.findUnique({ where: { chapterId } })
    : null;
  return {
    sectionVersion: sectionMeta?.version ?? 0,
    globalVersion: globalMeta?.version ?? 0,
    chapterVersion: chapterMeta?.version ?? 0,
    chapterId,
  };
}

export async function loadOverlayForSection(
  sectionId: string
): Promise<SectionOverlay> {
  const { sectionVersion, globalVersion, chapterVersion, chapterId } =
    await getOverlayVersions(sectionId);
  const key = cacheKey(sectionId, sectionVersion, globalVersion, chapterVersion);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;

  // Spell out the global branch (both scope columns null) — Prisma's NOT/null
  // handling is three-valued, so a looser filter can read campaign rows as global.
  const speakerScopeFilters: Prisma.SpeakerOverrideWhereInput[] = [
    { sectionId },
    { sectionId: null, chapterId: null },
  ];
  if (chapterId) {
    speakerScopeFilters.push({ sectionId: null, chapterId });
  }

  const [speakers, splits] = await Promise.all([
    prisma.speakerOverride.findMany({
      where: {
        deletedAt: null,
        OR: speakerScopeFilters,
      },
    }),
    prisma.characterSplit.findMany({
      where: { sectionId, deletedAt: null },
    }),
  ]);

  const data = buildOverlay({
    sectionId,
    chapterId,
    sectionVersion,
    globalVersion,
    chapterVersion,
    speakers,
    splits,
  });

  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, data });
  // Prevent unbounded growth
  if (cache.size > 200) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  return data;
}

/** Map a raw speaker/split row set onto the shape the readers consume. */
function buildOverlay(input: {
  sectionId: string;
  chapterId: string | null;
  sectionVersion: number;
  globalVersion: number;
  chapterVersion: number;
  speakers: SpeakerOverrideRow[];
  splits: CharacterSplitRow[];
}): SectionOverlay {
  return {
    sectionId: input.sectionId,
    chapterId: input.chapterId,
    sectionVersion: input.sectionVersion,
    globalVersion: input.globalVersion,
    chapterVersion: input.chapterVersion,
    speakerOverrides: input.speakers.map((s) => ({
      id: s.id,
      discordUserId: s.discordUserId,
      sectionId: s.sectionId,
      chapterId: s.chapterId,
      scope: speakerScopeOf(s),
      nickname: s.nickname,
      avatarKey: s.avatarKey,
      avatarUrl: getMinioUrl(s.avatarKey, "avatars"),
      characterPresetId: s.characterPresetId,
      version: s.version,
    })),
    characterSplits: input.splits.map((s) => ({
      id: s.id,
      sectionId: s.sectionId,
      discordUserId: s.discordUserId,
      startMessageId: s.startMessageId,
      endMessageId: s.endMessageId,
      nickname: s.nickname,
      avatarKey: s.avatarKey,
      avatarUrl: getMinioUrl(s.avatarKey, "avatars"),
      characterPresetId: s.characterPresetId,
      version: s.version,
    })),
  };
}

type SpeakerOverrideRow = {
  id: string;
  discordUserId: string;
  sectionId: string | null;
  chapterId: string | null;
  nickname: string | null;
  avatarKey: string | null;
  characterPresetId: string | null;
  version: number;
};

type CharacterSplitRow = {
  id: string;
  sectionId: string;
  discordUserId: string;
  startMessageId: string;
  endMessageId: string;
  nickname: string;
  avatarKey: string | null;
  characterPresetId: string | null;
  version: number;
};

/**
 * Overlays for MANY sections in a fixed number of queries.
 *
 * Archive search returns messages from any session, so it cannot pay one
 * overlay load per result the way a section page can. This reads the whole
 * section set with six queries and reuses buildSpeakerMap per section, so the
 * section > campaign > global precedence stays defined in exactly one place.
 *
 * Deliberately uncached: the caller's section set changes per keystroke, and
 * the per-section path (loadOverlayForSection) keeps its own cache.
 */
export async function loadOverlaysForSections(
  sectionIds: string[]
): Promise<Map<string, SectionOverlay>> {
  const ids = [...new Set(sectionIds.filter(Boolean))];
  const out = new Map<string, SectionOverlay>();
  if (ids.length === 0) return out;

  const sections = await prisma.section.findMany({
    where: { id: { in: ids } },
    select: { id: true, chapterId: true },
  });
  const chapterIds = [
    ...new Set(
      sections
        .map((s) => s.chapterId)
        .filter((id): id is string => Boolean(id))
    ),
  ];

  const [sectionMetas, globalMeta, chapterMetas] = await Promise.all([
    prisma.sectionOverlayMeta.findMany({ where: { sectionId: { in: ids } } }),
    prisma.globalOverlayMeta.findUnique({ where: { id: "global" } }),
    chapterIds.length
      ? prisma.chapterOverlayMeta.findMany({
          where: { chapterId: { in: chapterIds } },
        })
      : Promise.resolve([]),
  ]);

  const sectionVersionById = new Map(
    sectionMetas.map((m) => [m.sectionId, m.version])
  );
  const chapterVersionById = new Map(
    chapterMetas.map((m) => [m.chapterId, m.version])
  );

  const speakerScopeFilters: Prisma.SpeakerOverrideWhereInput[] = [
    { sectionId: { in: ids } },
    // Global scope must be spelled out: a looser filter reads campaign rows as global.
    { sectionId: null, chapterId: null },
  ];
  if (chapterIds.length) {
    speakerScopeFilters.push({ sectionId: null, chapterId: { in: chapterIds } });
  }

  const [speakers, splits] = await Promise.all([
    prisma.speakerOverride.findMany({
      where: { deletedAt: null, OR: speakerScopeFilters },
    }),
    prisma.characterSplit.findMany({
      where: { sectionId: { in: ids }, deletedAt: null },
    }),
  ]);

  for (const section of sections) {
    const chapterId = section.chapterId ?? null;
    // A section's overlay only carries the scopes that apply to it: its own
    // rows, its campaign's rows, and the global rows.
    const sectionSpeakers = speakers.filter(
      (s) =>
        s.sectionId === section.id ||
        (s.sectionId == null &&
          (s.chapterId == null || (chapterId != null && s.chapterId === chapterId)))
    );
    out.set(
      section.id,
      buildOverlay({
        sectionId: section.id,
        chapterId,
        sectionVersion: sectionVersionById.get(section.id) ?? 0,
        globalVersion: globalMeta?.version ?? 0,
        chapterVersion: chapterId ? chapterVersionById.get(chapterId) ?? 0 : 0,
        speakers: sectionSpeakers,
        splits: splits.filter((s) => s.sectionId === section.id),
      })
    );
  }

  return out;
}

export function invalidateOverlayCache() {
  cache.clear();
}

/** Build speaker map by precedence: section wins over campaign, campaign over global. */
export function buildSpeakerMap(
  overlay: SectionOverlay
): Map<string, SpeakerOverrideView> {
  const map = new Map<string, SpeakerOverrideView>();
  // globals first (lowest priority)
  for (const s of overlay.speakerOverrides) {
    if (s.sectionId == null && s.chapterId == null) {
      map.set(s.discordUserId, s);
    }
  }
  // campaign (chapter) rows apply to every section in that chapter
  if (overlay.chapterId) {
    for (const s of overlay.speakerOverrides) {
      if (s.sectionId == null && s.chapterId === overlay.chapterId) {
        map.set(s.discordUserId, s);
      }
    }
  }
  // section overrides win
  for (const s of overlay.speakerOverrides) {
    if (s.sectionId === overlay.sectionId) map.set(s.discordUserId, s);
  }
  return map;
}

/**
 * Compare Discord snowflakes / message order.
 * Discord snowflakes are roughly time-ordered as bigints.
 */
export function compareMessageIds(a: string, b: string): number {
  try {
    const ba = BigInt(a);
    const bb = BigInt(b);
    if (ba < bb) return -1;
    if (ba > bb) return 1;
    return 0;
  } catch {
    return a < b ? -1 : a > b ? 1 : 0;
  }
}

export function messageInSplitRange(
  messageId: string,
  startMessageId: string,
  endMessageId: string
): boolean {
  return (
    compareMessageIds(messageId, startMessageId) >= 0 &&
    compareMessageIds(messageId, endMessageId) <= 0
  );
}

export function findSplitForMessage(
  splits: CharacterSplitView[],
  authorId: string,
  messageId: string
): CharacterSplitView | null {
  for (const s of splits) {
    if (s.discordUserId !== authorId) continue;
    if (messageInSplitRange(messageId, s.startMessageId, s.endMessageId)) {
      return s;
    }
  }
  return null;
}

/**
 * Check if a proposed range overlaps any existing split for the same author
 * in the section (excluding excludeId).
 */
export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  // [aStart, aEnd] intersects [bStart, bEnd]
  return (
    compareMessageIds(aStart, bEnd) <= 0 && compareMessageIds(bStart, aEnd) <= 0
  );
}

export async function bumpSectionVersion(
  sectionId: string,
  expectedVersion: number | null
): Promise<{ ok: true; version: number } | { ok: false; version: number }> {
  return prisma.$transaction(async (tx) => {
    let meta = await tx.sectionOverlayMeta.findUnique({ where: { sectionId } });
    if (!meta) {
      meta = await tx.sectionOverlayMeta.create({
        data: { sectionId, version: 0 },
      });
    }
    if (expectedVersion != null && meta.version !== expectedVersion) {
      return { ok: false as const, version: meta.version };
    }
    const updated = await tx.sectionOverlayMeta.update({
      where: { sectionId },
      data: { version: { increment: 1 } },
    });
    invalidateOverlayCache();
    return { ok: true as const, version: updated.version };
  });
}

export async function bumpChapterVersion(
  chapterId: string,
  expectedVersion: number | null
): Promise<{ ok: true; version: number } | { ok: false; version: number }> {
  return prisma.$transaction(async (tx) => {
    let meta = await tx.chapterOverlayMeta.findUnique({ where: { chapterId } });
    if (!meta) {
      meta = await tx.chapterOverlayMeta.create({
        data: { chapterId, version: 0 },
      });
    }
    if (expectedVersion != null && meta.version !== expectedVersion) {
      return { ok: false as const, version: meta.version };
    }
    const updated = await tx.chapterOverlayMeta.update({
      where: { chapterId },
      data: { version: { increment: 1 } },
    });
    invalidateOverlayCache();
    return { ok: true as const, version: updated.version };
  });
}

export async function bumpGlobalVersion(
  expectedVersion: number | null
): Promise<{ ok: true; version: number } | { ok: false; version: number }> {
  return prisma.$transaction(async (tx) => {
    let meta = await tx.globalOverlayMeta.findUnique({ where: { id: "global" } });
    if (!meta) {
      meta = await tx.globalOverlayMeta.create({
        data: { id: "global", version: 0 },
      });
    }
    if (expectedVersion != null && meta.version !== expectedVersion) {
      return { ok: false as const, version: meta.version };
    }
    const updated = await tx.globalOverlayMeta.update({
      where: { id: "global" },
      data: { version: { increment: 1 } },
    });
    invalidateOverlayCache();
    return { ok: true as const, version: updated.version };
  });
}
