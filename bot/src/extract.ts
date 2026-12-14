import {
  TextChannel,
  NewsChannel,
  Message as DiscordMessage,
  MessageReaction as DiscordMessageReaction,
  Collection,
  EmbedBuilder,
  Colors,
  User,
} from "discord.js";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { publicFailureText } from "./jobs.js";
import { cacheAvatarForUser } from "./avatars.js";
import {
  cacheRemoteImages,
  collectRemoteImageUrls,
} from "./remoteImages.js";
import {
  downloadDiscordFile,
  objectExists,
  uploadAttachment,
  uploadEmoji,
  sha256,
} from "./storage.js";
import { Prisma } from "@prisma/client";
import {
  buildDerivatives,
  pruneDerivativesForAttachments,
  saveDerivatives,
  type DerivativeResult,
} from "./imageDerivatives.js";

type AnyTextChannel = TextChannel | NewsChannel;

/** Options for a single `channel.messages.fetch()` page. */
type MessageFetchOptions = {
  limit: number;
  after?: string;
  before?: string;
};

/** Identity fields of a message reaction emoji for storage. */
type EmojiIdentity = {
  emojiKey: string;
  emojiName: string;
  emojiId: string | null;
  animated: boolean;
  emoji: string;
};

const BATCH_SIZE = 100;
const PROGRESS_EVERY = 200; // update Discord message every N messages
const DB_FLUSH_EVERY = 100;
/** Discord allows max 100 users per reaction-users fetch. */
const REACTION_USERS_PAGE = 100;

const CUSTOM_EMOJI_RE = /<(a)?:([a-zA-Z0-9_]+):(\d+)>/g;

type ReactionUserSnapshot = {
  id: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  bot: boolean;
};

type ReactionSnapshot = {
  emoji: string;
  emojiKey: string;
  emojiName: string;
  emojiId: string | null;
  animated: boolean;
  count: number;
  me: boolean;
  users: ReactionUserSnapshot[];
};

type ReactionRowPayload = {
  messageId: string;
  emojiKey: string;
  emojiName: string;
  emojiId: string | null;
  emojiAnimated: boolean;
  userId: string;
  username: string | null;
  globalName: string | null;
  avatarUrl: string | null;
  bot: boolean;
};

interface ExtractOptions {
  channel: AnyTextChannel;
  afterMessageId?: string;
  beforeMessageId?: string;
  progressMessage?: DiscordMessage;
  jobId?: string;
  /** When true, update existing messages in place (preserves sectionId). */
  force?: boolean;
}

type AttachmentPayload = Awaited<ReturnType<typeof processAttachment>>;

type MessageUpdatePayload = {
  id: string;
  data: {
    channelId: string;
    authorId: string;
    authorUsername: string;
    authorDisplayName: string;
    authorAvatarUrl: string;
    content: string;
    createdAt: Date;
    editedAt: Date | null;
    type: number;
    flags: number;
    pinned: boolean;
    mentionEveryone: boolean;
    raw: Prisma.InputJsonValue;
    hasAttachments: boolean;
    hasEmbeds: boolean;
    replyToId: string | null;
  };
};

function messageFieldsFromDiscord(
  msg: DiscordMessage,
  channelId: string,
  raw: Prisma.InputJsonValue
) {
  return {
    channelId,
    authorId: msg.author.id,
    authorUsername: msg.author.username,
    authorDisplayName:
      msg.member?.nickname || msg.author.globalName || msg.author.username,
    authorAvatarUrl: msg.author.displayAvatarURL({ size: 128 }),
    content: msg.content,
    createdAt: msg.createdAt,
    editedAt: msg.editedAt,
    type: msg.type,
    flags: msg.flags.bitfield,
    pinned: msg.pinned,
    mentionEveryone: msg.mentions.everyone,
    raw,
    hasAttachments: msg.attachments.size > 0,
    hasEmbeds: msg.embeds.length > 0,
    replyToId: msg.reference?.messageId ?? null,
  };
}

/**
 * Paginate Discord reaction users (API max 100 per request).
 * Falls back to the in-memory cache if the fetch fails (`complete: false`).
 */
async function fetchAllReactionUsers(
  reaction: DiscordMessageReaction
): Promise<{ users: Collection<string, User>; complete: boolean }> {
  const all = new Collection<string, User>();
  let after: string | undefined;

  try {
    while (true) {
      const page = await reaction.users.fetch({
        limit: REACTION_USERS_PAGE,
        after,
      });
      if (page.size === 0) break;

      for (const [id, user] of page) {
        all.set(id, user);
      }

      if (page.size < REACTION_USERS_PAGE) break;

      // "after" must be the highest snowflake in this page
      let maxId = "";
      for (const id of page.keys()) {
        if (!maxId || BigInt(id) > BigInt(maxId)) maxId = id;
      }
      if (!maxId || maxId === after) break;
      after = maxId;
    }
    return { users: all, complete: true };
  } catch (err) {
    console.warn(
      `[extract] Failed to fetch reaction users for message ${reaction.message.id} emoji ${reaction.emoji.identifier}:`,
      err
    );
    for (const [id, user] of reaction.users.cache) {
      all.set(id, user);
    }
    return { users: all, complete: false };
  }
}

