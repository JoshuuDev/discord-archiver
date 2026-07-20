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
import { downloadDiscordFile, uploadAttachment } from "./storage.js";
import { Prisma } from "@prisma/client";

type AnyTextChannel = TextChannel | NewsChannel;

const BATCH_SIZE = 100;
const PROGRESS_EVERY = 200; // update Discord message every N messages
const DB_FLUSH_EVERY = 100;

interface ExtractOptions {
  channel: AnyTextChannel;
  afterMessageId?: string;
  beforeMessageId?: string;
  progressMessage?: DiscordMessage;
  jobId?: string;
}

function serializeMessage(msg: DiscordMessage): Prisma.InputJsonValue {
  // Type assertion needed because discord.js types (APIEmbed etc.) don't perfectly match Prisma's JsonValue
  // Prisma Json accepts plain objects/arrays with primitives.
  // Keep a rich but safe snapshot of the original message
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
      users: msg.mentions.users.map((u) => u.id),
      roles: msg.mentions.roles.map((r) => r.id),
      everyone: msg.mentions.everyone,
      channels: msg.mentions.channels.map((c) => c.id),
    },
    reference: msg.reference
      ? {
          messageId: msg.reference.messageId,
          channelId: msg.reference.channelId,
          guildId: msg.reference.guildId,
        }
      : null,
    flags: msg.flags.bitfield,
    pinned: msg.pinned,
  };

  return rawData as unknown as Prisma.InputJsonValue;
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
  messageId: string
) {
  try {
    if (att.size > config.ATTACHMENT_WARN_SIZE) {
      console.warn(
        `[extract] Large attachment (${(att.size / 1024 / 1024).toFixed(1)} MB): ${att.name} on message ${messageId}`
      );
    }

    const { buffer, contentType } = await downloadDiscordFile(att.url);
    const storageKey = await uploadAttachment(
      buffer,
      att.name || "file",
      contentType || att.contentType,
      messageId
    );

    return {
      discordUrl: att.url,
      filename: att.name || "file",
      contentType: contentType || att.contentType || null,
      size: att.size,
      width: att.width ?? null,
      height: att.height ?? null,
      storageKey,
      isImage: Boolean(
        (contentType || att.contentType || "").startsWith("image/")
      ),
      isSpoiler: att.spoiler,
    };
  } catch (err) {
    console.error(`[extract] Failed to store attachment ${att.url}:`, err);
    // Still record the attachment with only the Discord URL
    return {
      discordUrl: att.url,
      filename: att.name || "file",
      contentType: att.contentType || null,
      size: att.size,
      width: att.width ?? null,
      height: att.height ?? null,
      storageKey: null,
      isImage: Boolean((att.contentType || "").startsWith("image/")),
      isSpoiler: att.spoiler,
    };
  }
}

export async function extractChannel(options: ExtractOptions): Promise<{
  processed: number;
  jobId: string;
}> {
  const { channel, afterMessageId, beforeMessageId, progressMessage } = options;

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

  let processed = 0;
  let lastId: string | undefined = afterMessageId;
  let messagesBuffer: Prisma.MessageCreateManyInput[] = [];
  let attachmentBuffer: {
    messageId: string;
    data: Awaited<ReturnType<typeof processAttachment>>;
  }[] = [];

  const updateProgress = async (force = false) => {
    if (!progressMessage) return;
    if (!force && processed % PROGRESS_EVERY !== 0) return;

    const embed = new EmbedBuilder()
      .setTitle("Extracting messages…")
      .setColor(Colors.Blurple)
      .setDescription(
        `Channel: **#${channel.name}**\n` +
          `Processed: **${processed.toLocaleString()}** messages\n` +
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
        processedCount: processed,
        lastMessageId: lastId ?? null,
      },
    });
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
      // Backward mode needs the oldest ID; forward mode needs the newest ID.
      const batchOldestId = sorted[0]?.id;
      const batchNewestId = sorted[sorted.length - 1]?.id;

      for (const msg of sorted) {
        // Skip if we already have it (idempotent)
        const existing = await prisma.message.findUnique({
          where: { id: msg.id },
          select: { id: true },
        });
        if (existing) {
          continue;
        }

        const raw = serializeMessage(msg);

        messagesBuffer.push({
          id: msg.id,
          channelId: channel.id,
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
        });

        // Process attachments
        for (const att of msg.attachments.values()) {
          const data = await processAttachment(att, msg.id);
          attachmentBuffer.push({ messageId: msg.id, data });
        }

        // Stickers are treated like images in the UI later; we keep them in raw.
        // Optionally we could also download sticker assets here.

        processed++;

        if (messagesBuffer.length >= DB_FLUSH_EVERY) {
          await flushBuffers(messagesBuffer, attachmentBuffer);
          messagesBuffer = [];
          attachmentBuffer = [];
          await updateProgress();
        }
      }

      // Advance the cursor PAST this batch so we never re-fetch the same range.
      // This is the critical fix that lets long extracts (and resumes) terminate.
      if (isForward) {
        lastId = batchNewestId;
      } else {
        lastId = batchOldestId;
      }

      // Safety: if we got fewer than BATCH_SIZE we reached the end of history
      if (batch.size < BATCH_SIZE) break;
    }

    // Final flush
    if (messagesBuffer.length > 0) {
      await flushBuffers(messagesBuffer, attachmentBuffer);
    }

    await updateProgress(true);

    await prisma.extractionJob.update({
      where: { id: job.id },
      data: {
        status: "completed",
        processedCount: processed,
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
            `Total messages stored: **${processed.toLocaleString()}**`
        )
        .setTimestamp();
      await progressMessage.edit({ embeds: [doneEmbed] }).catch(() => {});
    }

    return { processed, jobId: job.id };
  } catch (err) {
    console.error("[extract] Failed:", err);
    await prisma.extractionJob.update({
      where: { id: job.id },
      data: {
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
        finishedAt: new Date(),
        processedCount: processed,
        lastMessageId: lastId ?? null,
      },
    });

    if (progressMessage) {
      const failEmbed = new EmbedBuilder()
        .setTitle("Extraction failed")
        .setColor(Colors.Red)
        .setDescription(
          `Channel: **#${channel.name}**\n` +
            `Processed before failure: **${processed.toLocaleString()}**\n` +
            `\`\`\`${err instanceof Error ? err.message : String(err)}\`\`\``
        )
        .setTimestamp();
      await progressMessage.edit({ embeds: [failEmbed] }).catch(() => {});
    }

    throw err;
  }
}

async function flushBuffers(
  messages: Prisma.MessageCreateManyInput[],
  attachments: {
    messageId: string;
    data: Awaited<ReturnType<typeof processAttachment>>;
  }[]
) {
  if (messages.length === 0) return;

  await prisma.message.createMany({
    data: messages,
    skipDuplicates: true,
  });

  if (attachments.length > 0) {
    await prisma.attachment.createMany({
      data: attachments.map((a) => ({
        messageId: a.messageId,
        discordUrl: a.data.discordUrl,
        filename: a.data.filename,
        contentType: a.data.contentType,
        size: a.data.size,
        width: a.data.width,
        height: a.data.height,
        storageKey: a.data.storageKey,
        isImage: a.data.isImage,
        isSpoiler: a.data.isSpoiler,
      })),
      skipDuplicates: true,
    });
  }
}
