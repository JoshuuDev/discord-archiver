import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  parseSearchQuery,
  messageMatchesQuery,
  sortFromParam,
  hasSortToken,
  resolveMessageCharacterPreset,
  type ParsedSearchQuery,
  type SearchSort,
  type SpeakerPresetRef,
  type SplitPresetRange,
} from "@/lib/searchQuery";
import { buildSearchWhere, type ResolvedForWhere } from "@/lib/searchWhere";
import { resolvePresetTokens, resolveUserTokens } from "@/lib/searchIdentity";
import { createRateLimiter, createTtlCache } from "@/lib/searchGuards";
import {
  decodeCursor,
  encodeCursor,
  fillSearchPage,
  keysetFilter,
  orderByForSort,
  SCAN_BATCH,
  SCAN_BUDGET,
  SEARCH_PAGE_SIZE,
  type SearchCursor,
} from "@/lib/searchPaging";
import { mapMessagesToDtoMultiSection, type MessageDto } from "@/lib/messages";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/roles";
import { recordSearchEvent } from "@/lib/analytics/searchEvents";
import type { AppRole } from "@prisma/client";

const MAX_RESULTS = 50;
const CACHE_TTL_MS = 60_000;
/**
 * Cached pages are whole result pages of full reader DTOs (~100-400 kB each),
 * so the ceiling is 60 rather than the old 200 stub-sized entries.
 */
const CACHE_MAX_ENTRIES = 60;
/**
 * Per-IP burst allowance and sustained refill (requests per second). A paged
 * search costs one request per page turn, so the bucket is sized for a reader
 * clicking through results (4 pages/s burst, 2/s sustained) rather than for
 * typing alone. Still far above what a human can generate on purpose.
 */
const RATE_CAPACITY = 120;
const RATE_REFILL_PER_SECOND = 2;

const CACHE_HEADERS = { "Cache-Control": "private, max-age=30" };

/** Optional fields the search reads off a message `raw` JSON snapshot. */
const rawSnapshotSchema = z
  .object({
    stickers: z.array(z.unknown()).optional(),
    poll: z.unknown().optional(),
  })
  .catch({});

/**
 * One raw scanned row, before the refinement decoration. Structurally matches
 * the `scanSelect` projection (Prisma returns extra fields; only these matter).
 */
type ScanRow = {
  id: string;
  content: string;
  createdAt: Date;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string | null;
  channelId: string;
  sectionId: string | null;
  hasAttachments: boolean;
  hasEmbeds: boolean;
  channel: { id: string; name: string; guildId: string } | null;
  section: { id: string; name: string; chapterId: string | null } | null;
  attachments: { filename: string; contentType: string | null; isImage: boolean }[];
  contentOverride: { content: string | null; deletedAt: Date | null } | null;
  raw?: unknown;
  _count?: { reactions: number };
};

/**
 * One scanned row, carrying exactly what the JS refinement needs. Every filter
 * already ran in SQL (searchWhere.ts); `SCAN_BUDGET` only bounds the
 * character-preset precedence pass, which the database cannot decide on its own
 * (a split range beats a speaker override).
 */
type SearchRow = {
  id: string;
  createdAt: Date;
  content: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string | null;
  authorName: string;
  channelId: string;
  channelName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  guildId: string | null;
  hasAttachments: boolean;
  hasEmbeds: boolean;
  hasLink: boolean;
  hasImage: boolean;
  hasVideo: boolean;
  hasSound: boolean;
  hasFile: boolean;
  hasSticker: boolean;
  hasPoll: boolean;
  attachmentFilenames: string[];
  mentionUserIds: string[];
  characterPresetId: string | null;
  characterPresetName: string | null;
  /** Reaction snapshot count; present when the sort needs it. */
  reactionCount?: number;
};

/**
 * One result row: the reader's own message DTO plus the session it belongs to
 * (the DTO has no section of its own — the reader already knows which one it is
 * rendering) and the reaction count when the sort needs it.
 */
type SearchResultItem = {
  message: MessageDto;
  sectionId: string;
  sectionName: string | null;
  reactionCount?: number;
};

