import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";
import { collectEmojiIds } from "@/lib/discordMarkdown";
import { loadAttachmentDerivatives } from "@/lib/imageDerivatives";
import { isHiddenFromViewer } from "@/lib/messageVisibility";
import type { SessionRole } from "@/lib/roles";
import {
  loadRemoteImageMap,
  rewriteEmbedImageUrls,
} from "@/lib/remoteImages";
import {
  buildSpeakerMap,
  findSplitForMessage,
  loadOverlayForSection,
  loadOverlaysForSections,
  type CharacterSplitView,
  type SectionOverlay,
} from "@/lib/overlay";
import {
  parseInteraction,
  resolveInteractionDisplayName,
} from "@/lib/interaction";

export interface MessageAttachmentDto {
  id: string;
  /** The original object: what the lightbox and any download use. */
  url: string;
  /**
   * What the reader's grid paints: a reader-sized copy when one exists, else
   * the original. Always an image (an animated image falls back to its poster
   * frame here) so it stays usable in an `<img>`.
   */
  displayUrl: string;
  filename: string;
  contentType: string | null;
  isImage: boolean;
  isSpoiler: boolean;
  width: number | null;
  height: number | null;
  contentHash: string | null;
  size: number;
  discordUrl: string;
  /**
   * Looping MP4 standing in for an animated image (a GIF played like a GIF:
   * muted, looping, no controls). Null for still images and for real videos.
   */
  videoUrl?: string | null;
  /** First frame of `videoUrl`, painted until it plays. */
  posterUrl?: string | null;
}

export interface ReplyPreviewDto {
  id: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
  /** The parent is hidden from this viewer: no author or content is sent. */
  hidden?: true;
}

/** What a viewer who may not see the hidden parent of a reply receives. */
export function hiddenReplyPreview(id: string): ReplyPreviewDto {
  return { id, authorName: "", authorAvatar: null, content: "", hidden: true };
}

export interface MentionNames {
  users: Record<string, string>;
  roles: Record<string, string>;
  channels: Record<string, string>;
}

export interface MessageDto {
  id: string;
  content: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  authorAvatar: string;
  authorBot: boolean;
  type: number;
  flags: number;
  hasEmbeds: boolean;
  replyToId: string | null;
  replyTo: ReplyPreviewDto | null;
  attachments: MessageAttachmentDto[];
  raw: unknown;
  emojiUrls: Record<string, string>;
  mentionNames: MentionNames;
  /** Grouping key after character splits (defaults to user:{authorId}). */
  effectiveAuthorKey: string;
  /** True when speaker override or character split applies. */
  isEdited: boolean;
  /**
   * True when a character is speaking: a character split covers the message,
   * or a speaker override renames the author. An avatar-only override is the
   * same person with a different picture, so it does not count.
   */
  authorIsCharacter: boolean;
  /** The person behind the character's name, when a character is speaking. */
  characterPlayedBy: string | null;
  /** Note on the preset the character was applied from, when there is one. */
  characterNote: string | null;
  splitId?: string | null;
  overlayVersion?: number;
  /** Source Discord channel (for cross-channel labels in combined sections). */
  channelId: string;
  channelName: string | null;
  guildId: string | null;
  /** Admin overlay: message hidden from non-admins */
  isHidden?: boolean;
  /** Admin overlay: content was overridden */
  hasContentOverride?: boolean;
  /** Slash-command usage line, with character/display name resolved. */
  interaction?: { userName: string; command: string } | null;
}

// Raw Discord mention payloads. Legacy extracts stored bare snowflake strings;
// we normalize them to `{ id }` at parse time so callers never branch on `typeof`.
const rawUserMentionSchema = z.object({
  id: z.string(),
  username: z.string().optional(),
  globalName: z.string().nullable().optional(),
  nickname: z.string().nullable().optional(),
});
type RawUserMention = z.infer<typeof rawUserMentionSchema>;

const rawRoleMentionSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
});
type RawRoleMention = z.infer<typeof rawRoleMentionSchema>;

const rawChannelMentionSchema = z.object({
  id: z.string(),
  name: z.string().nullable().optional(),
});
type RawChannelMention = z.infer<typeof rawChannelMentionSchema>;

const rawMentionsSchema = z.object({
  users: z
    .array(
      z.union([
        z.string().transform((id): RawUserMention => ({ id })),
        rawUserMentionSchema,
      ])
    )
    .optional(),
  roles: z
    .array(
      z.union([
        z.string().transform((id): RawRoleMention => ({ id })),
        rawRoleMentionSchema,
      ])
    )
    .optional(),
  channels: z
    .array(
      z.union([
        z.string().transform((id): RawChannelMention => ({ id })),
        rawChannelMentionSchema,
      ])
    )
    .optional(),
});

/** Mentions as supplied by callers (legacy string ids still allowed). */
type RawMentions = z.input<typeof rawMentionsSchema>;
/** Mentions after normalization (string ids collapsed to `{ id }`). */
type NormalizedMentions = z.infer<typeof rawMentionsSchema>;

const rawEmbedSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  fields: z
    .array(z.object({ name: z.string().optional(), value: z.string().optional() }))
    .optional(),
});

