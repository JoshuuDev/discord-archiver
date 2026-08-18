import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";
import { collectEmojiIds } from "@/lib/discordMarkdown";
import {
  buildSpeakerMap,
  findSplitForMessage,
  loadOverlayForSection,
} from "@/lib/overlay";
import {
  parseInteraction,
  resolveInteractionDisplayName,
} from "@/lib/interaction";

export interface MessageAttachmentDto {
  id: string;
  url: string;
  filename: string;
  contentType: string | null;
  isImage: boolean;
  isSpoiler: boolean;
  width: number | null;
  height: number | null;
  contentHash: string | null;
  size: number;
  discordUrl: string;
}

export interface ReplyPreviewDto {
  id: string;
  authorName: string;
  authorAvatar: string | null;
  content: string;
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
async function loadAvatarCacheMap(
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
  overrideMap: Map<string, { nickname: string | null; avatarKey: string | null }>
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
    },
  });

  const avatarCacheMap = await loadAvatarCacheMap(
    parents.map((p) => p.authorId)
  );
  const map = new Map<string, ReplyPreviewDto>();
  for (const p of parents) {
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

/**
 * Load display overrides: SpeakerOverride (overlay) wins, then legacy UserOverride.
 */
export async function loadOverrideMap(
  authorIds: string[],
  sectionId: string
): Promise<Map<string, { nickname: string | null; avatarKey: string | null; version?: number }>> {
  if (authorIds.length === 0) return new Map();

  const overrideMap = new Map<
    string,
    { nickname: string | null; avatarKey: string | null; version?: number }
  >();

  // Legacy UserOverride first (lowest priority)
  const legacy = await prisma.userOverride.findMany({
    where: {
      discordUserId: { in: authorIds },
      OR: [{ sectionId }, { sectionId: null }],
    },
  });
  for (const o of legacy) {
    if (o.sectionId === sectionId || !overrideMap.has(o.discordUserId)) {
      overrideMap.set(o.discordUserId, {
        nickname: o.nickname,
        avatarKey: o.avatarKey,
      });
    }
  }

  // Overlay SpeakerOverride wins
  try {
    const overlay = await loadOverlayForSection(sectionId);
    const speakers = buildSpeakerMap(overlay, sectionId);
    for (const id of authorIds) {
      const s = speakers.get(id);
      if (s) {
        overrideMap.set(id, {
          nickname: s.nickname,
          avatarKey: s.avatarKey,
          version: s.version,
        });
      }
    }
  } catch {
    // Overlay tables may not exist yet during migration; keep legacy only
  }

  return overrideMap;
}

export async function mapMessagesToDto(
  messages: DbMessage[],
  sectionId: string
): Promise<MessageDto[]> {
  const authorIds = [...new Set(messages.map((m) => m.authorId))];
  const parentIds = messages
    .map((m) => m.replyToId)
    .filter((id): id is string => Boolean(id));

  // Load reply parents early so we can collect mention ids + authors from them
  type ParentRow = {
    id: string;
    content: string;
    authorId: string;
    authorUsername: string;
    authorDisplayName: string | null;
    authorAvatarUrl: string | null;
  };
  let parents: ParentRow[] = [];
  if (parentIds.length) {
    parents = await prisma.message.findMany({
      where: { id: { in: [...new Set(parentIds)] } },
      select: {
        id: true,
        content: true,
        authorId: true,
        authorUsername: true,
        authorDisplayName: true,
        authorAvatarUrl: true,
      },
    });
  }
  const replyAuthorIds = parents.map((p) => p.authorId);

  // Collect mention snowflakes from content, embeds, reply parents, and raw.mentions
  const userIdSet = new Set<string>();
  const channelIdSet = new Set<string>();
  const roleIdSet = new Set<string>();
  const rawMentionsList: (NormalizedMentions | null)[] = [];
  const parsedRaw = new Map<string, RawMessage>();
  for (const m of messages) {
    parsedRaw.set(m.id, rawMessageSchema.parse(m.raw));
  }

  const ingestText = (text: string) => {
    const ids = collectMentionIdsFromText(text);
    for (const id of ids.userIds) userIdSet.add(id);
    for (const id of ids.channelIds) channelIdSet.add(id);
    for (const id of ids.roleIds) roleIdSet.add(id);
  };

  // Content overrides must be ingested before mention/emoji maps so edited
  // text gets the same markdown resolution as archive content.
  const contentOvMap = new Map<
    string,
    { hidden: boolean; content: string | null }
  >();
  const overrideIds = [
    ...messages.map((m) => m.id),
    ...parents.map((p) => p.id),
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

  for (const m of messages) {
    const raw = parsedRaw.get(m.id) ?? EMPTY_RAW;
    const ovContent = contentOvMap.get(m.id)?.content;
    ingestText(ovContent != null ? ovContent : m.content);
    for (const t of textsFromRaw(raw)) ingestText(t);
    rawMentionsList.push(getRawMentions(raw));
  }
  for (const p of parents) {
    const ovContent = contentOvMap.get(p.id)?.content;
    ingestText(ovContent != null ? ovContent : p.content || "");
  }

  // Overrides for authors, reply authors, and anyone mentioned in content
  const fullOverrides = await loadOverrideMap(
    [...new Set([...authorIds, ...replyAuthorIds, ...userIdSet])],
    sectionId
  );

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

  const mentionNames = buildMentionNameMaps({
    userIds: userIdSet,
    channelIds: channelIdSet,
    roleIds: roleIdSet,
    overrideMap: fullOverrides,
    authorCache,
    channelDbNames,
    rawMentionsList,
  });

  // Reply previews with author overrides (and content overrides so edited
  // reply parents show the same text the reader would).
  const fullReplyMap = new Map<string, ReplyPreviewDto>();
  for (const p of parents) {
    const ov = fullOverrides.get(p.authorId);
    const ovContent = contentOvMap.get(p.id)?.content;
    fullReplyMap.set(p.id, {
      id: p.id,
      authorName: ov?.nickname || p.authorDisplayName || p.authorUsername,
      authorAvatar:
        getMinioUrl(ov?.avatarKey, "avatars") ||
        avatarCacheMap.get(p.authorId) ||
        p.authorAvatarUrl ||
        null,
      content: ovContent != null ? ovContent : p.content || "",
    });
  }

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

  // Character splits for this section
  let splits: Awaited<ReturnType<typeof loadOverlayForSection>>["characterSplits"] =
    [];
  let overlayVersion = 0;
  try {
    const overlay = await loadOverlayForSection(sectionId);
    splits = overlay.characterSplits;
    overlayVersion = overlay.sectionVersion;
  } catch {
    // ignore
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
    const ov = fullOverrides.get(m.authorId);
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

    const parsedIx = interactionByMessage.get(m.id);
    let interaction: { userName: string; command: string } | null = null;
    if (parsedIx) {
      const charSplit = parsedIx.userId
        ? findSplitForMessage(splits, parsedIx.userId, m.id)
        : null;
      const charOv = parsedIx.userId
        ? fullOverrides.get(parsedIx.userId)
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
      m.attachments.map((a) => ({
        id: a.id,
        url: getMinioUrl(a.storageKey, "attachments") || a.discordUrl,
        filename: a.filename,
        contentType: a.contentType,
        isImage: a.isImage,
        isSpoiler: a.isSpoiler,
        width: a.width,
        height: a.height,
        contentHash: a.contentHash ?? null,
        size: a.size,
        discordUrl: a.discordUrl,
      }))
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
      replyTo: m.replyToId ? fullReplyMap.get(m.replyToId) ?? null : null,
      attachments,
      raw: m.raw,
      emojiUrls,
      mentionNames,
      effectiveAuthorKey,
      isEdited,
      splitId,
      overlayVersion,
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
