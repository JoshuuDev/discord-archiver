import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  parseSearchQuery,
  messageMatchesQuery,
  sortSearchResults,
  resolveMessageCharacterPreset,
  type ParsedSearchQuery,
  type SearchableMessage,
  type SpeakerPresetRef,
  type SplitPresetRange,
} from "@/lib/searchQuery";
import { buildSearchWhere, type ResolvedForWhere } from "@/lib/searchWhere";
import { resolvePresetTokens, resolveUserTokens } from "@/lib/searchIdentity";
import { createRateLimiter, createTtlCache } from "@/lib/searchGuards";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/roles";
import { recordSearchEvent } from "@/lib/analytics/searchEvents";
import type { AppRole } from "@prisma/client";

/**
 * How many candidate rows one search may examine. Every filter now runs in SQL
 * (see searchWhere.ts), so this only bounds the candidate set that the character
 * preset precedence pass may need to look at — it is no longer the window that
 * decided which messages were searchable at all.
 */
const MAX_CANDIDATES = 2000;
const MAX_RESULTS = 50;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX_ENTRIES = 200;
/** Per-IP burst allowance and sustained refill (searches per second). */
const RATE_CAPACITY = 60;
const RATE_REFILL_PER_SECOND = 1;

const CACHE_HEADERS = { "Cache-Control": "private, max-age=30" };

/** Optional fields the search reads off a message `raw` JSON snapshot. */
const rawSnapshotSchema = z
  .object({
    stickers: z.array(z.unknown()).optional(),
    poll: z.unknown().optional(),
  })
  .catch({});

type SearchResultDto = {
  id: string;
  content: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  channelId: string;
  channelName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  guildId: string | null;
  attachmentFilenames: string[];
};