/** Lenient parse of a stored Discord message `raw` JSON blob. */
const rawMessageSchema = z
  .object({
    author: z.object({ bot: z.boolean().optional() }).optional(),
    mentions: rawMentionsSchema.optional(),
    embeds: z.array(rawEmbedSchema).optional(),
  })
  .catch(() => ({}));
type RawMessage = z.infer<typeof rawMessageSchema>;

const EMPTY_RAW: RawMessage = {};

type AuthorNameCache = Map<
  string,
  { displayName: string | null; username: string }
>;

type DbMessage = {
  id: string;
  content: string;
  createdAt: Date;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  type: number;
  flags: number;
  hasEmbeds: boolean;
  replyToId: string | null;
  raw: unknown;
  channelId: string;
  /** Session this message was saved into; null = not readable in the reader. */
  sectionId?: string | null;
  attachments: {
    id: string;
    discordUrl: string;
    filename: string;
    contentType: string | null;
    size: number;
    width: number | null;
    height: number | null;
    storageKey: string | null;
    contentHash: string | null;
    isImage: boolean;
    isSpoiler: boolean;
  }[];
  channel?: {
    id: string;
    name: string;
    guildId: string;
  } | null;
};

/**
 * Dedupe image attachments within a message (legacy buggy extracts).
 */
export function dedupeAttachments(
  attachments: MessageAttachmentDto[]
): MessageAttachmentDto[] {
  const seen = new Set<string>();
  const out: MessageAttachmentDto[] = [];

  for (const att of attachments) {
    let key: string;
    if (att.contentHash) {
      key = `h:${att.contentHash}`;
    } else if (att.isImage && att.width && att.height) {
      key = `d:${att.size}:${att.width}:${att.height}`;
    } else {
      // Normalize filename: strip uuid prefixes / path variants
      const base = att.filename.replace(/^[0-9a-f-]{36}/i, "").toLowerCase();
      key = `f:${att.size}:${base}:${att.discordUrl.split("?")[0]}`;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(att);
  }
  return out;
}

/**
 * The only `raw` fields the reader's client reads: embeds, stickers, forward
 * snapshots and the two interaction fields. Everything else in a Discord
 * snapshot is 60-80% of the bytes and never looked at — the page already
 * carries the author, content and attachments it needs.
 *
 * Dropping the rest halves a page of JSON (measured: 68.9 KB → 40.8 KB) and
 * keeps every call site (`embedsFromRaw`, `stickersFromRaw`,
 * `messageSnapshots`, `interactionInfo`) working unchanged.
 */
const CLIENT_RAW_KEYS = [
  "embeds",
  "stickers",
  "messageSnapshots",
  "interaction",
  "interactionMetadata",
] as const;

export function projectRawForClient(
  raw: unknown,
  remoteImages?: Map<string, string>
): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of CLIENT_RAW_KEYS) {
    if (source[key] !== undefined) out[key] = source[key];
  }
  if (remoteImages && remoteImages.size > 0 && out.embeds !== undefined) {
    out.embeds = rewriteEmbedImageUrls(out.embeds, remoteImages);
  }
  return out;
}

function isBotFromRaw(raw: RawMessage): boolean {
  return Boolean(raw.author?.bot);
}

function getRawMentions(raw: RawMessage): NormalizedMentions | null {
  return raw.mentions ?? null;
}

export interface MentionIds {
  userIds: string[];
  channelIds: string[];
  roleIds: string[];
}

