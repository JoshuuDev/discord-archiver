"use client";

/**
 * One search hit, rendered like a reader message.
 *
 * Deliberately NOT grouped like the reader (no "continued from" rows): every
 * result is its own message that the reader must be able to open, so each row
 * carries its own author/timestamp header. The body comes from
 * MessageContentView, the same components MessageList uses.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { formatDiscordTimestamp } from "@/lib/utils";
import { markSearchHits } from "@/lib/searchHighlightDom";
import { hasSearchTerm } from "@/lib/searchHighlight";
import { stripMdLite } from "@/lib/messageText";
import type { DiscordMarkdownOptions } from "@/lib/discordMarkdown";
import type { SearchResultItem } from "./SearchPanelContext";
import {
  MessageContentBody,
  MessageEmbeds,
  MessageMedia,
  MessageReplyBar,
  MessageStickers,
  embedsFromRaw,
  stickersFromRaw,
} from "./MessageContentView";
import { ImageInspect, type InspectImageInfo } from "./ImageInspect";
import { getGifMediaFromEmbed, isGifProviderEmbed } from "@/lib/gifEmbeds";

interface Props {
  item: SearchResultItem;
  /** Keywords the search matched, for marking them in the rendered body. */
  terms: string[];
  /** Open the message in the reader. */
  onOpen: () => void;
  /** False on touch layouts, where a tap should just open the message. */
  interactiveMedia?: boolean;
}

export function SearchResultRow({
  item,
  terms,
  onOpen,
  interactiveMedia = true,
}: Props) {
  const { message } = item;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [inspectImage, setInspectImage] = useState<InspectImageInfo | null>(null);

  const mdOpts: DiscordMarkdownOptions = {
    emojiUrls: message.emojiUrls,
    userNames: message.mentionNames.users,
    roleNames: message.mentionNames.roles,
    channelNames: message.mentionNames.channels,
  };

  // Mark the matched words after the markdown is in the DOM — the source cannot
  // be tagged without changing how it renders.
  useEffect(() => {
    if (bodyRef.current) markSearchHits(bodyRef.current, terms);
  }, [message.id, message.content, terms]);

  const embeds = embedsFromRaw(message.raw);
  const stickers = stickersFromRaw(message.raw);
  const gifEmbeds = embeds.filter(isGifProviderEmbed);
  const gifMediaUrls = new Set(
    gifEmbeds
      .map((embed) => getGifMediaFromEmbed(embed)?.src)
      .filter((src): src is string => Boolean(src))
  );
  const skipImageUrls = new Set(
    gifMediaUrls.size > 0 || message.attachments.length > 0
      ? [
          ...message.attachments.map((a) => a.url),
          ...message.attachments.map((a) => a.discordUrl),
          ...gifMediaUrls,
        ]
      : []
  );

  const filenameMatched =
    message.attachments.length > 0 &&
    message.attachments.some((a) => hasSearchTerm(a.filename, terms));

  const mediaProps = {
    attachments: message.attachments,
    createdAt: message.createdAt,
    onInspect: interactiveMedia ? setInspectImage : () => onOpen(),
    compact: true,
  };

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        data-track="search-result"
        data-message-id={message.id}
        data-section-id={item.sectionId}
        aria-label={`Search result by ${message.authorName}, ${formatDiscordTimestamp(
          message.createdAt
        )}`}
        onClick={(e) => {
          // Interactive content inside a row keeps its own behaviour.
          if (e.target instanceof Element && e.target.closest("a, video, button, img")) return;
          onOpen();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        }}
        className="w-full text-left px-3 py-2.5 hover:bg-[var(--discord-hover)] border-b border-black/10 last:border-0 cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--discord-focus-ring)]"
      >
        <div className="flex items-start gap-2 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={message.authorAvatar}
            alt=""
            className="w-8 h-8 rounded-full flex-shrink-0 object-cover mt-0.5"
            onError={(e) => {
              // Same safety net as the reader: a dead URL falls back to Discord's
              // always-available default avatar.
              const img = e.currentTarget;
              if (img.src.includes("cdn.discordapp.com/embed/avatars/")) return;
              img.src = `https://cdn.discordapp.com/embed/avatars/${Number(
                BigInt(message.authorId) % BigInt(5)
              )}.png`;
            }}
          />

          {/*
            Body column. Its left edge is exactly where the display name starts,
            so message text, images and embeds line up with the name (Discord's
            layout) instead of running back under the avatar.
          */}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-medium text-heading truncate">
                {message.authorName}
              </span>
              {message.authorBot && (
                <span className="text-[9px] font-semibold uppercase bg-[var(--discord-accent)] text-white px-1 rounded flex-shrink-0">
                  Bot
                </span>
              )}
              <span className="text-[10px] text-[var(--discord-muted)] ml-auto flex-shrink-0">
                {formatDiscordTimestamp(message.createdAt)}
              </span>
            </div>

            {message.replyTo && (
              <MessageReplyBar
                replyTo={message.replyTo}
                preview={stripMdLite(message.replyTo.content, message.mentionNames)}
                onJump={onOpen}
              />
            )}

            <div className={expanded ? "" : "line-clamp-6"}>
              <div ref={bodyRef}>
                {message.content && (
                  <MessageContentBody content={message.content} mdOpts={mdOpts} />
                )}
              </div>
              <MessageMedia {...mediaProps} />
              <MessageEmbeds
                embeds={embeds}
                mdOpts={mdOpts}
                createdAt={message.createdAt}
                onInspect={mediaProps.onInspect}
                skipImageUrls={skipImageUrls}
              />
              <MessageStickers stickers={stickers} />
            </div>

            {(message.content.length > 280 || filenameMatched) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((v) => !v);
                }}
                className="mt-1 inline-flex items-center gap-1 text-[11px] text-[#00a8fc] hover:underline"
              >
                {expanded ? (
                  <>
                    <ChevronUp className="w-3 h-3" aria-hidden /> Show less
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3 h-3" aria-hidden /> Show more
                  </>
                )}
              </button>
            )}

            {filenameMatched && (
              <div className="mt-1 text-[10px] text-[var(--discord-muted)]">
                matched in filename:{" "}
                {message.attachments
                  .filter((a) => hasSearchTerm(a.filename, terms))
                  .map((a) => a.filename)
                  .join(", ")}
              </div>
            )}

            {/* Bottom right of the result: reactions (when sorted by them) and
                the session it came from. */}
            {((item.reactionCount != null && item.reactionCount > 0) ||
              item.sectionName) && (
              <div className="mt-1.5 flex items-center justify-end gap-2 text-[10px] text-[var(--discord-muted)]">
                {item.reactionCount != null && item.reactionCount > 0 && (
                  <span className="flex-shrink-0">
                    {item.reactionCount} reaction
                    {item.reactionCount === 1 ? "" : "s"}
                  </span>
                )}
                {item.sectionName && (
                  <span className="truncate max-w-[70%]">#{item.sectionName}</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {inspectImage && (
        <ImageInspect
          image={inspectImage}
          onClose={() => setInspectImage(null)}
        />
      )}
    </>
  );
}