function userToReactionSnapshot(user: User): ReactionUserSnapshot {
  return {
    id: user.id,
    username: user.username,
    globalName: user.globalName,
    avatar: user.avatar,
    bot: user.bot,
  };
}

/**
 * Resolve emoji identity for storage.
 * Custom emoji → snowflake key; unicode → the emoji character/name.
 */
function reactionEmojiIdentity(reaction: DiscordMessageReaction): EmojiIdentity {
  const { emoji } = reaction;
  const emojiId = emoji.id ?? null;
  const emojiName = emoji.name ?? emoji.toString();
  const emojiKey = emojiId ?? emojiName;
  return {
    emojiKey,
    emojiName,
    emojiId,
    animated: Boolean(emoji.animated),
    emoji: emoji.toString(),
  };
}

async function collectReactions(
  msg: DiscordMessage,
  avatarCacheSeen: Set<string>
): Promise<{
  raw: ReactionSnapshot[];
  rows: ReactionRowPayload[];
  /** False if any reaction-user fetch failed (do not wipe existing rows). */
  complete: boolean;
}> {
  const raw: ReactionSnapshot[] = [];
  const rows: ReactionRowPayload[] = [];
  let complete = true;

  for (const reaction of msg.reactions.cache.values()) {
    const identity = reactionEmojiIdentity(reaction);
    const { users, complete: fetchOk } = await fetchAllReactionUsers(reaction);
    if (!fetchOk) complete = false;
    const userSnapshots = [...users.values()].map(userToReactionSnapshot);

    raw.push({
      emoji: identity.emoji,
      emojiKey: identity.emojiKey,
      emojiName: identity.emojiName,
      emojiId: identity.emojiId,
      animated: identity.animated,
      count: reaction.count,
      me: reaction.me,
      users: userSnapshots,
    });

    for (const user of users.values()) {
      // Cache the reactor's avatar to MinIO (once per user per run)
      if (!avatarCacheSeen.has(user.id)) {
        avatarCacheSeen.add(user.id);
        await cacheAvatarForUser(
          user.id,
          user.displayAvatarURL({ size: 128 })
        );
      }
      rows.push({
        messageId: msg.id,
        emojiKey: identity.emojiKey,
        emojiName: identity.emojiName,
        emojiId: identity.emojiId,
        emojiAnimated: identity.animated,
        userId: user.id,
        username: user.username,
        globalName: user.globalName,
        avatarUrl: user.displayAvatarURL({ size: 64 }),
        bot: user.bot,
      });
    }

    // Cache custom reaction emojis for the reader
    if (identity.emojiId && identity.emojiName) {
      await cacheSingleEmoji({
        id: identity.emojiId,
        name: identity.emojiName,
        animated: identity.animated,
      });
    }
  }

  return { raw, rows, complete };
}