/** Collect user/channel/role snowflakes from Discord content tokens. */
export function collectMentionIdsFromText(text: string): MentionIds {
  const userIds: string[] = [];
  const channelIds: string[] = [];
  const roleIds: string[] = [];
  if (!text) return { userIds, channelIds, roleIds };

  for (const m of text.matchAll(/<@!?(\d+)>/g)) userIds.push(m[1]);
  for (const m of text.matchAll(/<#(\d+)>/g)) channelIds.push(m[1]);
  for (const m of text.matchAll(/<@&(\d+)>/g)) roleIds.push(m[1]);
  return { userIds, channelIds, roleIds };
}

function textsFromRaw(raw: RawMessage): string[] {
  const out: string[] = [];
  for (const e of raw.embeds ?? []) {
    if (e.title) out.push(e.title);
    if (e.description) out.push(e.description);
    for (const f of e.fields ?? []) {
      if (f.name) out.push(f.name);
      if (f.value) out.push(f.value);
    }
  }
  return out;
}

/**
 * Resolve a single user mention display name (Discord-style priority).
 * Never returns a bare snowflake — falls back to "user".
 */
export function resolveUserMentionName(opts: {
  overrideNickname?: string | null;
  rawNickname?: string | null;
  rawGlobalName?: string | null;
  rawUsername?: string | null;
  authorDisplayName?: string | null;
  authorUsername?: string | null;
}): string {
  return (
    opts.overrideNickname ||
    opts.rawNickname ||
    opts.rawGlobalName ||
    opts.authorDisplayName ||
    opts.rawUsername ||
    opts.authorUsername ||
    "user"
  );
}

/**
 * Resolve a channel mention display name.
 * Never returns a bare snowflake — falls back to "channel".
 */
export function resolveChannelMentionName(opts: {
  dbName?: string | null;
  rawName?: string | null;
}): string {
  return opts.dbName || opts.rawName || "channel";
}

/**
 * Pure merge of mention name sources (for unit tests + mapMessagesToDto).
 *
 * Priority (users): override nick → raw nick → raw globalName → archive author
 * display → raw/username → "user"
 * Priority (channels): Channel table → raw name → "channel"
 */
export function buildMentionNameMaps(input: {
  userIds: Iterable<string>;
  channelIds: Iterable<string>;
  roleIds?: Iterable<string>;
  overrideMap: Map<string, { nickname: string | null; avatarKey?: string | null }>;
  authorCache: AuthorNameCache;
  channelDbNames: Map<string, string>;
  rawMentionsList: (RawMentions | null | undefined)[];
}): MentionNames {
  const users: Record<string, string> = {};
  const roles: Record<string, string> = {};
  const channels: Record<string, string> = {};

  // Index raw mention payloads by id
  const rawUsers = new Map<
    string,
    {
      nickname?: string | null;
      globalName?: string | null;
      username?: string;
    }
  >();
  const rawChannels = new Map<string, string | null>();
  const rawRoles = new Map<string, string | null>();

  for (const mentions of input.rawMentionsList) {
    if (!mentions) continue;
    const norm = rawMentionsSchema.parse(mentions);
    for (const u of norm.users ?? []) {
      const prev = rawUsers.get(u.id);
      rawUsers.set(u.id, {
        nickname: u.nickname ?? prev?.nickname ?? null,
        globalName: u.globalName ?? prev?.globalName ?? null,
        username: u.username ?? prev?.username,
      });
    }
    for (const c of norm.channels ?? []) {
      if (c.name) rawChannels.set(c.id, c.name);
      else if (!rawChannels.has(c.id)) rawChannels.set(c.id, null);
    }
    for (const r of norm.roles ?? []) {
      if (r.name) rawRoles.set(r.id, r.name);
      else if (!rawRoles.has(r.id)) rawRoles.set(r.id, null);
    }
  }

  const allUserIds = new Set<string>([
    ...input.userIds,
    ...rawUsers.keys(),
  ]);
  for (const id of allUserIds) {
    const ov = input.overrideMap.get(id);
    const raw = rawUsers.get(id);
    const author = input.authorCache.get(id);
    users[id] = resolveUserMentionName({
      overrideNickname: ov?.nickname,
      rawNickname: raw?.nickname,
      rawGlobalName: raw?.globalName,
      rawUsername: raw?.username,
      authorDisplayName: author?.displayName,
      authorUsername: author?.username,
    });
  }

  const allChannelIds = new Set<string>([
    ...input.channelIds,
    ...rawChannels.keys(),
    ...input.channelDbNames.keys(),
  ]);
  for (const id of allChannelIds) {
    channels[id] = resolveChannelMentionName({
      dbName: input.channelDbNames.get(id),
      rawName: rawChannels.get(id),
    });
  }

  const allRoleIds = new Set<string>([
    ...(input.roleIds || []),
    ...rawRoles.keys(),
  ]);
  for (const id of allRoleIds) {
    roles[id] = rawRoles.get(id) || "role";
  }

  return { users, roles, channels };
}

async function loadAuthorNameCache(
  userIds: string[]
): Promise<AuthorNameCache> {
  const map: AuthorNameCache = new Map();
  if (userIds.length === 0) return map;

  const rows = await prisma.$queryRaw<
    {
      authorId: string;
      authorDisplayName: string | null;
      authorUsername: string;
    }[]
  >`
    SELECT DISTINCT ON ("authorId")
      "authorId",
      "authorDisplayName",
      "authorUsername"
    FROM "Message"
    WHERE "authorId" IN (${Prisma.join(userIds)})
    ORDER BY "authorId", "createdAt" DESC
  `;

  for (const r of rows) {
    map.set(r.authorId, {
      displayName: r.authorDisplayName,
      username: r.authorUsername,
    });
  }
  return map;
}

async function loadChannelNameCache(
  channelIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (channelIds.length === 0) return map;
  const rows = await prisma.channel.findMany({
    where: { id: { in: channelIds } },
    select: { id: true, name: true },
  });
  for (const r of rows) {
    if (r.name) map.set(r.id, r.name);
  }
  return map;
}

/** userId → public MinIO URL for the cached avatar (per-user AvatarCache). */
export async function loadAvatarCacheMap(
  userIds: string[]
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return map;
  const rows = await prisma.avatarCache.findMany({
    where: { userId: { in: ids }, storageKey: { not: null } },
    select: { userId: true, storageKey: true },
  });
  for (const r of rows) {
    const url = getMinioUrl(r.storageKey, "avatars");
    if (url) map.set(r.userId, url);
  }
  return map;
}

/** presetId → note, for the characters in play on one page. */
async function loadPresetNoteMap(presetIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = [...new Set(presetIds.filter(Boolean))];
  if (ids.length === 0) return map;
  const rows = await prisma.characterPreset.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, note: true },
  });
  for (const r of rows) {
    if (r.note) map.set(r.id, r.note);
  }
  return map;
}

export async function resolveEmojiUrls(contents: string[]): Promise<Record<string, string>> {
  const ids = new Set<string>();
  for (const c of contents) {
    for (const id of collectEmojiIds(c)) ids.add(id);
  }
  if (ids.size === 0) return {};

  const cached = await prisma.emojiCache.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, storageKey: true, animated: true },
  });
  const map: Record<string, string> = {};
  for (const e of cached) {
    const minio = getMinioUrl(e.storageKey, "attachments");
    if (minio) map[e.id] = minio;
  }
  return map;
}

