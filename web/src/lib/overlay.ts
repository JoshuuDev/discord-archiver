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

// ─── Concurrency watermarks ──────────────────────────────────────────────────
//
// Every overlay scope (section, campaign/chapter, global) has a version row. An
// editor sends the version it loaded; a save succeeds only if that is still the
// current version, and bumps it. The check-and-bump is one conditional UPDATE,
// so two saves from the same base can never both pass: the second one waits on
// the row lock, re-checks `version = expected` after the first commits, and
// matches nothing.
//
// Saves run the bump and their writes in one transaction (`withOverlayBump`), so
// a save that is rejected or fails after the bump rolls the bump back, and the
// row lock taken by the bump serializes writers of the same scope until commit.

export type OverlayBumpResult =
  | { ok: true; version: number }
  | { ok: false; version: number };

/** The version row an edit is checked against. */
export type OverlayWatermark =
  | { scope: "section"; sectionId: string }
  | { scope: "chapter"; chapterId: string }
  | { scope: "global" };

type Db = Prisma.TransactionClient;

/** Watermark of a speaker override row's own scope. */
export function speakerWatermark(row: {
  sectionId: string | null;
  chapterId: string | null;
}): OverlayWatermark {
  if (row.sectionId) return { scope: "section", sectionId: row.sectionId };
  if (row.chapterId) return { scope: "chapter", chapterId: row.chapterId };
  return { scope: "global" };
}

function watermarkOps(db: Db, wm: OverlayWatermark) {
  const increment = { version: { increment: 1 } };
  switch (wm.scope) {
    case "section": {
      const key = { sectionId: wm.sectionId };
      return {
        ensure: () =>
          db.sectionOverlayMeta.createMany({
            data: [{ ...key, version: 0 }],
            skipDuplicates: true,
          }),
        bump: (expected: number | null) =>
          db.sectionOverlayMeta.updateMany({
            where: expected == null ? key : { ...key, version: expected },
            data: increment,
          }),
        read: () => db.sectionOverlayMeta.findUnique({ where: key }),
      };
    }
    case "chapter": {
      const key = { chapterId: wm.chapterId };
      return {
        ensure: () =>
          db.chapterOverlayMeta.createMany({
            data: [{ ...key, version: 0 }],
            skipDuplicates: true,
          }),
        bump: (expected: number | null) =>
          db.chapterOverlayMeta.updateMany({
            where: expected == null ? key : { ...key, version: expected },
            data: increment,
          }),
        read: () => db.chapterOverlayMeta.findUnique({ where: key }),
      };
    }
    case "global": {
      const key = { id: "global" };
      return {
        ensure: () =>
          db.globalOverlayMeta.createMany({
            data: [{ ...key, version: 0 }],
            skipDuplicates: true,
          }),
        bump: (expected: number | null) =>
          db.globalOverlayMeta.updateMany({
            where: expected == null ? key : { ...key, version: expected },
            data: increment,
          }),
        read: () => db.globalOverlayMeta.findUnique({ where: key }),
      };
    }
  }
}

/**
 * Check-and-bump a watermark inside the caller's transaction. `expected` null
 * skips the check (always bumps). Does not invalidate the overlay cache; the
 * caller does that after commit.
 */
export async function bumpOverlayVersion(
  db: Db,
  wm: OverlayWatermark,
  expectedVersion: number | null
): Promise<OverlayBumpResult> {
  const ops = watermarkOps(db, wm);
  // First edit of a scope: create the row at 0. ON CONFLICT DO NOTHING, so two
  // first edits racing here cannot fail with a unique violation.
  await ops.ensure();
  const { count } = await ops.bump(expectedVersion);
  const version = (await ops.read())?.version ?? 0;
  return count > 0 ? { ok: true, version } : { ok: false, version };
}

/** Current version of a watermark (0 if it was never bumped). */
export async function readOverlayVersion(wm: OverlayWatermark): Promise<number> {
  return (await watermarkOps(prisma, wm).read())?.version ?? 0;
}

/**
 * A save refused inside `withOverlayBump`: the transaction rolls back (so the
 * version bump is undone) and the route answers with `body` and `status`.
 */
export type OverlaySaveRejectedBody = { error: string; version?: number };

export class OverlaySaveRejected extends Error {
  constructor(
    readonly body: OverlaySaveRejectedBody,
    readonly status: number
  ) {
    super(body.error);
    this.name = "OverlaySaveRejected";
  }
}

/** The 409 every editor route returns when its base version is stale. */
export function overlayConflict(version: number): OverlaySaveRejected {
  return new OverlaySaveRejected({ error: "Conflict", version }, 409);
}

/** The response for a refused save. */
export function overlaySaveResponse(err: OverlaySaveRejected): Response {
  return Response.json(err.body, { status: err.status });
}

/**
 * Run an overlay save atomically: bump `wm` (rejecting with a 409 if
 * `expectedVersion` is stale), then `write`, all in one transaction. Throwing
 * from `write` (e.g. `OverlaySaveRejected`) rolls back the bump with it. The
 * overlay cache is invalidated only after a successful commit. `wm` null runs
 * `write` in a transaction without a watermark.
 *
 * A unique-constraint violation from `write` means a concurrent save created
 * the same row first; it is reported as a 409 conflict like a stale base.
 */
export async function withOverlayBump<T>(
  wm: OverlayWatermark | null,
  expectedVersion: number | null,
  write: (tx: Db, version: number | null) => Promise<T>
): Promise<T> {
  let result: T;
  try {
    result = await prisma.$transaction(async (tx) => {
      let version: number | null = null;
      if (wm) {
        const bump = await bumpOverlayVersion(tx, wm, expectedVersion);
        if (!bump.ok) throw overlayConflict(bump.version);
        version = bump.version;
      }
      return write(tx, version);
    });
  } catch (err) {
    if (
      wm &&
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw overlayConflict(await readOverlayVersion(wm));
    }
    throw err;
  }
  invalidateOverlayCache();
  return result;
}

async function bumpStandalone(
  wm: OverlayWatermark,
  expectedVersion: number | null
): Promise<OverlayBumpResult> {
  const res = await prisma.$transaction((tx) =>
    bumpOverlayVersion(tx, wm, expectedVersion)
  );
  if (res.ok) invalidateOverlayCache();
  return res;
}

/** Bump a section watermark on its own (no accompanying write). */
export function bumpSectionVersion(
  sectionId: string,
  expectedVersion: number | null
): Promise<OverlayBumpResult> {
  return bumpStandalone({ scope: "section", sectionId }, expectedVersion);
}

/** Bump a campaign (chapter) watermark on its own (no accompanying write). */
export function bumpChapterVersion(
  chapterId: string,
  expectedVersion: number | null
): Promise<OverlayBumpResult> {
  return bumpStandalone({ scope: "chapter", chapterId }, expectedVersion);
}

/** Bump the global watermark on its own (no accompanying write). */
export function bumpGlobalVersion(
  expectedVersion: number | null
): Promise<OverlayBumpResult> {
  return bumpStandalone({ scope: "global" }, expectedVersion);
}