async function serializeMessage(
  msg: DiscordMessage,
  avatarCacheSeen: Set<string>
): Promise<{
  raw: Prisma.InputJsonValue;
  reactionRows: ReactionRowPayload[];
  reactionsComplete: boolean;
}> {
  // Type assertion needed because discord.js types (APIEmbed etc.) don't perfectly match Prisma's JsonValue
  // Prisma Json accepts plain objects/arrays with primitives.
  // Keep a rich but safe snapshot of the original message
  const interaction = msg.interaction
    ? {
        id: msg.interaction.id,
        type: msg.interaction.type,
        name: msg.interaction.commandName,
        user: {
          id: msg.interaction.user.id,
          username: msg.interaction.user.username,
          globalName: msg.interaction.user.globalName,
          avatar: msg.interaction.user.displayAvatarURL({ size: 64 }),
          bot: msg.interaction.user.bot,
        },
      }
    : null;

  const interactionMetadata = msg.interactionMetadata
    ? {
        id: msg.interactionMetadata.id,
        type: msg.interactionMetadata.type,
        user: {
          id: msg.interactionMetadata.user.id,
          username: msg.interactionMetadata.user.username,
          globalName: msg.interactionMetadata.user.globalName,
          avatar: msg.interactionMetadata.user.displayAvatarURL({ size: 64 }),
          bot: msg.interactionMetadata.user.bot,
        },
        // command name lives on deprecated interaction; keep null here
        name: msg.interaction?.commandName ?? null,
      }
    : null;

  // messageSnapshots is a Collection of partial Message objects (not nested .message)
  const messageSnapshots = [...msg.messageSnapshots.values()].map((m) => {
    const attachments =
      m.attachments instanceof Collection
        ? [...m.attachments.values()]
        : [];
    const stickers =
      m.stickers instanceof Collection
        ? [...m.stickers.values()]
        : [];
    return {
      message: {
        id: m.id,
        content: m.content,
        timestamp: m.createdTimestamp
          ? new Date(m.createdTimestamp).toISOString()
          : null,
        editedTimestamp: m.editedTimestamp
          ? new Date(m.editedTimestamp).toISOString()
          : null,
        type: m.type,
        flags: m.flags?.bitfield ?? 0,
        author: m.author
          ? {
              id: m.author.id,
              username: m.author.username,
              globalName: m.author.globalName,
              avatar: m.author.displayAvatarURL({ size: 64 }),
              bot: m.author.bot,
            }
          : null,
        embeds: m.embeds.map((e) => e.toJSON()),
        attachments: attachments.map((a) => ({
          id: a.id,
          url: a.url,
          name: a.name ?? "file",
          contentType: a.contentType ?? null,
          size: a.size ?? 0,
          width: a.width ?? null,
          height: a.height ?? null,
          spoiler: a.spoiler ?? false,
        })),
        stickers: stickers.map((s) => ({
          id: s.id,
          name: s.name,
          url: s.url,
          format: s.format,
        })),
      },
    };
  });

  const {
    raw: reactionSnapshots,
    rows: reactionRows,
    complete: reactionsComplete,
  } = await collectReactions(msg, avatarCacheSeen);

  const rawData = {
    id: msg.id,
    type: msg.type,
    content: msg.content,
    author: {
      id: msg.author.id,
      username: msg.author.username,
      discriminator: msg.author.discriminator,
      globalName: msg.author.globalName,
      avatar: msg.author.avatar,
      bot: msg.author.bot,
    },
    member: msg.member
      ? {
          nickname: msg.member.nickname,
          avatar: msg.member.avatar,
          roles: msg.member.roles.cache.map((r) => r.id),
        }
      : null,
    timestamp: msg.createdAt.toISOString(),
    editedTimestamp: msg.editedAt?.toISOString() ?? null,
    embeds: msg.embeds.map((e) => e.toJSON()),
    attachments: msg.attachments.map((a) => ({
      id: a.id,
      url: a.url,
      proxyURL: a.proxyURL,
      name: a.name,
      contentType: a.contentType,
      size: a.size,
      width: a.width,
      height: a.height,
      spoiler: a.spoiler,
    })),
    stickers: msg.stickers.map((s) => ({
      id: s.id,
      name: s.name,
      format: s.format,
      url: s.url,
    })),
    reactions: reactionSnapshots,
    mentions: {
      users: msg.mentions.users.map((u) => {
        const member = msg.guild?.members.cache.get(u.id);
        return {
          id: u.id,
          username: u.username,
          globalName: u.globalName,
          // Guild nick when present in cache (avoid members.fetch for rate limits)
          nickname: member?.nickname ?? null,
        };
      }),
      roles: msg.mentions.roles.map((r) => ({
        id: r.id,
        name: r.name,
      })),
      everyone: msg.mentions.everyone,
      channels: msg.mentions.channels.map((c) => {
        const cached = msg.guild?.channels.cache.get(c.id);
        const direct = "name" in c ? c.name ?? null : null;
        const fromCache = cached && "name" in cached ? cached.name ?? null : null;
        return {
          id: c.id,
          name: direct || fromCache || null,
        };
      }),
    },
    reference: msg.reference
      ? {
          messageId: msg.reference.messageId,
          channelId: msg.reference.channelId,
          guildId: msg.reference.guildId,
          type: msg.reference.type ?? null,
        }
      : null,
    interaction,
    interactionMetadata,
    messageSnapshots,
    flags: msg.flags.bitfield,
    pinned: msg.pinned,
  };

  // SAFETY: rawData is assembled from primitives, plain objects, and arrays
  // (timestamps are ISO strings, embeds via toJSON()) — no class instances or
  // Dates. discord.js's static types aren't comparable to Prisma's JsonValue,
  // so the snapshot is serialized at this boundary; JSON-safe values
  // round-trip unchanged (undefined properties are omitted, matching Prisma).
  const rawJson = JSON.parse(JSON.stringify(rawData)) as Prisma.InputJsonValue;

  return {
    raw: rawJson,
    reactionRows,
    reactionsComplete,
  };
}

function collectCustomEmojis(text: string): { id: string; name: string; animated: boolean }[] {
  const found: { id: string; name: string; animated: boolean }[] = [];
  const seen = new Set<string>();
  CUSTOM_EMOJI_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CUSTOM_EMOJI_RE.exec(text)) !== null) {
    const id = m[3];
    if (seen.has(id)) continue;
    seen.add(id);
    found.push({ id, name: m[2], animated: m[1] === "a" });
  }
  return found;
}