export async function loadReplyPreviews(
  replyToIds: (string | null | undefined)[],
  overrideMap: Map<string, { nickname: string | null; avatarKey: string | null }>,
  role: SessionRole
): Promise<Map<string, ReplyPreviewDto>> {
  const ids = [...new Set(replyToIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();

  const parents = await prisma.message.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      content: true,
      authorId: true,
      authorUsername: true,
      authorDisplayName: true,
      authorAvatarUrl: true,
      contentOverride: { select: { hidden: true, deletedAt: true } },
    },
  });

  const map = new Map<string, ReplyPreviewDto>();
  const visibleParents = parents.filter((p) => {
    if (!isHiddenFromViewer(role, p.contentOverride)) return true;
    map.set(p.id, hiddenReplyPreview(p.id));
    return false;
  });
  const avatarCacheMap = await loadAvatarCacheMap(
    visibleParents.map((p) => p.authorId)
  );
  for (const p of visibleParents) {
    const ov = overrideMap.get(p.authorId);
    map.set(p.id, {
      id: p.id,
      authorName: ov?.nickname || p.authorDisplayName || p.authorUsername,
      authorAvatar:
        getMinioUrl(ov?.avatarKey, "avatars") ||
        avatarCacheMap.get(p.authorId) ||
        p.authorAvatarUrl ||
        null,
      content: p.content || "",
    });
  }
  return map;
}

/** A display override resolved for one (section, author) pair. */
export type AuthorOverride = {
  nickname: string | null;
  avatarKey: string | null;
  /** Preset the override came from, when it was applied from one. */
  presetId?: string | null;
  version?: number;
};

/** Per-message override lookup: `(sectionId, authorId) → override`. */
export type OverrideLookup = (
  sectionId: string | null,
  authorId: string
) => AuthorOverride | undefined;

/** Per-message override lookup plus a page-wide flat view for mentions. */
export type OverrideResolver = {
  /** Resolve an author's override inside one section. */
  for: OverrideLookup;
  /**
   * Flat userId → override view across every section in the set (later
   * sections win). Only for page-wide lookups that do not depend on the
   * section, such as preset notes. Never use it for a name: names resolve per
   * section through `for`.
   */
  flat: Map<string, AuthorOverride>;
};

/**
 * Load display overrides for MANY sections at once: SpeakerOverride (overlay)
 * wins, then legacy UserOverride, and within each class a section row wins over
 * a global one.
 *
 * The lookup is section-aware rather than one flat map because search results
 * span sessions: the same person can speak under different names in two
 * different sections, and each message must resolve in its own.
 */
export async function loadOverrideLookup(
  authorIds: string[],
  sectionIds: string[]
): Promise<OverrideResolver> {
  const ids = [...new Set(sectionIds.filter(Boolean))];
  const flat = new Map<string, AuthorOverride>();
  if (authorIds.length === 0 || ids.length === 0) return { for: () => undefined, flat };

  // Legacy UserOverride (lowest priority), kept per section so a section row
  // only applies inside its own section.
  const legacy = await prisma.userOverride.findMany({
    where: {
      discordUserId: { in: authorIds },
      OR: [{ sectionId: { in: ids } }, { sectionId: null }],
    },
  });
  const legacyBySection = new Map<string, AuthorOverride>();
  const legacyGlobal = new Map<string, AuthorOverride>();
  for (const o of legacy) {
    const value: AuthorOverride = { nickname: o.nickname, avatarKey: o.avatarKey };
    if (o.sectionId) legacyBySection.set(`${o.sectionId}|${o.discordUserId}`, value);
    else legacyGlobal.set(o.discordUserId, value);
  }
  for (const [userId, value] of legacyGlobal) flat.set(userId, value);
  for (const [key, value] of legacyBySection) flat.set(key.split("|")[1], value);

  // Overlay SpeakerOverride wins. The per-section maps already fold in the
  // global and campaign scopes (buildSpeakerMap), so a section only needs its
  // own lookup; the global map covers the rare message with no section.
  const speakerBySection = new Map<string, Map<string, AuthorOverride>>();
  const globalSpeakers = new Map<string, AuthorOverride>();
  try {
    const overlays = await loadOverlayMap(ids);
    for (const [sectionId, overlay] of overlays) {
      const speakers = buildSpeakerMap(overlay);
      const row = new Map<string, AuthorOverride>();
      for (const [userId, s] of speakers) {
        const value: AuthorOverride = {
          nickname: s.nickname,
          avatarKey: s.avatarKey,
          presetId: s.characterPresetId,
          version: s.version,
        };
        row.set(userId, value);
        flat.set(userId, value);
        if (s.sectionId == null && s.chapterId == null) globalSpeakers.set(userId, value);
      }
      speakerBySection.set(sectionId, row);
    }
  } catch {
    // Overlay tables may not exist yet during migration; keep legacy only
  }

  return {
    flat,
    for: (sectionId, authorId) => {
      const section = sectionId ? speakerBySection.get(sectionId)?.get(authorId) : undefined;
      if (section) return section;
      const global = globalSpeakers.get(authorId);
      if (global) return global;
      return (
        (sectionId ? legacyBySection.get(`${sectionId}|${authorId}`) : undefined) ??
        legacyGlobal.get(authorId)
      );
    },
  };
}