type SearchResponseBody = {
  /** Full reader DTOs — the panel renders these exactly like the reader does. */
  results: SearchResultItem[];
  query: {
    keywords: string[];
    from: string[];
    has: string[];
    before: string | null;
    after: string | null;
    during: string | null;
    in: string[];
    character: string[];
    sort: SearchSort;
  };
  /**
   * Matching messages in the archive (SQL count). For `character:` queries the
   * precedence refinement drops rows, so this is a slight over-estimate.
   */
  total: number;
  /** How many of them are in this response. */
  returned: number;
  hasMore: boolean;
  /** Opaque; hand back as `cursor` for the next page. null = last page. */
  nextCursor: string | null;
  /** Tokens that matched no author / preset, so the UI can say so. */
  unresolved: { from: string[]; mentions: string[]; character: string[] };
};

const searchCache = createTtlCache<SearchResponseBody>(
  CACHE_TTL_MS,
  CACHE_MAX_ENTRIES
);
const limiter = createRateLimiter({
  capacity: RATE_CAPACITY,
  refillPerSecond: RATE_REFILL_PER_SECOND,
});

/**
 * The visitor's address. Caddy appends the real peer last, so the last entry of
 * X-Forwarded-For is the one to trust here. A politeness limit, not a security
 * boundary — abuse belongs at the edge (Caddy / fail2ban).
 */
function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return req.headers.get("x-real-ip") ?? "unknown";
}

function emptyQuery(sort: SearchSort): SearchResponseBody["query"] {
  return {
    keywords: [],
    from: [],
    has: [],
    before: null,
    after: null,
    during: null,
    in: [],
    character: [],
    sort,
  };
}

/**
 * GET /api/search?q=...&sort=newest|oldest|reactions&limit=25&cursor=...&sectionId=...
 *
 * Discord-style archive search across the whole archive, one page at a time.
 * The response carries reader DTOs, so the results sidebar can render each hit
 * the way the reader renders a message (avatars, attachments, embeds, markdown).
 */