async function cacheSingleEmoji(emoji: {
  id: string;
  name: string;
  animated: boolean;
}) {
  try {
    const existing = await prisma.emojiCache.findUnique({
      where: { id: emoji.id },
      select: { id: true, storageKey: true },
    });
    if (existing?.storageKey) return;

    const ext = emoji.animated ? "gif" : "png";
    const url = `https://cdn.discordapp.com/emojis/${emoji.id}.${ext}?size=128&quality=lossless`;
    const { buffer, contentType } = await downloadDiscordFile(url);
    const storageKey = await uploadEmoji(
      buffer,
      emoji.id,
      emoji.animated,
      contentType
    );

    await prisma.emojiCache.upsert({
      where: { id: emoji.id },
      create: {
        id: emoji.id,
        name: emoji.name,
        animated: emoji.animated,
        storageKey,
      },
      update: {
        name: emoji.name,
        animated: emoji.animated,
        storageKey,
      },
    });
  } catch (err) {
    console.warn(`[extract] Failed to cache emoji ${emoji.id}:`, err);
    // Still record without storage so we know it was seen
    await prisma.emojiCache
      .upsert({
        where: { id: emoji.id },
        create: {
          id: emoji.id,
          name: emoji.name,
          animated: emoji.animated,
          storageKey: null,
        },
        update: {
          name: emoji.name,
          animated: emoji.animated,
        },
      })
      .catch(() => {});
  }
}

async function cacheEmojisFromContent(content: string) {
  const emojis = collectCustomEmojis(content);
  for (const emoji of emojis) {
    await cacheSingleEmoji(emoji);
  }
}

/**
 * Persist mentioned channels (with resolvable names) so the reader can
 * resolve <#id> mentions against the Channel table without re-extracting.
 */
async function upsertMentionedChannels(
  msg: DiscordMessage,
  guildId: string
): Promise<void> {
  if (!msg.mentions.channels.size) return;

  for (const [, c] of msg.mentions.channels) {
    const cached = msg.guild?.channels.cache.get(c.id);
    const name =
      ("name" in c && c.name) ||
      (cached && "name" in cached ? cached.name : null) ||
      null;
    if (!name) continue;

    const type =
      "type" in c
        ? c.type
        : cached && "type" in cached
          ? cached.type
          : 0;
    // SAFETY: GuildChannel declares no `topic`, so the shape casts below only
    // expose the optional field; the `in` checks gate existence beforehand.
    const topic =
      "topic" in c
        ? (c as { topic?: string | null }).topic ?? null
        : cached && "topic" in cached
          ? (cached as { topic?: string | null }).topic ?? null
          : null;
    const position =
      ("position" in c ? c.position : undefined) ??
      (cached && "position" in cached ? cached.position : undefined) ??
      0;

    await prisma.channel
      .upsert({
        where: { id: c.id },
        create: {
          id: c.id,
          guildId,
          name,
          type,
          topic,
          position,
        },
        update: {
          name,
          topic,
          position,
        },
      })
      .catch(() => {
        // Guild FK may be missing for cross-guild mentions; skip silently
      });
  }
}

async function ensureChannelAndGuild(channel: AnyTextChannel) {
  const guild = channel.guild;

  await prisma.guild.upsert({
    where: { id: guild.id },
    create: {
      id: guild.id,
      name: guild.name,
      iconUrl: guild.iconURL({ size: 128 }),
    },
    update: {
      name: guild.name,
      iconUrl: guild.iconURL({ size: 128 }),
    },
  });

  await prisma.channel.upsert({
    where: { id: channel.id },
    create: {
      id: channel.id,
      guildId: guild.id,
      name: channel.name,
      type: channel.type,
      topic: "topic" in channel ? channel.topic ?? null : null,
      position: channel.position,
    },
    update: {
      name: channel.name,
      topic: "topic" in channel ? channel.topic ?? null : null,
      position: channel.position,
    },
  });
}