/**
 * Overlays for a section set. One section goes through the cached single-section
 * path (the reader's hot path stays two queries); many sections take the batched
 * loader, which is what archive search needs.
 */
export async function loadOverlayMap(
  sectionIds: string[]
): Promise<Map<string, SectionOverlay>> {
  const ids = [...new Set(sectionIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  if (ids.length === 1) {
    return new Map([[ids[0], await loadOverlayForSection(ids[0])]]);
  }
  return loadOverlaysForSections(ids);
}

/**
 * Map a reader page: every message belongs to `sectionId`.
 *
 * Kept as the reader's entry point (signature unchanged) — `(reader)/section/[id]`,
 * `/api/sections/[id]/messages` and the editor all call it.
 */
export async function mapMessagesToDto(
  messages: DbMessage[],
  sectionId: string,
  role: SessionRole
): Promise<MessageDto[]> {
  return buildMessageDtos(messages, [sectionId], role);
}

/**
 * Map messages from ANY sessions in one pass — archive search results.
 *
 * Rows with no section are dropped: they cannot be opened in the reader, so a
 * result row for one would be a dead end.
 */
export async function mapMessagesToDtoMultiSection(
  messages: DbMessage[],
  role: SessionRole
): Promise<MessageDto[]> {
  return buildMessageDtos(
    messages.filter((m) => Boolean(m.sectionId)),
    [],
    role
  );
}

/**
 * `role` is the viewer's: callers pass the same role they filtered `messages`
 * with, and it decides whether a hidden reply parent may be previewed.
 */
async function buildMessageDtos(
  messages: DbMessage[],
  sectionIds: string[],
  role: SessionRole
): Promise<MessageDto[]> {
  // Overlays are resolved per section, so the section set is the union of what
  // the caller named and what the rows actually reference.
  const sections = [
    ...new Set([
      ...sectionIds.filter(Boolean),
      ...messages
        .map((m) => m.sectionId)
        .filter((id): id is string => Boolean(id)),
    ]),
  ];

  const authorIds = [...new Set(messages.map((m) => m.authorId))];
  const parentIds = messages
    .map((m) => m.replyToId)
    .filter((id): id is string => Boolean(id));

  // Load reply parents early so we can collect mention ids + authors from them
  type ParentRow = {
    id: string;
    sectionId: string | null;
    content: string;
    authorId: string;
    authorUsername: string;
    authorDisplayName: string | null;
    authorAvatarUrl: string | null;
  };
  let loadedParents: ParentRow[] = [];
  if (parentIds.length) {
    loadedParents = await prisma.message.findMany({
      where: { id: { in: [...new Set(parentIds)] } },
      select: {
        id: true,
        sectionId: true,
        content: true,
        authorId: true,
        authorUsername: true,
        authorDisplayName: true,
        authorAvatarUrl: true,
      },
    });
  }

  // A reply preview shows the parent as its OWN session shows it (character
  // range included), so the parents' sections join the overlay set.
  for (const p of loadedParents) {
    if (p.sectionId && !sections.includes(p.sectionId)) sections.push(p.sectionId);
  }

  // Collect mention snowflakes from content, embeds, reply parents, and raw.mentions
  const userIdSet = new Set<string>();
  const channelIdSet = new Set<string>();
  const roleIdSet = new Set<string>();
  const parsedRaw = new Map<string, RawMessage>();
  for (const m of messages) {
    parsedRaw.set(m.id, rawMessageSchema.parse(m.raw));
  }

  // Mention names are resolved per section: the same person can go by
  // different names in two sessions, and a search page mixes sessions. Each
  // section only gets the ids its own messages (and their reply previews) use.
  type SectionMentions = {
    userIds: Set<string>;
    channelIds: Set<string>;
    roleIds: Set<string>;
    rawMentionsList: (NormalizedMentions | null)[];
    texts: string[];
  };
  const mentionsBySection = new Map<string, SectionMentions>();
  const sectionMentions = (sectionKey: string): SectionMentions => {
    let entry = mentionsBySection.get(sectionKey);
    if (!entry) {
      entry = {
        userIds: new Set(),
        channelIds: new Set(),
        roleIds: new Set(),
        rawMentionsList: [],
        texts: [],
      };
      mentionsBySection.set(sectionKey, entry);
    }
    return entry;
  };

  const ingestText = (text: string, sectionKey: string) => {
    const ids = collectMentionIdsFromText(text);
    const entry = sectionMentions(sectionKey);
    for (const id of ids.userIds) {
      userIdSet.add(id);
      entry.userIds.add(id);
    }
    for (const id of ids.channelIds) {
      channelIdSet.add(id);
      entry.channelIds.add(id);
    }
    for (const id of ids.roleIds) {
      roleIdSet.add(id);
      entry.roleIds.add(id);
    }
  };

  // Content overrides must be ingested before mention/emoji maps so edited
  // text gets the same markdown resolution as archive content.
  const contentOvMap = new Map<
    string,
    { hidden: boolean; content: string | null }
  >();
  const overrideIds = [
    ...messages.map((m) => m.id),
    ...loadedParents.map((p) => p.id),
  ];
  if (overrideIds.length) {
    try {
      const ovs = await prisma.messageContentOverride.findMany({
        where: {
          messageId: { in: overrideIds },
          deletedAt: null,
        },
      });
      for (const o of ovs) {
        contentOvMap.set(o.messageId, {
          hidden: o.hidden,
          content: o.content,
        });
      }
    } catch {
      // table may not exist mid-migration
    }
  }

  // Reply parents are loaded by id, not through `visibleMessageWhere`, so a
  // parent hidden from this viewer is dropped here: nothing of it (text,
  // mentions, author) may reach the DTOs, only a placeholder preview.
  const hiddenParentIds = new Set(
    loadedParents
      .filter((p) => isHiddenFromViewer(role, contentOvMap.get(p.id)))
      .map((p) => p.id)
  );
  const parents = loadedParents.filter((p) => !hiddenParentIds.has(p.id));
  const replyAuthorIds = parents.map((p) => p.authorId);

  // Sections that show a preview of each reply parent: the preview text is
  // rendered with the replying message's mention names.
  const sectionsByParent = new Map<string, Set<string>>();
  for (const m of messages) {
    if (!m.replyToId) continue;
    const set = sectionsByParent.get(m.replyToId) ?? new Set<string>();
    set.add(m.sectionId ?? "");
    sectionsByParent.set(m.replyToId, set);
  }

  for (const m of messages) {
    const sectionKey = m.sectionId ?? "";
    const raw = parsedRaw.get(m.id) ?? EMPTY_RAW;
    const ovContent = contentOvMap.get(m.id)?.content;
    const text = ovContent != null ? ovContent : m.content;
    const entry = sectionMentions(sectionKey);
    ingestText(text, sectionKey);
    entry.texts.push(text);
    for (const t of textsFromRaw(raw)) {
      ingestText(t, sectionKey);
      entry.texts.push(t);
    }
    entry.rawMentionsList.push(getRawMentions(raw));
  }
  for (const p of parents) {
    const ovContent = contentOvMap.get(p.id)?.content;
    const text = ovContent != null ? ovContent : p.content || "";
    for (const sectionKey of sectionsByParent.get(p.id) ?? []) {
      ingestText(text, sectionKey);
    }
  }

  // Overrides for authors, reply authors, and anyone mentioned in content.
  // Section-aware: the same person can be named differently in two sessions, and
  // a search page holds messages from many.
  const overrides = await loadOverrideLookup(
    [...new Set([...authorIds, ...replyAuthorIds, ...userIdSet])],
    sections
  );

  // Character splits per section (the split range is a section-local fact).
  const overlayMap = await loadOverlayMap(sections);
  const splitsBySection = new Map<string, CharacterSplitView[]>();
  const versionBySection = new Map<string, number>();
  for (const [id, overlay] of overlayMap) {
    splitsBySection.set(id, overlay.characterSplits);
    versionBySection.set(id, overlay.sectionVersion);
  }
  const splitsFor = (sectionId: string | null) =>
    (sectionId ? splitsBySection.get(sectionId) : undefined) ?? [];

  // Author display-name cache from Message rows (stand-in for a users table)
  const authorCache = await loadAuthorNameCache([...userIdSet]);
  // Seed with authors on this page / reply parents (covers users with no prior row race)
  for (const m of messages) {
    if (!authorCache.has(m.authorId)) {
      authorCache.set(m.authorId, {
        displayName: m.authorDisplayName,
        username: m.authorUsername,
      });
    }
  }
  for (const p of parents) {
    if (!authorCache.has(p.authorId)) {
      authorCache.set(p.authorId, {
        displayName: p.authorDisplayName,
        username: p.authorUsername,
      });
    }
  }

  const channelDbNames = await loadChannelNameCache([...channelIdSet]);

  // Cached MinIO avatars for page authors + reply parents
  const avatarCacheMap = await loadAvatarCacheMap([
    ...authorIds,
    ...replyAuthorIds,
  ]);

  // Notes for the presets the characters on this page were applied from. The
  // override and split views already carry the link, so this is one query for
  // the whole page rather than one per message.
  const presetNoteMap = await loadPresetNoteMap([
    ...sections.flatMap((id) =>
      (splitsBySection.get(id) ?? []).map((s) => s.characterPresetId ?? "")
    ),
    ...[...overrides.flat.values()].map((o) => o.presetId ?? ""),
  ]);

  // One mention-name map per section, each resolved against that section's own
  // overrides. Messages of a section share the same object.
  const mentionNamesBySection = new Map<string, MentionNames>();
  for (const [sectionKey, entry] of mentionsBySection) {
    const overrideMap = new Map<string, AuthorOverride>();
    for (const id of entry.userIds) {
      const ov = overrides.for(sectionKey || null, id);
      if (ov) overrideMap.set(id, ov);
    }
    for (const mentions of entry.rawMentionsList) {
      for (const u of mentions?.users ?? []) {
        const ov = overrides.for(sectionKey || null, u.id);
        if (ov) overrideMap.set(u.id, ov);
      }
    }
    const sectionChannelNames = new Map<string, string>();
    for (const id of entry.channelIds) {
      const name = channelDbNames.get(id);
      if (name != null) sectionChannelNames.set(id, name);
    }
    mentionNamesBySection.set(
      sectionKey,
      buildMentionNameMaps({
        userIds: entry.userIds,
        channelIds: entry.channelIds,
        roleIds: entry.roleIds,
        overrideMap,
        authorCache,
        channelDbNames: sectionChannelNames,
        rawMentionsList: entry.rawMentionsList,
      })
    );
  }
  const EMPTY_MENTIONS: MentionNames = { users: {}, roles: {}, channels: {} };

  // Reply previews with author overrides (and content overrides so edited
  // reply parents show the same text the reader would). The preview names the
  // parent the way the parent's OWN session shows it: a character range there
  // wins over a speaker override, like it does on the parent message itself.
  // A parent with no session falls back to the replying message's session.
  const fullReplyMap = new Map<string, ReplyPreviewDto>();
  const replyByParent = new Map<string, ReplyPreviewDto>();
  for (const p of parents) {
    const ovContent = contentOvMap.get(p.id)?.content;
    const content = ovContent != null ? ovContent : p.content || "";
    for (const sectionKey of sectionsByParent.get(p.id) ?? new Set([""])) {
      const nameSection = p.sectionId ?? (sectionKey || null);
      const ov = overrides.for(nameSection, p.authorId);
      const split = findSplitForMessage(splitsFor(nameSection), p.authorId, p.id);
      const fallbackAvatar =
        getMinioUrl(ov?.avatarKey, "avatars") ||
        avatarCacheMap.get(p.authorId) ||
        p.authorAvatarUrl ||
        null;
      const preview: ReplyPreviewDto = {
        id: p.id,
        authorName:
          split?.nickname || ov?.nickname || p.authorDisplayName || p.authorUsername,
        authorAvatar: split
          ? split.avatarUrl || getMinioUrl(split.avatarKey, "avatars") || fallbackAvatar
          : fallbackAvatar,
        content,
      };
      fullReplyMap.set(`${sectionKey}|${p.id}`, preview);
      if (!replyByParent.has(p.id)) replyByParent.set(p.id, preview);
    }
  }
  for (const id of hiddenParentIds) {
    replyByParent.set(id, hiddenReplyPreview(id));
  }
  const replyFor = (sectionId: string | null, parentId: string) =>
    fullReplyMap.get(`${sectionId ?? ""}|${parentId}`) ??
    replyByParent.get(parentId) ??
    null;

  const emojiUrls = await resolveEmojiUrls(
    messages.map((m) => contentOvMap.get(m.id)?.content ?? m.content)
  );

  // Also collect emoji from embed descriptions in raw
  const extraContents: string[] = [];
  for (const m of messages) {
    extraContents.push(...textsFromRaw(parsedRaw.get(m.id) ?? EMPTY_RAW));
  }
  if (extraContents.length) {
    Object.assign(emojiUrls, await resolveEmojiUrls(extraContents));
  }

  // Each section gets the emoji its own messages use, like its mention names.
  const emojiUrlsBySection = new Map<string, Record<string, string>>();
  for (const [sectionKey, entry] of mentionsBySection) {
    const subset: Record<string, string> = {};
    for (const text of entry.texts) {
      for (const id of collectEmojiIds(text)) {
        if (emojiUrls[id]) subset[id] = emojiUrls[id];
      }
    }
    emojiUrlsBySection.set(sectionKey, subset);
  }

  // Channel metadata when not already joined
  const channelCache = new Map<
    string,
    { name: string; guildId: string }
  >();
  for (const m of messages) {
    if (m.channel) {
      channelCache.set(m.channelId, {
        name: m.channel.name,
        guildId: m.channel.guildId,
      });
    }
  }
  const missingChannelIds = [
    ...new Set(
      messages
        .filter((m) => !channelCache.has(m.channelId))
        .map((m) => m.channelId)
    ),
  ];
  if (missingChannelIds.length) {
    const chans = await prisma.channel.findMany({
      where: { id: { in: missingChannelIds } },
      select: { id: true, name: true, guildId: true },
    });
    for (const c of chans) {
      channelCache.set(c.id, { name: c.name, guildId: c.guildId });
    }
  }

  const interactionByMessage = new Map<
    string,
    NonNullable<ReturnType<typeof parseInteraction>>
  >();
  const historyPairs: { userId: string; at: Date }[] = [];
  for (const m of messages) {
    const parsed = parseInteraction(parsedRaw.get(m.id) ?? m.raw);
    if (!parsed) continue;
    interactionByMessage.set(m.id, parsed);
    if (parsed.userId) historyPairs.push({ userId: parsed.userId, at: m.createdAt });
  }

  // One lookup for every attachment on the page: thumbnails and the looping
  // videos that stand in for animated images. A missing entry means the reader
  // serves the original object.
  const derivativeMap = await loadAttachmentDerivatives(
    messages.flatMap((m) => m.attachments.map((a) => a.id))
  );

  // Linked images (a pasted URL, or an embed card's picture) are served from the
  // archive's own copy when one was kept; a dead URL without a copy keeps its
  // original value and renders as it does today.
  const remoteImageMap = await loadRemoteImageMap(messages.map((m) => m.raw));

  const historyNameByKey = new Map<string, string | null>();
  await Promise.all(
    historyPairs.map(async (p) => {
      const key = `${p.userId}@${p.at.toISOString()}`;
      if (historyNameByKey.has(key)) return;
      const onPage = messages
        .filter((row) => row.authorId === p.userId && row.createdAt <= p.at)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      if (onPage) {
        historyNameByKey.set(
          key,
          onPage.authorDisplayName || onPage.authorUsername
        );
        return;
      }
      const row = await prisma.message.findFirst({
        where: { authorId: p.userId, createdAt: { lte: p.at } },
        orderBy: { createdAt: "desc" },
        select: { authorDisplayName: true, authorUsername: true },
      });
      historyNameByKey.set(
        key,
        row?.authorDisplayName || row?.authorUsername || null
      );
    })
  );

  return messages.map((m) => {
    // Every lookup below is section-local: this message's own session decides
    // who is speaking, which character range applies, and which overlay version
    // the editor must bump.
    const ov = overrides.for(m.sectionId ?? null, m.authorId);
    const splits = splitsFor(m.sectionId ?? null);
    const split = findSplitForMessage(splits, m.authorId, m.id);
    const contentOv = contentOvMap.get(m.id);
    const chan = channelCache.get(m.channelId);

    let authorName = ov?.nickname || m.authorDisplayName || m.authorUsername;
    let avatarUrl =
      getMinioUrl(ov?.avatarKey, "avatars") ||
      avatarCacheMap.get(m.authorId) ||
      m.authorAvatarUrl ||
      `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(m.authorId) % BigInt(5))}.png`;

    let effectiveAuthorKey = `user:${m.authorId}`;
    let isEdited = Boolean(ov?.nickname || ov?.avatarKey);
    let splitId: string | null = null;

    if (split) {
      authorName = split.nickname;
      avatarUrl =
        split.avatarUrl ||
        getMinioUrl(split.avatarKey, "avatars") ||
        avatarUrl;
      effectiveAuthorKey = `split:${split.id}`;
      isEdited = true;
      splitId = split.id;
    }

    // A character is speaking when a split covers the message or an override
    // renames the author. An avatar-only override keeps the person's own name.
    const presetId = split?.characterPresetId ?? ov?.presetId ?? null;
    const authorIsCharacter = Boolean(split || ov?.nickname);

    const parsedIx = interactionByMessage.get(m.id);
    let interaction: { userName: string; command: string } | null = null;
    if (parsedIx) {
      const charSplit = parsedIx.userId
        ? findSplitForMessage(splits, parsedIx.userId, m.id)
        : null;
      const charOv = parsedIx.userId
        ? overrides.for(m.sectionId ?? null, parsedIx.userId)
        : undefined;
      const histKey = parsedIx.userId
        ? `${parsedIx.userId}@${m.createdAt.toISOString()}`
        : "";
      interaction = {
        userName: resolveInteractionDisplayName({
          characterName: charSplit?.nickname || charOv?.nickname,
          historyDisplayName: historyNameByKey.get(histKey) ?? null,
          globalName: parsedIx.globalName,
          username: parsedIx.username,
        }),
        command: parsedIx.command,
      };
    }

    const attachments = dedupeAttachments(
      m.attachments.map((a) => {
        const originalUrl =
          getMinioUrl(a.storageKey, "attachments") || a.discordUrl;
        const deriv = derivativeMap.get(a.id);
        return {
          id: a.id,
          url: originalUrl,
          // Thumbnail, else the poster frame of the looping video, else the
          // original: whichever exists, an <img> can paint it.
          displayUrl:
            deriv?.thumbUrl || deriv?.posterUrl || originalUrl,
          filename: a.filename,
          contentType: a.contentType,
          isImage: a.isImage,
          isSpoiler: a.isSpoiler,
          width: a.width,
          height: a.height,
          contentHash: a.contentHash ?? null,
          size: a.size,
          discordUrl: a.discordUrl,
          videoUrl: deriv?.videoUrl ?? null,
          posterUrl: deriv?.posterUrl ?? null,
        };
      })
    );

    const content =
      contentOv?.content != null ? contentOv.content : m.content;

    return {
      id: m.id,
      content,
      createdAt: m.createdAt.toISOString(),
      authorId: m.authorId,
      authorName,
      authorAvatar: avatarUrl,
      authorBot: isBotFromRaw(parsedRaw.get(m.id) ?? EMPTY_RAW),
      type: m.type,
      flags: m.flags,
      hasEmbeds: m.hasEmbeds,
      replyToId: m.replyToId,
      replyTo: m.replyToId ? replyFor(m.sectionId ?? null, m.replyToId) : null,
      attachments,
      raw: projectRawForClient(m.raw, remoteImageMap),
      emojiUrls: emojiUrlsBySection.get(m.sectionId ?? "") ?? {},
      mentionNames: mentionNamesBySection.get(m.sectionId ?? "") ?? EMPTY_MENTIONS,
      effectiveAuthorKey,
      isEdited,
      authorIsCharacter,
      characterPlayedBy: authorIsCharacter
        ? m.authorDisplayName || m.authorUsername
        : null,
      characterNote: presetId ? presetNoteMap.get(presetId) ?? null : null,
      splitId,
      overlayVersion: versionBySection.get(m.sectionId ?? "") ?? 0,
      channelId: m.channelId,
      channelName: chan?.name ?? null,
      guildId: chan?.guildId ?? null,
      isHidden: contentOv?.hidden ?? false,
      hasContentOverride: contentOv?.content != null,
      interaction,
    };
  });
}

export const MESSAGE_PAGE_SIZE = 50;
