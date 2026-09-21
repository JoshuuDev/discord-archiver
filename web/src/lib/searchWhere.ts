import { Prisma } from "@prisma/client";
import type { ParsedSearchQuery } from "./searchQuery";

/**
 * A speaker override's scope: sectionId set → that section, chapterId set →
 * that campaign, both null → global (mirrors the schema comment).
 */
export type PresetScopeRow = {
  sectionId: string | null;
  chapterId: string | null;
  discordUserId: string;
};

/** Names/ids the API resolved from from:, mentions: and character: tokens. */
export type ResolvedForWhere = {
  /** from: tokens resolved to Discord user ids. */
  authorIds: string[];
  /** mentions: tokens resolved to Discord user ids. */
  mentionIds: string[];
  /** character: presets → split scopes (message range lives in the resolver). */
  presetSplitScopes: { sectionId: string; discordUserId: string }[];
  /** character: presets → speaker override scopes. */
  presetSpeakerScopes: PresetScopeRow[];
  /**
   * Messages with an attachment whose filename matches a keyword. Resolved to
   * ids up front: leaving it as an `attachments: { some: … }` branch inside the
   * keyword OR makes Postgres plan a hashed subplan, and it cannot BitmapOr a
   * subplan — which cost the content trigram index the whole search.
   */
  filenameMatchIds: string[];
};

const insens = (value: string) => ({
  contains: value,
  mode: "insensitive" as const,
});

const isSnowflake = (v: string) => /^\d{5,}$/.test(v);

/** A clause that can never match, used when a filter resolved to nothing. */
const NOTHING: Prisma.MessageWhereInput = { id: { in: [] } };

/**
 * Build the database WHERE for an archive search.
 *
 * Every filter is expressed in SQL on purpose: the previous implementation
 * applied half of them in JS after fetching the newest 2,500 rows, which
 * silently limited those filters to the last month of the archive.
 *
 * The only refinement left for the JS layer is character-preset precedence
 * (split range beats section/campaign/global speaker), because it needs the
 * resolver's snowflake ordering — `presetSplitScopes`/`presetSpeakerScopes`
 * narrow the candidate set, the resolver then applies the exact rule.
 */
export function buildSearchWhere(
  parsed: ParsedSearchQuery,
  resolved: ResolvedForWhere,
  opts: { sectionId?: string | null; isAdmin: boolean }
): Prisma.MessageWhereInput {
  const and: Prisma.MessageWhereInput[] = [];

  // Messages that were never saved into a session cannot be opened in the
  // reader, so they are unreachable from search too.
  and.push(
    opts.sectionId ? { sectionId: opts.sectionId } : { sectionId: { not: null } }
  );

  if (parsed.from.length > 0) {
    and.push({ authorId: { in: resolved.authorIds } });
  }

  // Keywords search message text and attachment filenames. People are searched
  // explicitly with from:, never by free text.
  if (parsed.keywords.length > 0) {
    const filenameIds = resolved.filenameMatchIds;
    for (const kw of parsed.keywords) {
      const branches: Prisma.MessageWhereInput[] = [{ content: insens(kw) }];
      // Only add the second branch when it can match something: a lone content
      // clause keeps the trigram index usable for the common case.
      if (filenameIds.length > 0) branches.push({ id: { in: filenameIds } });
      and.push(branches.length === 1 ? branches[0] : { OR: branches });
    }
  }

  if (parsed.mentions.length > 0) {
    if (resolved.mentionIds.length === 0) {
      and.push(NOTHING);
    } else {
      for (const id of resolved.mentionIds) {
        and.push({
          OR: [
            { content: { contains: `<@${id}>` } },
            { content: { contains: `<@!${id}>` } },
          ],
        });
      }
    }
  }

  if (parsed.before) and.push({ createdAt: { lt: parsed.before } });
  if (parsed.after) and.push({ createdAt: { gt: parsed.after } });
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

  for (const h of parsed.has) {
    switch (h) {
      case "embed":
        and.push({ hasEmbeds: true });
        break;
      case "file":
        and.push({ hasAttachments: true });
        break;
      case "image":
        and.push({ attachments: { some: { isImage: true } } });
        break;
      case "video":
        and.push({
          attachments: { some: { contentType: { startsWith: "video/" } } },
        });
        break;
      case "sound":
        and.push({
          attachments: { some: { contentType: { startsWith: "audio/" } } },
        });
        break;
      case "link":
        and.push({
          OR: [insens("http://"), insens("https://")].map((c) => ({
            content: c,
          })),
        });
        break;
      case "sticker":
        // raw->'stickers'->0 IS NOT NULL → the array is non-empty.
        and.push({ raw: { path: ["stickers", "0"], not: Prisma.DbNull } });
        break;
      case "poll":
        and.push({ raw: { path: ["poll"], not: Prisma.DbNull } });
        break;
    }
  }

  if (parsed.in.length > 0) {
    and.push({
      OR: parsed.in.map((ch) =>
        isSnowflake(ch) ? { channelId: ch } : { channel: { name: insens(ch) } }
      ),
    });
  }

  if (parsed.character.length > 0) {
    const ors: Prisma.MessageWhereInput[] = [];
    for (const s of resolved.presetSplitScopes) {
      ors.push({ sectionId: s.sectionId, authorId: s.discordUserId });
    }
    for (const s of resolved.presetSpeakerScopes) {
      if (s.sectionId) {
        ors.push({ sectionId: s.sectionId, authorId: s.discordUserId });
      } else if (s.chapterId) {
        ors.push({
          authorId: s.discordUserId,
          section: { chapterId: s.chapterId },
        });
      } else {
        ors.push({ authorId: s.discordUserId });
      }
    }
    and.push(ors.length > 0 ? { OR: ors } : NOTHING);
  }

  if (!opts.isAdmin) {
    // Not hidden: no override row at all, or one that is visible (not hidden,
    // or soft-deleted).
    and.push({
      OR: [
        { contentOverride: { is: null } },
        { contentOverride: { is: { hidden: false } } },
        { contentOverride: { is: { deletedAt: { not: null } } } },
      ],
    });
  }

  return { AND: and };
}