async function processAttachment(
  att: DiscordMessage["attachments"] extends Collection<string, infer V>
    ? V
    : never,
  messageId: string,
  seenHashes: Map<string, string>,
  /** storageKey → copies already built for it, so identical bytes in one
   * message are encoded once but every attachment row still points at a
   * derivative. */
  derivedCache: Map<string, DerivativeResult[]>
) {
  try {
    // Re-extract or retry: this Discord attachment is already stored for this
    // message. Discord never changes an attachment's bytes, so keep the copy
    // (and its small copies) instead of downloading and storing it again.
    const stored = await prisma.attachment.findUnique({
      where: { messageId_discordId: { messageId, discordId: att.id } },
      select: {
        storageKey: true,
        contentHash: true,
        contentType: true,
        isImage: true,
      },
    });
    if (
      stored?.storageKey &&
      stored.contentHash &&
      (await objectExists(config.MINIO_BUCKET_ATTACHMENTS, stored.storageKey))
    ) {
      seenHashes.set(stored.contentHash, stored.storageKey);
      return {
        discordId: att.id,
        discordUrl: att.url,
        filename: att.name || "file",
        contentType: stored.contentType,
        size: att.size,
        width: att.width ?? null,
        height: att.height ?? null,
        storageKey: stored.storageKey,
        contentHash: stored.contentHash,
        isImage: stored.isImage,
        isSpoiler: att.spoiler,
        derived: null,
      };
    }

    if (att.size > config.ATTACHMENT_WARN_SIZE) {
      console.warn(
        `[extract] Large attachment (${(att.size / 1024 / 1024).toFixed(1)} MB): ${att.name} on message ${messageId}`
      );
    }

    const { buffer, contentType } = await downloadDiscordFile(att.url);
    const contentHash = sha256(buffer);

    // Reuse storage if this exact file already uploaded for this message
    let storageKey = seenHashes.get(contentHash);
    if (!storageKey) {
      storageKey = await uploadAttachment(
        buffer,
        att.name || "file",
        contentType || att.contentType,
        messageId,
        contentHash
      );
      seenHashes.set(contentHash, storageKey);
    }

    const isImage = Boolean(
      (contentType || att.contentType || "").startsWith("image/")
    );

    // Build the reader-sized copies while the bytes are in hand: the same file
    // the browser would have downloaded at full size, at the size it is shown.
    const derived = await deriveWhileStoring(
      storageKey,
      buffer,
      att.size || buffer.length,
      isImage,
      derivedCache
    );

    return {
      discordId: att.id,
      discordUrl: att.url,
      filename: att.name || "file",
      contentType: contentType || att.contentType || null,
      size: att.size,
      width: att.width ?? null,
      height: att.height ?? null,
      storageKey,
      contentHash,
      isImage,
      isSpoiler: att.spoiler,
      derived,
    };
  } catch (err) {
    console.error(`[extract] Failed to store attachment ${att.url}:`, err);
    // Still record the attachment with only the Discord URL
    return {
      discordId: att.id,
      discordUrl: att.url,
      filename: att.name || "file",
      contentType: att.contentType || null,
      size: att.size,
      width: att.width ?? null,
      height: att.height ?? null,
      storageKey: null,
      contentHash: null,
      isImage: Boolean((att.contentType || "").startsWith("image/")),
      isSpoiler: att.spoiler,
      derived: null,
    };
  }
}

/**
 * Derived copies are a bonus, never a reason for an extraction to fail: every
 * failure here is logged and swallowed, and the reader falls back to the
 * original object.
 */
async function deriveWhileStoring(
  storageKey: string,
  buffer: Buffer,
  bytes: number,
  isImage: boolean,
  cache: Map<string, DerivativeResult[]>
): Promise<{ results: DerivativeResult[] } | null> {
  if (!isImage) return null;
  const cached = cache.get(storageKey);
  if (cached) return { results: cached };
  try {
    const work = await buildDerivatives({
      bucket: config.MINIO_BUCKET_ATTACHMENTS,
      sourceKey: storageKey,
      buffer,
      bytes,
    });
    if (work.results.length === 0) return null;
    cache.set(storageKey, work.results);
    return { results: work.results };
  } catch (err) {
    console.warn(`[extract] Image derivatives failed for ${storageKey}:`, err);
    return null;
  }
}

