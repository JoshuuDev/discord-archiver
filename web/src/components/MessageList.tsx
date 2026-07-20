"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  formatDiscordTimestamp,
  MESSAGE_FLAG_HAS_SNAPSHOT,
  MESSAGE_TYPE_CHAT_INPUT_COMMAND,
  MESSAGE_TYPE_CONTEXT_MENU_COMMAND,
  cn,
} from "@/lib/utils";
import {
  discordMarkdownToHtml,
  type DiscordMarkdownOptions,
} from "@/lib/discordMarkdown";
import type { MessageDto } from "@/lib/messages";
import { EmbedCard, type DiscordEmbed } from "./EmbedCard";
import { LazyImage } from "./LazyImage";
import { getGifMediaFromEmbed, isGifProviderEmbed } from "@/lib/gifEmbeds";

interface Props {
  initialMessages: MessageDto[];
  sectionId: string;
  initialHasMore: boolean;
  initialNextCursor: string | null;
}

function Content({
  content,
  mdOpts,
}: {
  content: string;
  mdOpts: DiscordMarkdownOptions;
}) {
  if (!content) return null;
  const html = discordMarkdownToHtml(content, mdOpts);

  // Spoiler click-to-reveal (event delegation)
  return (
    <div
      className="text-[15px] leading-[1.375] text-[var(--discord-text)] break-words discord-content"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const t = e.target as HTMLElement;
        if (t.classList.contains("discord-spoiler")) {
          t.classList.toggle("revealed");
        }
      }}
    />
  );
}

function stripMdLite(
  s: string,
  mentionNames?: {
    users?: Record<string, string>;
    channels?: Record<string, string>;
    roles?: Record<string, string>;
  }
): string {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/\*(.+?)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/\|\|(.+?)\|\|/g, "$1")
    .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, ":$1:")
    .replace(/<@!?(\d+)>/g, (_, id: string) => `@${mentionNames?.users?.[id] || "user"}`)
    .replace(/<@&(\d+)>/g, (_, id: string) => `@${mentionNames?.roles?.[id] || "role"}`)
    .replace(/<#(\d+)>/g, (_, id: string) => `#${mentionNames?.channels?.[id] || "channel"}`)
    .replace(/\n+/g, " ")
    .trim();
}

function interactionInfo(raw: unknown): { userName: string; command: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as {
    interaction?: { name?: string; user?: { username?: string; globalName?: string | null } };
    interactionMetadata?: {
      name?: string | null;
      user?: { username?: string; globalName?: string | null };
    };
  };
  const name =
    r.interaction?.name ||
    r.interactionMetadata?.name ||
    null;
  const user =
    r.interaction?.user?.globalName ||
    r.interaction?.user?.username ||
    r.interactionMetadata?.user?.globalName ||
    r.interactionMetadata?.user?.username ||
    null;
  if (!name && !user) return null;
  return {
    userName: user || "Someone",
    command: name ? (name.startsWith("/") ? name : `/${name}`) : "/command",
  };
}

function messageSnapshots(raw: unknown): {
  authorName: string;
  authorAvatar: string | null;
  content: string;
  embeds: DiscordEmbed[];
  attachments: {
    id: string;
    url: string;
    name?: string;
    contentType?: string | null;
    width?: number | null;
    height?: number | null;
    spoiler?: boolean;
  }[];
}[] {
  if (!raw || typeof raw !== "object") return [];
  const snaps = (raw as { messageSnapshots?: { message?: {
    content?: string;
    author?: { username?: string; globalName?: string | null; avatar?: string | null };
    embeds?: DiscordEmbed[];
    attachments?: {
      id: string;
      url: string;
      name?: string;
      contentType?: string | null;
      width?: number | null;
      height?: number | null;
      spoiler?: boolean;
    }[];
  } }[] }).messageSnapshots;
  if (!Array.isArray(snaps)) return [];
  return snaps
    .map((s) => s.message)
    .filter(Boolean)
    .map((m) => ({
      authorName: m!.author?.globalName || m!.author?.username || "Unknown",
      authorAvatar: m!.author?.avatar ?? null,
      content: m!.content || "",
      embeds: (m!.embeds || []) as DiscordEmbed[],
      attachments: m!.attachments || [],
    }));
}

function embedsFromRaw(raw: unknown): DiscordEmbed[] {
  if (!raw || typeof raw !== "object") return [];
  const embeds = (raw as { embeds?: DiscordEmbed[] }).embeds;
  return Array.isArray(embeds) ? embeds : [];
}

function stickersFromRaw(raw: unknown): { id: string; name: string; url: string }[] {
  if (!raw || typeof raw !== "object") return [];
  const stickers = (raw as { stickers?: { id: string; name: string; url: string }[] }).stickers;
  return Array.isArray(stickers) ? stickers : [];
}