type SearchResponseBody = {
  results: SearchResultDto[];
  query: {
    keywords: string[];
    from: string[];
    has: string[];
    before: string | null;
    after: string | null;
    during: string | null;
    in: string[];
    character: string[];
  };
  /** Matching messages in the archive (SQL count). */
  total: number;
  /** How many of them are in this response. */
  returned: number;
  hasMore: boolean;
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

function emptyQuery() {
  return {
    keywords: [] as string[],
    from: [] as string[],
    has: [] as string[],
    before: null,
    after: null,
    during: null,
    in: [] as string[],
    character: [] as string[],
  };
}

/**
 * GET /api/search?q=...&sectionId=optional
 * Discord-style archive search (keywords, filters, name lookups).
 */
export async function GET(req: NextRequest) {
  const qRaw = req.nextUrl.searchParams.get("q")?.trim() || "";
  const sectionId = req.nextUrl.searchParams.get("sectionId") || undefined;
  const limit = Math.min(
    MAX_RESULTS,
    Math.max(1, Number(req.nextUrl.searchParams.get("limit") || MAX_RESULTS) || MAX_RESULTS)
  );

  if (!qRaw) {
    const body: SearchResponseBody = {
      results: [],
      query: emptyQuery(),
      total: 0,
      returned: 0,
      hasMore: false,
      unresolved: { from: [], mentions: [], character: [] },
    };
    return NextResponse.json(body);
  }

  if (!limiter.take(clientIp(req))) {
    return NextResponse.json(
      { error: "Too many searches — slow down a moment." },
      { status: 429, headers: { "Retry-After": "10" } }
    );
  }

  const parsed = parseSearchQuery(qRaw);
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
    String(limit),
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
  const needsRaw =
    parsed.has.includes("sticker") || parsed.has.includes("poll");

  // Only the columns the search reads — deliberately NOT `raw` (844 B/row of
  // Discord payload, ~72% of the old payload) and no reactions.
  const [rows, matched] = await Promise.all([
    prisma.message.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MAX_CANDIDATES,
      select: {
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
        channel: { select: { id: true, name: true, guildId: true } },
        section: { select: { id: true, name: true, chapterId: true } },
        attachments: {
          select: { filename: true, contentType: true, isImage: true },
        },
      },
    }),
    prisma.message.count({ where }),
  ]);

  // The client already gave up (superseded keystroke): stop here rather than
  // paying for overrides, preset resolution and analytics nobody will read.
  if (req.signal.aborted) {
    return new NextResponse(null, { status: 499 });
  }

  // Content overrides (admin edits) replace the archived text.
  const overrideRows = rows.length
    ? await prisma.messageContentOverride.findMany({
        where: { messageId: { in: rows.map((r) => r.id) }, deletedAt: null },
      })
    : [];
  const overrideMap = new Map(overrideRows.map((o) => [o.messageId, o]));

  // `raw` is only needed for the sticker/poll filters, so it is fetched on its
  // own and only when one of those filters was used.
  const rawById = new Map<string, unknown>();
  if (needsRaw && rows.length > 0) {
    const rawRows = await prisma.message.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: { id: true, raw: true },
    });
    for (const r of rawRows) rawById.set(r.id, r.raw);
  }

  // Character presets: CharacterSplit (message range) wins over SpeakerOverride.
  const splits: SplitPresetRange[] = [];
  const speakers: SpeakerPresetRef[] = [];
  const sectionChapterId = new Map<string, string | null>();
  if (wantsCharacter) {
    const authorIds = [...new Set(rows.map((r) => r.authorId))];
    const sectionIds = [
      ...new Set(
        rows.map((r) => r.sectionId).filter((id): id is string => Boolean(id))
      ),
    ];
    for (const r of rows) {
      if (r.section) sectionChapterId.set(r.section.id, r.section.chapterId);
    }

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
  }

  const searchable: (SearchableMessage & {
    sectionId: string | null;
    sectionName: string | null;
    guildId: string | null;
  })[] = rows.map((m) => {
    const ov = overrideMap.get(m.id);
    const content = ov?.content != null ? ov.content : m.content;
    const atts = m.attachments;
    const raw = needsRaw ? rawSnapshotSchema.parse(rawById.get(m.id)) : undefined;

    const mentionUserIds: string[] = [];
    if (parsed.mentions.length > 0) {
      const mentionRe = /<@!?(\d+)>/g;
      let mm: RegExpExecArray | null;
      while ((mm = mentionRe.exec(content)) !== null) {
        mentionUserIds.push(mm[1]);
      }
    }

    const preset = wantsCharacter
      ? resolveMessageCharacterPreset({
          messageId: m.id,
          authorId: m.authorId,
          sectionId: m.sectionId,
          chapterId: m.sectionId
            ? (sectionChapterId.get(m.sectionId) ?? null)
            : null,
          splits,
          speakers,
        })
      : null;

    return {
      id: m.id,
      content,
      createdAt: m.createdAt,
      authorId: m.authorId,
      authorUsername: m.authorUsername,
      authorDisplayName: m.authorDisplayName,
      authorName: m.authorDisplayName || m.authorUsername,
      channelId: m.channelId,
      channelName: m.channel?.name ?? null,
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
      characterPresetId: preset?.characterPresetId ?? null,
      characterPresetName: preset?.characterPresetName ?? null,
      sectionId: m.sectionId,
      sectionName: m.section?.name ?? null,
      guildId: m.channel?.guildId ?? null,
    };
  });

  // The pure layer re-checks the candidates with the RESOLVED identity ids, so
  // its checks agree with what SQL already did (a safety net, not a window).
  const filterQuery: ParsedSearchQuery = {
    ...parsed,
    from: authors.ids,
    mentions: mentioned.ids,
    character: presets.ids,
  };

  const filtered = sortSearchResults(
    searchable.filter((m) => messageMatchesQuery(m, filterQuery)),
    filterQuery
  ).slice(0, limit);

  const total = Math.max(matched, filtered.length);
  const payload: SearchResponseBody = {
    results: filtered.map((m) => ({
      id: m.id,
      content: m.content.slice(0, 280),
      createdAt:
        m.createdAt instanceof Date
          ? m.createdAt.toISOString()
          : String(m.createdAt),
      authorId: m.authorId,
      authorName: m.authorName || m.authorDisplayName || m.authorUsername,
      channelId: m.channelId,
      channelName: m.channelName ?? null,
      sectionId: m.sectionId,
      sectionName: m.sectionName,
      guildId: m.guildId,
      attachmentFilenames: m.attachmentFilenames ?? [],
    })),
    query: {
      keywords: parsed.keywords,
      from: parsed.from,
      has: parsed.has,
      before: parsed.before?.toISOString() ?? null,
      after: parsed.after?.toISOString() ?? null,
      during: parsed.during?.toISOString() ?? null,
      in: parsed.in,
      character: parsed.character,
    },
    total,
    returned: filtered.length,
    hasMore: total > filtered.length,
    unresolved: {
      from: authors.unresolved,
      mentions: mentioned.unresolved,
      character: presets.unresolved,
    },
  };

  searchCache.set(cacheKey, payload);

  // Superseded (aborted) requests are not searches anybody completed — keeping
  // them out of the log is what makes the search analytics mean something.
  if (!req.signal.aborted) {
    void recordSearchEvent({
      query: qRaw,
      sectionId: sectionId ?? null,
      resultCount: filtered.length,
      userId: session?.user?.discordId ?? null,
      referer: req.headers.get("referer"),
    });
  }

  return NextResponse.json(payload, { headers: CACHE_HEADERS });
}