export async function extractChannel(options: ExtractOptions): Promise<{
  processed: number;
  created: number;
  updated: number;
  jobId: string;
}> {
  const {
    channel,
    afterMessageId,
    beforeMessageId,
    progressMessage,
    force = false,
  } = options;

  await ensureChannelAndGuild(channel);

  const job = await prisma.extractionJob.create({
    data: {
      channelId: channel.id,
      status: "running",
      startedAt: new Date(),
      progressMessageId: progressMessage?.id,
      lastMessageId: afterMessageId ?? null,
    },
  });

  let created = 0;
  let updated = 0;
  let lastId: string | undefined = afterMessageId;
  let createBuffer: Prisma.MessageCreateManyInput[] = [];
  let updateBuffer: MessageUpdatePayload[] = [];
  let attachmentBuffer: {
    messageId: string;
    data: AttachmentPayload;
  }[] = [];
  let reactionBuffer: ReactionRowPayload[] = [];
  /**
   * Message IDs whose MessageReaction rows should be fully replaced on flush
   * (delete then insert). Incomplete fetches only upsert into reactionBuffer.
   */
  const reactionResyncIds = new Set<string>();
  /** Force path: messageId → Discord attachment ids to keep (delete the rest) */
  const attachmentKeepMap = new Map<string, Set<string>>();
  /** Users whose avatar was already cached this run (success or failure) */
  const avatarCacheSeen = new Set<string>();
  /** storageKey → derived image copies already built this run */
  const derivedCache = new Map<string, DerivativeResult[]>();

  const written = () => created + updated;

  const updateProgress = async (forceProgress = false) => {
    if (!progressMessage) return;
    if (!forceProgress && written() % PROGRESS_EVERY !== 0) return;

    const embed = new EmbedBuilder()
      .setTitle("Extracting messages…")
      .setColor(Colors.Blurple)
      .setDescription(
        `Channel: **#${channel.name}**\n` +
          `Mode: **${force ? "force update" : "insert only"}**\n` +
          `Written: **${written().toLocaleString()}** (created: ${created.toLocaleString()}, updated: ${updated.toLocaleString()})\n` +
          `Last ID: \`${lastId ?? "—"}\``
      )
      .setTimestamp();

    try {
      await progressMessage.edit({ embeds: [embed] });
    } catch {
      // message may have been deleted
    }

    await prisma.extractionJob.update({
      where: { id: job.id },
      data: {
        processedCount: written(),
        lastMessageId: lastId ?? null,
      },
    });
  };

  const flushAll = async () => {
    await flushBuffers(
      createBuffer,
      updateBuffer,
      attachmentBuffer,
      attachmentKeepMap,
      reactionBuffer,
      reactionResyncIds
    );
    createBuffer = [];
    updateBuffer = [];
    attachmentBuffer = [];
    reactionBuffer = [];
    reactionResyncIds.clear();
    attachmentKeepMap.clear();
  };

  try {
    // Direction: true = walk forward (after), false = walk backward (before)
    const isForward = Boolean(afterMessageId && !beforeMessageId);

    while (true) {
      const fetchOptions: MessageFetchOptions = { limit: BATCH_SIZE };

      // Full history walks newest → oldest using "before".
      // Incremental (after=...) walks oldest → newest using "after".
      if (isForward) {
        if (lastId) fetchOptions.after = lastId;
      } else {
        if (lastId) fetchOptions.before = lastId;
        if (beforeMessageId && !lastId) fetchOptions.before = beforeMessageId;
      }

      const batch = await channel.messages.fetch(fetchOptions);
      if (batch.size === 0) break;

      // Discord returns newest-first. Sort oldest → newest so we process chronologically.
      const sorted = [...batch.values()].sort(
        (a, b) => a.createdTimestamp - b.createdTimestamp
      );

      // Track the extreme IDs of THIS batch so the next cursor advances correctly.
      const batchOldestId = sorted[0]?.id;
      const batchNewestId = sorted[sorted.length - 1]?.id;

      for (const msg of sorted) {
        const existing = await prisma.message.findUnique({
          where: { id: msg.id },
          select: { id: true },
        });

        if (existing && !force) {
          continue;
        }

        const { raw, reactionRows, reactionsComplete } =
          await serializeMessage(msg, avatarCacheSeen);
        const fields = messageFieldsFromDiscord(msg, channel.id, raw);

        // Cache the author's avatar to MinIO (once per user per run)
        if (!avatarCacheSeen.has(msg.author.id)) {
          avatarCacheSeen.add(msg.author.id);
          await cacheAvatarForUser(msg.author.id, fields.authorAvatarUrl);
        }

        if (existing && force) {
          updateBuffer.push({ id: msg.id, data: fields });
          updated++;
        } else {
          createBuffer.push({
            id: msg.id,
            ...fields,
          });
          created++;
        }

        // Full replace only when all reaction-user fetches succeeded.
        // On partial failure, still upsert known users without wiping rows.
        if (reactionsComplete) {
          reactionResyncIds.add(msg.id);
        }
        reactionBuffer.push(...reactionRows);

        // Store mentioned channels so <#id> can resolve from DB later
        await upsertMentionedChannels(msg, channel.guild.id);

        // Process attachments (dedupe identical bytes within message)
        const seenHashes = new Map<string, string>();
        const keepDiscordIds = new Set<string>();
        for (const att of msg.attachments.values()) {
          const data = await processAttachment(
            att,
            msg.id,
            seenHashes,
            derivedCache
          );
          keepDiscordIds.add(data.discordId);
          attachmentBuffer.push({
            messageId: msg.id,
            data,
          });
        }

        // Force path: resync attachments to match Discord (including empty → delete all)
        if (existing && force) {
          attachmentKeepMap.set(msg.id, keepDiscordIds);
        }

        // Cache custom emojis from content
        if (msg.content) {
          await cacheEmojisFromContent(msg.content);
        }

        if (createBuffer.length + updateBuffer.length >= DB_FLUSH_EVERY) {
          await flushAll();
          await updateProgress();
        }
      }

      // Advance the cursor PAST this batch so we never re-fetch the same range.
      if (isForward) {
        lastId = batchNewestId;
      } else {
        lastId = batchOldestId;
      }

      if (batch.size < BATCH_SIZE) break;
    }

    if (
      createBuffer.length > 0 ||
      updateBuffer.length > 0 ||
      attachmentBuffer.length > 0 ||
      reactionBuffer.length > 0 ||
      reactionResyncIds.size > 0
    ) {
      await flushAll();
    }

    await updateProgress(true);

    await prisma.extractionJob.update({
      where: { id: job.id },
      data: {
        status: "completed",
        processedCount: written(),
        finishedAt: new Date(),
        lastMessageId: lastId ?? null,
      },
    });

    if (progressMessage) {
      const doneEmbed = new EmbedBuilder()
        .setTitle("Extraction complete")
        .setColor(Colors.Green)
        .setDescription(
          `Channel: **#${channel.name}**\n` +
            `Mode: **${force ? "force update" : "insert only"}**\n` +
            `Created: **${created.toLocaleString()}**\n` +
            `Updated: **${updated.toLocaleString()}**\n` +
            `Total written: **${written().toLocaleString()}**`
        )
        .setTimestamp();
      await progressMessage.edit({ embeds: [doneEmbed] }).catch(() => {});
    }

    return { processed: written(), created, updated, jobId: job.id };
  } catch (err) {
    console.error(`[extract] Job ${job.id} failed:`, err);
    await prisma.extractionJob.update({
      where: { id: job.id },
      data: {
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
        processedCount: written(),
        lastMessageId: lastId ?? null,
      },
    });

    if (progressMessage) {
      const failEmbed = new EmbedBuilder()
        .setTitle("Extraction failed")
        .setColor(Colors.Red)
        .setDescription(
          `Channel: **#${channel.name}**\n` +
            `Mode: **${force ? "force update" : "insert only"}**\n` +
            `Written before failure: **${written().toLocaleString()}** (created: ${created}, updated: ${updated})\n` +
            publicFailureText(job.id)
        )
        .setTimestamp();
      await progressMessage.edit({ embeds: [failEmbed] }).catch(() => {});
    }

    throw err;
  }
}