export function MessageList({
  initialMessages,
  sectionId,
  initialHasMore,
  initialNextCursor,
}: Props) {
  const [messages, setMessages] = useState(initialMessages);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [loading, setLoading] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);

  // Reset when section changes
  useEffect(() => {
    setMessages(initialMessages);
    setHasMore(initialHasMore);
    setNextCursor(initialNextCursor);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [sectionId, initialMessages, initialHasMore, initialNextCursor]);

  const loadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/sections/${sectionId}/messages?cursor=${encodeURIComponent(nextCursor)}&limit=50`
      );
      if (!res.ok) throw new Error("Failed to load messages");
      const data = (await res.json()) as {
        messages: MessageDto[];
        nextCursor: string | null;
        hasMore: boolean;
      };
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const add = data.messages.filter((m) => !seen.has(m.id));
        return [...prev, ...add];
      });
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      console.error(err);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [hasMore, nextCursor, sectionId]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { root: listRef.current, rootMargin: "200px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [loadMore, messages.length]);

  const scrollToMessage = useCallback((id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("ring-1", "ring-[var(--discord-accent)]");
      setTimeout(() => {
        el.classList.remove("ring-1", "ring-[var(--discord-accent)]");
      }, 1500);
    }
  }, []);

  if (messages.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-[var(--discord-muted)]">
        No messages in this section yet.
      </div>
    );
  }

  return (
    <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4">
      {messages.map((msg, idx) => {
        const prev = messages[idx - 1];
        const showHeader =
          !prev ||
          prev.authorId !== msg.authorId ||
          new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() >
            7 * 60 * 1000 ||
          Boolean(msg.replyToId) ||
          Boolean(interactionInfo(msg.raw));

        const mdOpts: DiscordMarkdownOptions = {
          emojiUrls: msg.emojiUrls,
          userNames: msg.mentionNames.users,
          roleNames: msg.mentionNames.roles,
          channelNames: msg.mentionNames.channels,
        };

        const embeds = embedsFromRaw(msg.raw);
        const stickers = stickersFromRaw(msg.raw);
        const snaps = messageSnapshots(msg.raw);
        const isForward =
          snaps.length > 0 || (msg.flags & MESSAGE_FLAG_HAS_SNAPSHOT) !== 0;
        const interaction = interactionInfo(msg.raw);
        const isCommand =
          msg.type === MESSAGE_TYPE_CHAT_INPUT_COMMAND ||
          msg.type === MESSAGE_TYPE_CONTEXT_MENU_COMMAND ||
          Boolean(interaction);

        const attUrls = new Set(msg.attachments.map((a) => a.url));
        for (const a of msg.attachments) {
          if (a.discordUrl) attUrls.add(a.discordUrl);
        }
        // Also skip embed images that match attachment CDN paths
        const skipImageUrls = new Set(attUrls);

        const imageAtts = msg.attachments.filter((a) => a.isImage);
        const fileAtts = msg.attachments.filter((a) => !a.isImage);

        return (
          <div
            key={msg.id}
            id={`msg-${msg.id}`}
            className={cn(
              "group relative flex gap-4 py-0.5 px-2 -mx-2 rounded hover:bg-[var(--discord-message-hover)] transition-shadow",
              showHeader ? "mt-4" : ""
            )}
          >
            {showHeader ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={msg.authorAvatar}
                alt=""
                className="w-10 h-10 rounded-full flex-shrink-0 mt-0.5 object-cover"
              />
            ) : (
              <div className="w-10 flex-shrink-0 flex justify-center pt-0.5">
                <span className="text-[10px] text-[var(--discord-muted)] opacity-0 group-hover:opacity-100 leading-5 whitespace-nowrap">
                  {new Date(msg.createdAt).toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            )}

            <div className="min-w-0 flex-1">
              {msg.replyTo && (
                <button
                  type="button"
                  className="discord-reply-bar"
                  onClick={() => scrollToMessage(msg.replyTo!.id)}
                >
                  <span className="text-[var(--discord-muted)] opacity-70">↳</span>
                  <span className="discord-reply-author">{msg.replyTo.authorName}</span>
                  <span className="discord-reply-snippet">
                    {stripMdLite(msg.replyTo.content, msg.mentionNames) || "Attachment"}
                  </span>
                </button>
              )}

              {isCommand && interaction && (
                <div className="discord-interaction-line">
                  <strong>{interaction.userName}</strong>
                  {" used "}
                  <span className="discord-interaction-cmd">{interaction.command}</span>
                </div>
              )}

              {showHeader && (
                <div className="flex items-baseline gap-2 mb-0.5 min-w-0">
                  <span className="font-medium text-white hover:underline cursor-default truncate min-w-0">
                    {msg.authorName}
                    {msg.authorBot && (
                      <span className="ml-1 text-[10px] font-semibold uppercase bg-[var(--discord-accent)] text-white px-1 py-0.5 rounded align-middle">
                        Bot
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-[var(--discord-muted)] whitespace-nowrap flex-shrink-0">
                    {formatDiscordTimestamp(msg.createdAt)}
                  </span>
                </div>
              )}

              {msg.content && <Content content={msg.content} mdOpts={mdOpts} />}

              {imageAtts.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {imageAtts.map((att) => (
                    <LazyImage
                      key={att.id}
                      src={att.url}
                      alt={att.filename}
                      width={att.width}
                      height={att.height}
                      isSpoiler={att.isSpoiler}
                      href={att.url}
                      maxHeight={320}
                    />
                  ))}
                </div>
              )}

              {fileAtts.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {fileAtts.map((att) => (
                    <a
                      key={att.id}
                      href={att.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 bg-[#2b2d31] border border-[#1e1f22] rounded px-3 py-2 text-sm hover:bg-[#35373c]"
                    >
                      <span className="text-2xl">📄</span>
                      <div>
                        <div className="text-[#00a8fc] truncate max-w-[200px]">
                          {att.filename}
                        </div>
                        <div className="text-xs text-[var(--discord-muted)]">
                          {att.contentType || "file"}
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              )}

              {/* Tenor / Giphy / Klipy → full GIF/media like an attachment, not embed chrome */}
              {embeds.some(isGifProviderEmbed) && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {embeds.map((embed, i) => {
                    if (!isGifProviderEmbed(embed)) return null;
                    const media = getGifMediaFromEmbed(embed);
                    if (!media) return null;
                    if (skipImageUrls.has(media.src)) return null;
                    if (media.kind === "video") {
                      return (
                        <video
                          key={`gifv-${i}`}
                          src={media.src}
                          autoPlay
                          loop
                          muted
                          playsInline
                          width={media.width ?? undefined}
                          height={media.height ?? undefined}
                          className="rounded max-h-80 max-w-md object-contain bg-transparent"
                          style={{
                            maxHeight: 320,
                            width: media.width && media.height ? undefined : "auto",
                          }}
                        />
                      );
                    }
                    return (
                      <LazyImage
                        key={`gif-${i}`}
                        src={media.src}
                        alt={embed.provider?.name || embed.title || "GIF"}
                        width={media.width}
                        height={media.height}
                        href={embed.url || media.src}
                        maxHeight={320}
                      />
                    );
                  })}
                </div>
              )}

              {embeds.some((e) => !isGifProviderEmbed(e)) && (
                <div className="mt-1 flex flex-col gap-1">
                  {embeds.map((embed, i) =>
                    isGifProviderEmbed(embed) ? null : (
                      <EmbedCard
                        key={i}
                        embed={embed}
                        mdOpts={mdOpts}
                        skipImageUrls={skipImageUrls}
                      />
                    )
                  )}
                </div>
              )}

              {isForward &&
                snaps.map((snap, i) => (
                  <div key={i} className="discord-forward">
                    <div className="discord-forward-label">Forwarded</div>
                    <div className="flex items-baseline gap-2 mb-0.5">
                      <span className="font-medium text-white text-sm">
                        {snap.authorName}
                      </span>
                    </div>
                    {snap.content && <Content content={snap.content} mdOpts={mdOpts} />}
                    {snap.attachments
                      ?.filter((a) => (a.contentType || "").startsWith("image/"))
                      .map((a) => (
                        <LazyImage
                          key={a.id}
                          src={a.url}
                          alt={a.name || "image"}
                          width={a.width}
                          height={a.height}
                          isSpoiler={a.spoiler}
                          href={a.url}
                          maxHeight={240}
                        />
                      ))}
                    {snap.embeds?.map((e, j) => {
                      if (isGifProviderEmbed(e)) {
                        const media = getGifMediaFromEmbed(e);
                        if (!media) return null;
                        if (media.kind === "video") {
                          return (
                            <video
                              key={j}
                              src={media.src}
                              autoPlay
                              loop
                              muted
                              playsInline
                              className="rounded max-h-60 max-w-md object-contain mt-1"
                            />
                          );
                        }
                        return (
                          <LazyImage
                            key={j}
                            src={media.src}
                            alt={e.provider?.name || "GIF"}
                            width={media.width}
                            height={media.height}
                            href={e.url || media.src}
                            maxHeight={240}
                          />
                        );
                      }
                      return <EmbedCard key={j} embed={e} mdOpts={mdOpts} />;
                    })}
                  </div>
                ))}

              {stickers.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-2">
                  {stickers.map((s) => (
                    <LazyImage
                      key={s.id}
                      src={s.url}
                      alt={s.name}
                      width={160}
                      height={160}
                      maxHeight={160}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}

      <div ref={sentinelRef} className="h-8 flex items-center justify-center py-4">
        {loading && (
          <div className="flex items-center gap-2 text-sm text-[var(--discord-muted)]">
            <span className="inline-block w-4 h-4 border-2 border-[var(--discord-muted)] border-t-transparent rounded-full animate-spin" />
            Loading more…
          </div>
        )}
        {!hasMore && messages.length > 0 && (
          <span className="text-xs text-[var(--discord-muted)] opacity-60">
            End of section
          </span>
        )}
      </div>
    </div>
  );
}
