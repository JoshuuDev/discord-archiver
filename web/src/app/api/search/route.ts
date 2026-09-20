import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";
import {
  parseSearchQuery,
  filterAndSortMessages,
  resolveMessageCharacterPreset,
  type SearchableMessage,
  type SpeakerPresetRef,
  type SplitPresetRange,
} from "@/lib/searchQuery";
import { auth } from "@/lib/auth";
import { canAccessAdmin } from "@/lib/roles";
import { recordSearchEvent } from "@/lib/analytics/searchEvents";
import type { AppRole } from "@prisma/client";

const MAX_SCAN = 2500;
const MAX_RESULTS = 50;

/** Optional fields the search reads off a message `raw` JSON snapshot. */
const rawSnapshotSchema = z
  .object({
    stickers: z.array(z.unknown()).optional(),
    poll: z.unknown().optional(),
    mentions: z
      .array(z.union([z.string(), z.object({ id: z.string().optional() })]))
      .optional(),
  })
  .catch({});

/**
 * GET /api/search?q=...&sectionId=optional
 * Discord-style archive search (keywords, filters, reaction sort).
 */
export async function GET(req: NextRequest) {
  const qRaw = req.nextUrl.searchParams.get("q")?.trim() || "";
  const sectionId = req.nextUrl.searchParams.get("sectionId") || undefined;
  const limit = Math.min(
    MAX_RESULTS,
    Math.max(1, Number(req.nextUrl.searchParams.get("limit") || MAX_RESULTS) || MAX_RESULTS)
  );

  if (!qRaw) {
    return NextResponse.json({ results: [], query: parseSearchQuery(""), total: 0 });
  }

  const parsed = parseSearchQuery(qRaw);
  const session = await auth();
  const role =
    // SAFETY: the session role is written by the auth callback from the DB
    // role column, whose values are the AppRole enum; the cast only bridges
    // next-auth's string-typed session field.
    (session?.user?.role as AppRole | null | undefined) ?? null;
  const isAdmin = canAccessAdmin(role);

  // Base WHERE for DB prefilter (keywords use contains; filters refined in pure layer)
  const and: Prisma.MessageWhereInput[] = [];
  if (sectionId) {
    and.push({ sectionId });
  } else {
    and.push({ sectionId: { not: null } });
  }

  if (parsed.from.length === 1 && /^\d{5,}$/.test(parsed.from[0])) {
    and.push({ authorId: parsed.from[0] });
  } else if (parsed.from.length > 0) {
    const ors: Prisma.MessageWhereInput[] = [];
    for (const f of parsed.from) {
      if (/^\d{5,}$/.test(f)) {
        ors.push({ authorId: f });
      } else {
        ors.push({
          OR: [
            { authorUsername: { contains: f, mode: "insensitive" } },
            { authorDisplayName: { contains: f, mode: "insensitive" } },
          ],
        });
      }
    }
    and.push({ OR: ors });
  }

  if (parsed.before) {
    and.push({ createdAt: { lt: parsed.before } });
  }
  if (parsed.after) {
    and.push({ createdAt: { gt: parsed.after } });
  }
  if (parsed.during) {
    const start = new Date(
      parsed.during.getFullYear(),
      parsed.during.getMonth(),
      parsed.during.getDate()
    );
    const end = new Date(
      parsed.during.getFullYear(),
      parsed.during.getMonth(),
      parsed.during.getDate(),
      23,
      59,
      59,
      999
    );
    and.push({ createdAt: { gte: start, lte: end } });
  }

  if (parsed.has.includes("embed")) and.push({ hasEmbeds: true });
  if (parsed.has.includes("image") || parsed.has.includes("file") || parsed.has.includes("video") || parsed.has.includes("sound")) {
    and.push({ hasAttachments: true });
  }

  if (parsed.keywords.length > 0) {
    // Each keyword must appear in content OR an attachment filename
    for (const kw of parsed.keywords) {
      and.push({
        OR: [
          { content: { contains: kw, mode: "insensitive" } },
          {
            attachments: {
              some: { filename: { contains: kw, mode: "insensitive" } },
            },
          },
        ],
      });
    }
  }

  if (parsed.in.length > 0) {
    const channelOrs: Prisma.MessageWhereInput[] = [];
    for (const ch of parsed.in) {
      if (/^\d{5,}$/.test(ch)) {
        channelOrs.push({ channelId: ch });
      } else {
        channelOrs.push({
          channel: { name: { contains: ch, mode: "insensitive" } },
        });
      }
    }
    and.push({ OR: channelOrs });
  }

  // Hide hidden messages for non-admins
  if (!isAdmin) {
    and.push({
      NOT: {
        id: {
          in: await hiddenMessageIds(),
        },
      },
    });
  }

  const rows = await prisma.message.findMany({
    where: { AND: and },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MAX_SCAN,
    include: {
      attachments: {
        select: {
          filename: true,
          contentType: true,
          isImage: true,
          size: true,
        },
      },
      channel: {
        select: { id: true, name: true, guildId: true },
      },
      section: { select: { id: true, name: true, chapterId: true } },
      reactions: {
        select: { emojiKey: true, emojiName: true },
      },
    },
  });

  // Content overrides (admin edits)
  const overrides = await prisma.messageContentOverride.findMany({
    where: {
      messageId: { in: rows.map((r) => r.id) },
      deletedAt: null,
    },
  });
  const overrideMap = new Map(overrides.map((o) => [o.messageId, o]));

  // Character presets: CharacterSplit (message range) wins over SpeakerOverride
  const authorIds = [...new Set(rows.map((r) => r.authorId))];
  const sectionIds = [
    ...new Set(
      rows.map((r) => r.sectionId).filter((id): id is string => Boolean(id))
    ),
  ];

  // Campaign (chapter) of each result's section, for campaign-scoped overrides
  const sectionChapterId = new Map<string, string | null>();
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

  const searchable: (SearchableMessage & {
    sectionId: string | null;
    sectionName: string | null;
    guildId: string | null;
    contentOverride?: string | null;
  })[] = rows.map((m) => {
    const ov = overrideMap.get(m.id);
    const content =
      ov?.content != null ? ov.content : m.content;
    const atts = m.attachments;
    const hasImage = atts.some((a) => a.isImage);
    const hasVideo = atts.some((a) =>
      (a.contentType || "").startsWith("video/")
    );
    const hasSound = atts.some((a) =>
      (a.contentType || "").startsWith("audio/")
    );
    const hasFile = atts.length > 0;
    const hasLink = /https?:\/\//i.test(content);
    const raw = rawSnapshotSchema.parse(m.raw);
    const hasSticker = Array.isArray(raw?.stickers) && (raw?.stickers?.length ?? 0) > 0;
    const hasPoll = Boolean(raw?.poll);

    const reactionCounts: Record<string, number> = {};
    for (const r of m.reactions) {
      reactionCounts[r.emojiKey] = (reactionCounts[r.emojiKey] || 0) + 1;
      if (r.emojiName) {
        reactionCounts[r.emojiName] = (reactionCounts[r.emojiName] || 0) + 1;
      }
    }

    const preset = resolveMessageCharacterPreset({
      messageId: m.id,
      authorId: m.authorId,
      sectionId: m.sectionId,
      chapterId: m.sectionId
        ? (sectionChapterId.get(m.sectionId) ?? null)
        : null,
      splits,
      speakers,
    });

    // Mentions from raw (legacy archives stored bare snowflake strings or {id} objects)
    const mentionUserIds: string[] = [];
    const rawObj = rawSnapshotSchema.parse(m.raw);
    if (Array.isArray(rawObj?.mentions)) {
      for (const u of rawObj.mentions) {
        const id = u instanceof Object ? u.id : u;
        if (id) mentionUserIds.push(id);
      }
    }
    const mentionRe = /<@!?(\d+)>/g;
    let mm: RegExpExecArray | null;
    while ((mm = mentionRe.exec(content)) !== null) {
      mentionUserIds.push(mm[1]);
    }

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
      hasLink,
      hasImage,
      hasVideo,
      hasSound,
      hasFile,
      hasSticker,
      hasPoll,
      attachmentFilenames: atts.map((a) => a.filename),
      mentionUserIds: [...new Set(mentionUserIds)],
      reactionCounts,
      characterPresetId: preset?.characterPresetId ?? null,
      characterPresetName: preset?.characterPresetName ?? null,
      sectionId: m.sectionId,
      sectionName: m.section?.name ?? null,
      guildId: m.channel?.guildId ?? null,
      contentOverride: ov?.content ?? null,
    };
  });

  const filtered = filterAndSortMessages(searchable, parsed).slice(0, limit);

  // First-party analytics: record the search (query, section filter, exact
  // result count, signed-in user). Best-effort — never fails the request.
  await recordSearchEvent({
    query: qRaw,
    sectionId: sectionId ?? null,
    resultCount: filtered.length,
    userId: session?.user?.discordId ?? null,
    referer: req.headers.get("referer"),
  });

  return NextResponse.json({
    results: filtered.map((m) => ({
      id: m.id,
      content: m.content.slice(0, 280),
      createdAt:
        m.createdAt instanceof Date
          ? m.createdAt.toISOString()
          : m.createdAt,
      authorId: m.authorId,
      authorName: m.authorName || m.authorDisplayName || m.authorUsername,
      channelId: m.channelId,
      channelName: m.channelName,
      sectionId: m.sectionId,
      sectionName: m.sectionName,
      guildId: m.guildId,
      attachmentFilenames: m.attachmentFilenames,
      reactionScore: parsed.sortReaction
        ? m.reactionCounts?.[parsed.sortReaction] ??
          Object.entries(m.reactionCounts || {}).find(([k]) =>
            k.toLowerCase().includes((parsed.sortReaction || "").toLowerCase())
          )?.[1] ??
          0
        : undefined,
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
      sortReaction: parsed.sortReaction,
    },
    total: filtered.length,
  });
}

async function hiddenMessageIds(): Promise<string[]> {
  const rows = await prisma.messageContentOverride.findMany({
    where: { hidden: true, deletedAt: null },
    select: { messageId: true },
    take: 50_000,
  });
  return rows.map((r) => r.messageId);
}