async function upsertAttachments(
  attachments: {
    messageId: string;
    data: AttachmentPayload;
  }[]
) {
  // Deduplicate by (messageId, discordId) within the buffer
  const seen = new Set<string>();
  const unique = attachments.filter((a) => {
    if (!a.data.discordId) return false; // skip placeholder rows used only for resync
    const key = `${a.messageId}:${a.data.discordId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Also skip identical contentHash within the same message
  const hashSeen = new Set<string>();
  const hashDeduped = unique.filter((a) => {
    if (!a.data.contentHash) return true;
    const key = `${a.messageId}:${a.data.contentHash}`;
    if (hashSeen.has(key)) return false;
    hashSeen.add(key);
    return true;
  });

  for (const a of hashDeduped) {
    /** The derived copies were built from bytes already in memory; the row is
     * what tells the reader to prefer them. Never fails the extraction. */
    const recordDerivatives = async (attachmentId: string) => {
      if (!a.data.derived?.results.length) return;
      await saveDerivatives({
        sourceKind: "attachment",
        sourceKey: attachmentId,
        originalKey: a.data.storageKey ?? null,
        originalBytes: a.data.size,
        results: a.data.derived.results,
      }).catch((err) =>
        console.warn(`[extract] Derivative rows failed for ${attachmentId}:`, err)
      );
    };

    try {
      const row = await prisma.attachment.upsert({
        where: {
          messageId_discordId: {
            messageId: a.messageId,
            discordId: a.data.discordId,
          },
        },
        create: {
          messageId: a.messageId,
          discordId: a.data.discordId,
          discordUrl: a.data.discordUrl,
          filename: a.data.filename,
          contentType: a.data.contentType,
          size: a.data.size,
          width: a.data.width,
          height: a.data.height,
          storageKey: a.data.storageKey,
          contentHash: a.data.contentHash,
          isImage: a.data.isImage,
          isSpoiler: a.data.isSpoiler,
        },
        update: {
          discordUrl: a.data.discordUrl,
          filename: a.data.filename,
          contentType: a.data.contentType,
          size: a.data.size,
          width: a.data.width,
          height: a.data.height,
          storageKey: a.data.storageKey ?? undefined,
          contentHash: a.data.contentHash ?? undefined,
          isImage: a.data.isImage,
          isSpoiler: a.data.isSpoiler,
        },
      });

      // The derived copies were built from the bytes already in memory; the row
      // is what tells the reader to use them.
      if (row.id) await recordDerivatives(row.id);
    } catch (err) {
      console.warn(`[extract] Attachment upsert failed, using create:`, err);
      const created = await prisma.attachment
        .create({
          data: {
            messageId: a.messageId,
            discordId: a.data.discordId,
            discordUrl: a.data.discordUrl,
            filename: a.data.filename,
            contentType: a.data.contentType,
            size: a.data.size,
            width: a.data.width,
            height: a.data.height,
            storageKey: a.data.storageKey,
            contentHash: a.data.contentHash,
            isImage: a.data.isImage,
            isSpoiler: a.data.isSpoiler,
          },
        })
        .catch(() => null);
      if (created?.id) await recordDerivatives(created.id);
    }
  }
}

/**
 * Remove attachment rows for force-updated messages that are no longer on Discord.
 * Also drops legacy null-discordId rows for those messages (stale buggy extracts).
 */
async function resyncAttachmentsForMessages(
  messageKeepMap: Map<string, Set<string>>
) {
  for (const [messageId, keepIds] of messageKeepMap) {
    const existing = await prisma.attachment.findMany({
      where: { messageId },
      select: { id: true, discordId: true },
    });

    const toDelete = existing
      .filter((a) => {
        if (a.discordId == null || a.discordId === "") return true;
        return !keepIds.has(a.discordId);
      })
      .map((a) => a.id);

    if (toDelete.length > 0) {
      await prisma.attachment.deleteMany({
        where: { id: { in: toDelete } },
      });
      // Their derivative pointers must not outlive the rows. The MinIO objects
      // stay: dropping bytes is the one thing this feature never does quietly.
      await pruneDerivativesForAttachments(toDelete).catch((err) =>
        console.warn(`[extract] Derivative prune failed:`, err)
      );
    }
  }
}

async function writeMessageReactions(
  reactionRows: ReactionRowPayload[],
  replaceMessageIds: Set<string>
) {
  // Deduplicate within the buffer (message + emoji + user)
  const seen = new Set<string>();
  const unique = reactionRows.filter((r) => {
    const key = `${r.messageId}:${r.emojiKey}:${r.userId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (replaceMessageIds.size > 0) {
    // Drop previous snapshot so force/re-extract reflects current reactors
    await prisma.messageReaction.deleteMany({
      where: { messageId: { in: [...replaceMessageIds] } },
    });
  }

  if (unique.length === 0) return;

  // createMany in chunks to avoid huge payloads
  const CHUNK = 500;
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    await prisma.messageReaction.createMany({
      data: chunk,
      skipDuplicates: true,
    });
  }
}

async function flushBuffers(
  creates: Prisma.MessageCreateManyInput[],
  updates: MessageUpdatePayload[],
  attachments: {
    messageId: string;
    data: AttachmentPayload;
  }[],
  attachmentKeepMap: Map<string, Set<string>>,
  reactionRows: ReactionRowPayload[],
  reactionResyncIds: Set<string>
) {
  if (creates.length > 0) {
    await prisma.message.createMany({
      data: creates,
      skipDuplicates: true,
    });
  }

  for (const u of updates) {
    // Never touch sectionId — omit it so assignment is preserved
    await prisma.message.update({
      where: { id: u.id },
      data: {
        channelId: u.data.channelId,
        authorId: u.data.authorId,
        authorUsername: u.data.authorUsername,
        authorDisplayName: u.data.authorDisplayName,
        authorAvatarUrl: u.data.authorAvatarUrl,
        content: u.data.content,
        createdAt: u.data.createdAt,
        editedAt: u.data.editedAt,
        type: u.data.type,
        flags: u.data.flags,
        pinned: u.data.pinned,
        mentionEveryone: u.data.mentionEveryone,
        raw: u.data.raw,
        hasAttachments: u.data.hasAttachments,
        hasEmbeds: u.data.hasEmbeds,
        replyToId: u.data.replyToId,
      },
    });
  }

  if (attachments.length > 0) {
    await upsertAttachments(attachments);
  }

  if (attachmentKeepMap.size > 0) {
    await resyncAttachmentsForMessages(attachmentKeepMap);
  }

  // Images the message only links to (a pasted URL, or an embed card's image)
  // are copied while the host still serves them — Discord, Tenor and Klipy all
  // delete these later, and without a copy the reader has nothing to show.
  const linkedImageUrls = new Set<string>();
  for (const c of creates) {
    for (const url of collectRemoteImageUrls(
      c.raw,
      typeof c.content === "string" ? c.content : null
    )) {
      linkedImageUrls.add(url);
    }
  }
  for (const u of updates) {
    for (const url of collectRemoteImageUrls(u.data.raw, u.data.content)) {
      linkedImageUrls.add(url);
    }
  }
  if (linkedImageUrls.size > 0) {
    const linked = await cacheRemoteImages([...linkedImageUrls], "extract");
    console.log(
      `[extract] Linked images: ${linked.cached.length} copied, ${linked.skipped.length} skipped (already held), ${linked.skippedArchived.length} skipped (already in the archive), ${linked.failed.length} failed${linked.deferred > 0 ? `, ${linked.deferred} deferred (per-run cap)` : ""}`
    );
  }

  // Messages must exist first (create/update above) before reaction FK writes
  await writeMessageReactions(reactionRows, reactionResyncIds);
}