export async function GET(req: NextRequest) {
  const qRaw = req.nextUrl.searchParams.get("q")?.trim() || "";
  const sectionId = req.nextUrl.searchParams.get("sectionId") || undefined;
  const sortParam = req.nextUrl.searchParams.get("sort");
  const cursorRaw = req.nextUrl.searchParams.get("cursor");
  const limit = Math.min(
    MAX_RESULTS,
    Math.max(
      1,
      Number(req.nextUrl.searchParams.get("limit") || SEARCH_PAGE_SIZE) ||
        SEARCH_PAGE_SIZE
    )
  );

  const requestedSort = sortParam ? sortFromParam(sortParam) : null;
  if (sortParam && !requestedSort) {
    return NextResponse.json({ error: "Unknown sort" }, { status: 400 });
  }

  const parsed = parseSearchQuery(qRaw);
  // A `sort:` token in the box wins over the button, because the box is what the
  // user can see; the client strips the token when the button changes.
  const sort: SearchSort = hasSortToken(qRaw)
    ? parsed.sort
    : requestedSort ?? parsed.sort;

  if (!qRaw) {
    const body: SearchResponseBody = {
      results: [],
      query: emptyQuery(sort),
      total: 0,
      returned: 0,
      hasMore: false,
      nextCursor: null,
      unresolved: { from: [], mentions: [], character: [] },
    };
    return NextResponse.json(body);
  }

  const cursor = decodeCursor(cursorRaw, sort);
  // A cursor we cannot read is an error: falling back to page 1 would silently
  // repeat results the caller already has.
  if (cursorRaw && !cursor) {
    return NextResponse.json({ error: "Invalid cursor" }, { status: 400 });
  }

  if (!limiter.take(clientIp(req))) {
    return NextResponse.json(
      { error: "Too many searches — slow down a moment." },
      { status: 429, headers: { "Retry-After": "10" } }
    );
  }

  const session = await auth();
  const role =
    // SAFETY: the session role is written by the auth callback from the DB
    // role column, whose values are the AppRole enum; the cast only bridges
    // next-auth's string-typed session field.
    (session?.user?.role as AppRole | null | undefined) ?? null;
  const isAdmin = canAccessAdmin(role);

  const cacheKey = [
    sectionId ?? "*",
    isAdmin ? "admin" : "public",
    qRaw.toLowerCase().replace(/\s+/g, " "),
    sort,
    String(limit),
    cursorRaw ?? "-",
  ].join("|");
  const cached = searchCache.get(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: CACHE_HEADERS });
  }

  // Names in from:/mentions:/character: resolve to ids before the query runs.
  const [authors, mentioned, presets] = await Promise.all([
    parsed.from.length
      ? resolveUserTokens(parsed.from)
      : Promise.resolve({ ids: [], unresolved: [] }),
    parsed.mentions.length
      ? resolveUserTokens(parsed.mentions)
      : Promise.resolve({ ids: [], unresolved: [] }),
    parsed.character.length
      ? resolvePresetTokens(parsed.character)
      : Promise.resolve({ ids: [], unresolved: [] }),
  ]);

  // character: narrowing — split scopes (section + author) and speaker scopes.
  // The exact range + precedence rule is applied per candidate below.
  let presetSplitScopes: { sectionId: string; discordUserId: string }[] = [];
  let presetSpeakerScopes: {
    sectionId: string | null;
    chapterId: string | null;
    discordUserId: string;
  }[] = [];
  if (presets.ids.length > 0) {
    const [splitScopes, speakerScopes] = await Promise.all([
      prisma.characterSplit.findMany({
        where: { characterPresetId: { in: presets.ids }, deletedAt: null },
        select: { sectionId: true, discordUserId: true },
      }),
      prisma.speakerOverride.findMany({
        where: { characterPresetId: { in: presets.ids }, deletedAt: null },
        select: { sectionId: true, chapterId: true, discordUserId: true },
      }),
    ]);
    presetSplitScopes = splitScopes;
    presetSpeakerScopes = speakerScopes;
  }

  // Attachment filenames are matched by resolving them to message ids first, so
  // the keyword clause can stay index-friendly (see ResolvedForWhere).
  let filenameMatchIds: string[] = [];
  if (parsed.keywords.length > 0) {
    const attachmentRows = await prisma.attachment.findMany({
      where: {
        OR: parsed.keywords.map((kw) => ({
          filename: { contains: kw, mode: "insensitive" as const },
        })),
      },
      select: { messageId: true },
    });
    filenameMatchIds = [...new Set(attachmentRows.map((a) => a.messageId))];
  }

  const resolved: ResolvedForWhere = {
    authorIds: authors.ids,
    mentionIds: mentioned.ids,
    presetSplitScopes,
    presetSpeakerScopes,
    filenameMatchIds,
  };

  const where = buildSearchWhere(parsed, resolved, { sectionId, isAdmin });
  const wantsCharacter = parsed.character.length > 0;
  const needsRaw = parsed.has.includes("sticker") || parsed.has.includes("poll");
  const wantsReactionCounts = sort === "reactions";

  // Only the columns the search reads — deliberately NOT `raw` (844 B/row of
  // Discord payload) unless a sticker/poll filter needs it.
  const scanSelect = {
    id: true,
    content: true,
    createdAt: true,
    authorId: true,
    authorUsername: true,
    authorDisplayName: true,
    channelId: true,
    sectionId: true,
    hasAttachments: true,
    hasEmbeds: true,
    raw: needsRaw,
    channel: { select: { id: true, name: true, guildId: true } },
    section: { select: { id: true, name: true, chapterId: true } },
    attachments: { select: { filename: true, contentType: true, isImage: true } },
    // The override rides along with the row: the refinement pass needs the
    // edited text, and fetching it per batch would be one query per batch.
    contentOverride: { select: { content: true, deletedAt: true } },
    _count: wantsReactionCounts ? { select: { reactions: true } } : undefined,
  };

  const filterQuery: ParsedSearchQuery = {
    ...parsed,
    from: authors.ids,
    mentions: mentioned.ids,
    character: presets.ids,
    sort,
  };

  const sectionChapterId = new Map<string, string | null>();

  /**
   * Character-preset inputs for one batch: split ranges and speaker refs. Only
   * fetched for `character:` searches (the only filter SQL cannot decide), so a
   * normal keyword search pays nothing for it.
   */
  async function presetContextFor(rows: ScanRow[]) {
    if (!wantsCharacter || rows.length === 0) {
      return { splits: [] as SplitPresetRange[], speakers: [] as SpeakerPresetRef[] };
    }
    const authorIds = [...new Set(rows.map((r) => r.authorId))];
    const sectionIds = [
      ...new Set(
        rows.map((r) => r.sectionId).filter((id): id is string => Boolean(id))
      ),
    ];

    const [speakerRows, splitRows] = await Promise.all([
      prisma.speakerOverride.findMany({
        where: {
          discordUserId: { in: authorIds },
          deletedAt: null,
          characterPresetId: { not: null },
        },
        include: { characterPreset: { select: { id: true, name: true } } },
      }),
      sectionIds.length
        ? prisma.characterSplit.findMany({
            where: {
              sectionId: { in: sectionIds },
              deletedAt: null,
              characterPresetId: { not: null },
              discordUserId: { in: authorIds },
            },
            include: { characterPreset: { select: { id: true, name: true } } },
          })
        : Promise.resolve([]),
    ]);

    const speakers: SpeakerPresetRef[] = [];
    for (const s of speakerRows) {
      if (!s.characterPreset) continue;
      speakers.push({
        discordUserId: s.discordUserId,
        sectionId: s.sectionId,
        chapterId: s.chapterId,
        characterPresetId: s.characterPreset.id,
        characterPresetName: s.characterPreset.name,
      });
    }

    const splits: SplitPresetRange[] = [];
    for (const s of splitRows) {
      if (!s.characterPreset) continue;
      splits.push({
        sectionId: s.sectionId,
        discordUserId: s.discordUserId,
        startMessageId: s.startMessageId,
        endMessageId: s.endMessageId,
        characterPresetId: s.characterPreset.id,
        characterPresetName: s.characterPreset.name,
      });
    }
    return { splits, speakers };
  }

  /** Turn scanned rows into the shape the JS refinement pass reads. */
  function toSearchRows(
    rows: ScanRow[],
    preset: { splits: SplitPresetRange[]; speakers: SpeakerPresetRef[] }
  ): SearchRow[] {
    return rows.map((m) => {
      const ov = m.contentOverride?.deletedAt == null ? m.contentOverride : null;
      const content = ov?.content != null ? ov.content : m.content;
      const atts = m.attachments;
      const raw = needsRaw ? rawSnapshotSchema.parse(m.raw) : undefined;

      const mentionUserIds: string[] = [];
      if (parsed.mentions.length > 0) {
        const mentionRe = /<@!?(\d+)>/g;
        let mm: RegExpExecArray | null;
        while ((mm = mentionRe.exec(content)) !== null) {
          mentionUserIds.push(mm[1]);
        }
      }

      const presetMatch = wantsCharacter
        ? resolveMessageCharacterPreset({
            messageId: m.id,
            authorId: m.authorId,
            sectionId: m.sectionId,
            chapterId: m.sectionId
              ? sectionChapterId.get(m.sectionId) ?? null
              : null,
            splits: preset.splits,
            speakers: preset.speakers,
          })
        : null;

      return {
        id: m.id,
        createdAt: m.createdAt,
        content,
        authorId: m.authorId,
        authorUsername: m.authorUsername,
        authorDisplayName: m.authorDisplayName,
        authorName: m.authorDisplayName || m.authorUsername,
        channelId: m.channelId,
        channelName: m.channel?.name ?? null,
        sectionId: m.sectionId,
        sectionName: m.section?.name ?? null,
        guildId: m.channel?.guildId ?? null,
        hasAttachments: m.hasAttachments,
        hasEmbeds: m.hasEmbeds,
        hasLink: /https?:\/\//i.test(content),
        hasImage: atts.some((a) => a.isImage),
        hasVideo: atts.some((a) => (a.contentType || "").startsWith("video/")),
        hasSound: atts.some((a) => (a.contentType || "").startsWith("audio/")),
        hasFile: atts.length > 0,
        hasSticker:
          Array.isArray(raw?.stickers) && (raw?.stickers?.length ?? 0) > 0,
        hasPoll: Boolean(raw?.poll),
        attachmentFilenames: atts.map((a) => a.filename),
        mentionUserIds: [...new Set(mentionUserIds)],
        characterPresetId: presetMatch?.characterPresetId ?? null,
        characterPresetName: presetMatch?.characterPresetName ?? null,
        reactionCount: m._count?.reactions,
      };
    });
  }

  const [page, matched] = await Promise.all([
    fillSearchPage<SearchRow, SearchResultItem>({
      sort,
      cursor,
      pageSize: limit,
      batchSize: SCAN_BATCH,
      budget: SCAN_BUDGET,
      scan: async (position: SearchCursor | null, take: number) => {
        const keyset =
          position?.kind === "keyset" && sort !== "reactions"
            ? keysetFilter(position, sort)
            : null;
        const rows = await prisma.message.findMany({
          where: keyset ? { AND: [where, keyset] } : where,
          orderBy: orderByForSort(sort),
          skip: position?.kind === "skip" ? position.skip : undefined,
          take,
          select: scanSelect,
        });
        for (const row of rows) {
          if (row.section) {
            sectionChapterId.set(row.section.id, row.section.chapterId);
          }
        }
        return toSearchRows(rows, await presetContextFor(rows));
      },
      // The pure layer re-checks every candidate with the RESOLVED identity ids,
      // so its checks agree with what SQL already did (a safety net, not a window).
      accept: (row) => messageMatchesQuery(row, filterQuery),
      hydrate: async (rows) => {
        if (rows.length === 0) return [];
        const full = await prisma.message.findMany({
          where: { id: { in: rows.map((r) => r.id) } },
          include: {
            attachments: true,
            channel: { select: { id: true, name: true, guildId: true } },
            section: { select: { id: true, name: true } },
          },
        });
        const byId = new Map(full.map((r) => [r.id, r]));
        // Prisma does not preserve `in` order, so re-order before mapping.
        const ordered = rows
          .map((r) => byId.get(r.id))
          .filter((r): r is NonNullable<typeof r> => Boolean(r));
        const counts = new Map(rows.map((r) => [r.id, r.reactionCount]));
        const dtos = await mapMessagesToDtoMultiSection(ordered);
        const rowById = new Map(ordered.map((r) => [r.id, r]));
        return dtos.flatMap((message) => {
          const row = rowById.get(message.id);
          // No section means the reader cannot open it — never a result.
          if (!row?.sectionId) return [];
          return [
            {
              message,
              sectionId: row.sectionId,
              sectionName: row.section?.name ?? null,
              reactionCount: counts.get(message.id),
            },
          ];
        });
      },
    }),
    prisma.message.count({ where }),
  ]);

  // The client already gave up (superseded keystroke): stop here rather than
  // paying for analytics nobody will read.
  if (req.signal.aborted) {
    return new NextResponse(null, { status: 499 });
  }

  const total = Math.max(matched, page.results.length);
  const payload: SearchResponseBody = {
    results: page.results,
    query: {
      keywords: parsed.keywords,
      from: parsed.from,
      has: parsed.has,
      before: parsed.before?.toISOString() ?? null,
      after: parsed.after?.toISOString() ?? null,
      during: parsed.during?.toISOString() ?? null,
      in: parsed.in,
      character: parsed.character,
      sort,
    },
    total,
    returned: page.results.length,
    hasMore: page.nextCursor !== null,
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
    unresolved: {
      from: authors.unresolved,
      mentions: mentioned.unresolved,
      character: presets.unresolved,
    },
  };

  searchCache.set(cacheKey, payload);

  // Superseded (aborted) requests are not searches anybody completed, and page
  // 2+ of an existing search is not a new search — keeping both out of the log
  // is what makes the search analytics mean something.
  if (!req.signal.aborted && !cursor) {
    void recordSearchEvent({
      query: qRaw,
      sectionId: sectionId ?? null,
      resultCount: page.results.length,
      userId: session?.user?.discordId ?? null,
      referer: req.headers.get("referer"),
    });
  }

  return NextResponse.json(payload, { headers: CACHE_HEADERS });
}
