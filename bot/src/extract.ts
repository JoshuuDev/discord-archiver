import {
  TextChannel,
  NewsChannel,
  Message as DiscordMessage,
  Collection,
  EmbedBuilder,
  Colors,
} from "discord.js";
import { prisma } from "./db.js";
import { config } from "./config.js";
import {
  downloadDiscordFile,
  uploadAttachment,
  uploadEmoji,
  sha256,
} from "./storage.js";
import { Prisma } from "@prisma/client";

type AnyTextChannel = TextChannel | NewsChannel;

const BATCH_SIZE = 100;
const PROGRESS_EVERY = 200; // update Discord message every N messages
const DB_FLUSH_EVERY = 100;

const CUSTOM_EMOJI_RE = /<(a)?:([a-zA-Z0-9_]+):(\d+)>/g;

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

function serializeMessage(msg: DiscordMessage): Prisma.InputJsonValue {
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
    reactions: msg.reactions.cache.map((r) => ({
      emoji: r.emoji.toString(),
      count: r.count,
    })),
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
        const direct =
          "name" in c ? ((c as { name?: string | null }).name ?? null) : null;
        const fromCache =
          cached && "name" in cached
            ? ((cached as { name?: string | null }).name ?? null)
            : null;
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

  return rawData as unknown as Prisma.InputJsonValue;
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

async function cacheEmojisFromContent(content: string) {
  const emojis = collectCustomEmojis(content);
  for (const emoji of emojis) {
    try {
      const existing = await prisma.emojiCache.findUnique({
        where: { id: emoji.id },
        select: { id: true, storageKey: true },
      });
      if (existing?.storageKey) continue;

      const ext = emoji.animated ? "gif" : "png";
      const url = `https://cdn.discordapp.com/emojis/${emoji.id}.${ext}?size=128&quality=lossless`;
      const { buffer, contentType } = await downloadDiscordFile(url);
      const storageKey = await uploadEmoji(buffer, emoji.id, emoji.animated, contentType);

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
      "type" in c && typeof c.type === "number"
        ? c.type
        : cached && "type" in cached && typeof cached.type === "number"
          ? cached.type
          : 0;
    const topic =
      "topic" in c && typeof (c as { topic?: string | null }).topic !== "undefined"
        ? (c as { topic?: string | null }).topic ?? null
        : cached && "topic" in cached
          ? (cached as { topic?: string | null }).topic ?? null
          : null;
    const position =
      "position" in c && typeof (c as { position?: number }).position === "number"
        ? (c as { position: number }).position
        : cached &&
            "position" in cached &&
            typeof (cached as { position?: number }).position === "number"
          ? (cached as { position: number }).position
          : 0;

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
  seenHashes: Map<string, string>
) {
  try {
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
        messageId
      );
      seenHashes.set(contentHash, storageKey);
    }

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
      isImage: Boolean(
        (contentType || att.contentType || "").startsWith("image/")
      ),
      isSpoiler: att.spoiler,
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
    };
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
  /** Force path: messageId → Discord attachment ids to keep (delete the rest) */
  const attachmentKeepMap = new Map<string, Set<string>>();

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
    await flushBuffers(createBuffer, updateBuffer, attachmentBuffer, attachmentKeepMap);
    createBuffer = [];
    updateBuffer = [];
    attachmentBuffer = [];
    attachmentKeepMap.clear();
  };

  try {
    // Direction: true = walk forward (after), false = walk backward (before)
    const isForward = Boolean(afterMessageId && !beforeMessageId);

    while (true) {
      const fetchOptions: {
        limit: number;
        after?: string;
        before?: string;
      } = { limit: BATCH_SIZE };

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

        const raw = serializeMessage(msg);
        const fields = messageFieldsFromDiscord(msg, channel.id, raw);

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

        // Store mentioned channels so <#id> can resolve from DB later
        await upsertMentionedChannels(msg, channel.guild.id);

        // Process attachments (dedupe identical bytes within message)
        const seenHashes = new Map<string, string>();
        const keepDiscordIds = new Set<string>();
        for (const att of msg.attachments.values()) {
          const data = await processAttachment(att, msg.id, seenHashes);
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

    if (createBuffer.length > 0 || updateBuffer.length > 0 || attachmentBuffer.length > 0) {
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
    console.error("[extract] Failed:", err);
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
            `\`\`\`${err instanceof Error ? err.message : String(err)}\`\`\``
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
    try {
      await prisma.attachment.upsert({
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
    } catch (err) {
      console.warn(`[extract] Attachment upsert failed, using create:`, err);
      await prisma.attachment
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
        .catch(() => {});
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
    }
  }
}

async function flushBuffers(
  creates: Prisma.MessageCreateManyInput[],
  updates: MessageUpdatePayload[],
  attachments: {
    messageId: string;
    data: AttachmentPayload;
  }[],
  attachmentKeepMap: Map<string, Set<string>>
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
}
