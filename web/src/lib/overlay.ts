import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";

export interface SpeakerOverrideView {
  id: string;
  discordUserId: string;
  sectionId: string | null;
  nickname: string | null;
  avatarKey: string | null;
  avatarUrl: string | null;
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
  version: number;
}

export interface SectionOverlay {
  sectionVersion: number;
  globalVersion: number;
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

function cacheKey(sectionId: string, sv: number, gv: number) {
  return `${sectionId}:s${sv}:g${gv}`;
}

export async function getOverlayVersions(sectionId: string): Promise<{
  sectionVersion: number;
  globalVersion: number;
}> {
  const [sectionMeta, globalMeta] = await Promise.all([
    prisma.sectionOverlayMeta.findUnique({ where: { sectionId } }),
    prisma.globalOverlayMeta.findUnique({ where: { id: "global" } }),
  ]);
  return {
    sectionVersion: sectionMeta?.version ?? 0,
    globalVersion: globalMeta?.version ?? 0,
  };
}

export async function loadOverlayForSection(
  sectionId: string
): Promise<SectionOverlay> {
  const { sectionVersion, globalVersion } = await getOverlayVersions(sectionId);
  const key = cacheKey(sectionId, sectionVersion, globalVersion);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;

  const [speakers, splits] = await Promise.all([
    prisma.speakerOverride.findMany({
      where: {
        deletedAt: null,
        OR: [{ sectionId }, { sectionId: null }],
      },
    }),
    prisma.characterSplit.findMany({
      where: { sectionId, deletedAt: null },
    }),
  ]);

  const data: SectionOverlay = {
    sectionVersion,
    globalVersion,
    speakerOverrides: speakers.map((s) => ({
      id: s.id,
      discordUserId: s.discordUserId,
      sectionId: s.sectionId,
      nickname: s.nickname,
      avatarKey: s.avatarKey,
      avatarUrl: getMinioUrl(s.avatarKey, "avatars"),
      version: s.version,
    })),
    characterSplits: splits.map((s) => ({
      id: s.id,
      sectionId: s.sectionId,
      discordUserId: s.discordUserId,
      startMessageId: s.startMessageId,
      endMessageId: s.endMessageId,
      nickname: s.nickname,
      avatarKey: s.avatarKey,
      avatarUrl: getMinioUrl(s.avatarKey, "avatars"),
      version: s.version,
    })),
  };

  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, data });
  // Prevent unbounded growth
  if (cache.size > 200) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  return data;
}

export function invalidateOverlayCache() {
  cache.clear();
}

/** Build speaker map: section wins over global for same user. */
export function buildSpeakerMap(
  overlay: SectionOverlay,
  sectionId: string
): Map<string, SpeakerOverrideView> {
  const map = new Map<string, SpeakerOverrideView>();
  // globals first
  for (const s of overlay.speakerOverrides) {
    if (s.sectionId == null) map.set(s.discordUserId, s);
  }
  // section overrides win
  for (const s of overlay.speakerOverrides) {
    if (s.sectionId === sectionId) map.set(s.discordUserId, s);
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
