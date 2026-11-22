"use client";

/**
 * The reader's message body, shared by the reader (MessageList) and the search
 * results panel (SearchResultRow).
 *
 * Everything here is presentational: markdown text, image/video/file
 * attachments, embeds, stickers and the reply bar. Anything that depends on
 * reader state (selection, grouping, scroll, context menus, snapshots) stays in
 * MessageList — extracting only this keeps "search results look like the
 * reader" true by construction instead of by copy-paste.
 */
import { useMemo, useState } from "react";
import { z } from "zod";
import {
  discordMarkdownToHtml,
  type DiscordMarkdownOptions,
} from "@/lib/discordMarkdown";
import type { MessageAttachmentDto, ReplyPreviewDto } from "@/lib/messages";
import { getGifMediaFromEmbed, isGifProviderEmbed } from "@/lib/gifEmbeds";
import { isVideoAttachment } from "@/lib/videoEmbed";
import { EmbedCard, type DiscordEmbed } from "./EmbedCard";
import { LazyImage } from "./LazyImage";
import type { InspectImageInfo } from "./ImageInspect";

/** Embeds on a message's raw snapshot (already-extracted JSON). */
export function embedsFromRaw<T>(raw: T): DiscordEmbed[] {
  const parsed = z
    .object({ embeds: z.array(z.unknown()).optional() })
    .catch({})
    .parse(raw);
  // SAFETY: embed JSON comes from the extractor's discord.js toJSON() output;
  // EmbedCard reads only optional fields, so unknown entries degrade safely.
  return parsed.embeds ? (parsed.embeds as DiscordEmbed[]) : [];
}

/** Stickers on a message's raw snapshot. */
export function stickersFromRaw<T>(raw: T): { id: string; name: string; url: string }[] {
  const parsed = z
    .object({ stickers: z.array(z.unknown()).optional() })
    .catch({})
    .parse(raw);
  const stickers = parsed.stickers;
  if (!Array.isArray(stickers)) return [];
  // SAFETY: sticker JSON comes from the extractor's discord.js toJSON()
  // output; the renderer reads only id/name/url, tolerating odd shapes.
  return stickers as { id: string; name: string; url: string }[];
}

/** Rendered Discord markdown, with click-to-reveal spoilers. */
export function MessageContentBody({
  content,
  mdOpts,
}: {
  content: string;
  mdOpts: DiscordMarkdownOptions;
}) {
  // Same content + same lookups (the reader passes one options object for the
  // whole page) means the same HTML: a code-block-heavy session used to
  // re-render every message's markdown on every list render.
  const html = useMemo(
    () => (content ? discordMarkdownToHtml(content, mdOpts) : ""),
    [content, mdOpts]
  );

  if (!content) return null;

  return (
    <div
      className="text-[15px] leading-[1.375] text-[var(--discord-text)] break-words discord-content"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const t = e.target;
        if (!(t instanceof HTMLElement)) return;
        if (t.classList.contains("discord-spoiler")) {
          t.classList.toggle("revealed");
        }
      }}
    />
  );
}

/**
 * Tenor / Giphy / Klipy GIFs render as media, not as embed chrome.
 */
export function GifEmbedMedia({
  embed,
  createdAt,
  onInspect,
}: {
  embed: DiscordEmbed;
  createdAt: string;
  onInspect: (info: InspectImageInfo) => void;
}) {
  const media = getGifMediaFromEmbed(embed);
  const fallbackUrl = embed.url || media?.src || "";
  const [dead, setDead] = useState(!media && Boolean(fallbackUrl));
  const filename = `${(embed.provider?.name || "gif").toLowerCase()}.gif`;

  if (dead || !media) {
    if (!fallbackUrl) return null;
    return (
      <div className="bg-[#2b2d31] border border-[#1e1f22] rounded px-3 py-2 max-w-full">
        <a
          href={fallbackUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#00a8fc] break-all text-sm"
        >
          {fallbackUrl}
        </a>
        <div className="text-xs text-[var(--discord-muted)]">
          Image possibly removed
        </div>
      </div>
    );
  }

  if (media.kind === "video") {
    return (
      <video
        src={media.src}
        autoPlay
        loop
        muted
        playsInline
        width={media.width ?? undefined}
        height={media.height ?? undefined}
        className="rounded max-h-80 max-w-full sm:max-w-md object-contain bg-transparent cursor-zoom-in"
        style={{ maxHeight: 320 }}
        onError={() => setDead(true)}
        onClick={() =>
          onInspect({
            src: media.src,
            filename,
            createdAt,
            width: media.width,
            height: media.height,
            size: null,
          })
        }
      />
    );
  }

  return (
    <button
      type="button"
      className="p-0 border-0 bg-transparent cursor-zoom-in max-w-full"
      onClick={() =>
        onInspect({
          src: media.src,
          filename,
          createdAt,
          width: media.width,
          height: media.height,
          size: null,
        })
      }
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={media.src}
        alt={embed.provider?.name || embed.title || "GIF"}
        width={media.width ?? undefined}
        height={media.height ?? undefined}
        className="rounded max-h-80 max-w-full object-contain"
        style={{ maxHeight: 320 }}
        onError={() => setDead(true)}
      />
    </button>
  );
}

/**
 * Image grid, inline video and file cards for a message's attachments.
 * `compact` shrinks media for the search panel, where 25 rows can be on screen.
 */
export function MessageMedia({
  attachments,
  createdAt,
  onInspect,
  compact = false,
}: {
  attachments: MessageAttachmentDto[];
  createdAt: string;
  onInspect: (info: InspectImageInfo) => void;
  compact?: boolean;
}) {
  const imageAtts = attachments.filter((a) => a.isImage);
  const videoAtts = attachments.filter(
    (a) => !a.isImage && isVideoAttachment(a.contentType, a.filename)
  );
  const fileAtts = attachments.filter(
    (a) => !a.isImage && !isVideoAttachment(a.contentType, a.filename)
  );
  const maxImageHeight = compact ? 160 : 320;

  return (
    <>
      {imageAtts.length > 0 && (
        <div className="mt-1 grid grid-cols-2 sm:grid-cols-3 gap-2">
          {imageAtts.map((att) => (
            <button
              key={att.id}
              type="button"
              data-track="attachment-open"
              className="block w-full min-w-0 text-left p-0 border-0 bg-transparent cursor-zoom-in"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onInspect({
                  // The lightbox shows the original object, never the copy the
                  // grid paints: that is the "view it at full size" path.
                  src: att.url,
                  filename: att.filename,
                  createdAt,
                  width: att.width,
                  height: att.height,
                  size: att.size,
                  // Plays the looping copy in the lightbox when there is one.
                  videoSrc: att.videoUrl ?? null,
                });
              }}
            >
              <LazyImage
                src={att.displayUrl}
                alt={att.filename}
                width={att.width}
                height={att.height}
                isSpoiler={att.isSpoiler}
                maxHeight={maxImageHeight}
                videoSrc={att.videoUrl ?? null}
                poster={att.posterUrl ?? null}
              />
            </button>
          ))}
        </div>
      )}

      {videoAtts.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-2">
          {videoAtts.map((att) => (
            <video
              key={att.id}
              src={att.url}
              controls
              playsInline
              preload={compact ? "none" : "metadata"}
              className="discord-inline-video"
              width={att.width ?? undefined}
              height={att.height ?? undefined}
            >
              <a href={att.url} target="_blank" rel="noopener noreferrer">
                {att.filename}
              </a>
            </video>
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
                <div className="text-[#00a8fc] truncate max-w-[min(200px,50vw)] sm:max-w-[200px]">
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
    </>
  );
}

/**
 * GIF-provider media plus ordinary embed cards. `skipImageUrls` drops embed
 * images that are really the message's own attachments.
 */
export function MessageEmbeds({
  embeds,
  mdOpts,
  createdAt,
  onInspect,
  skipImageUrls,
}: {
  embeds: DiscordEmbed[];
  mdOpts: DiscordMarkdownOptions;
  createdAt: string;
  onInspect: (info: InspectImageInfo) => void;
  skipImageUrls?: Set<string>;
}) {
  if (embeds.length === 0) return null;

  return (
    <>
      {embeds.some(isGifProviderEmbed) && (
        <div className="mt-1 flex flex-wrap gap-2">
          {embeds.map((embed, i) => {
            if (!isGifProviderEmbed(embed)) return null;
            const media = getGifMediaFromEmbed(embed);
            if (media && skipImageUrls?.has(media.src)) return null;
            return (
              <GifEmbedMedia
                key={`gif-${i}`}
                embed={embed}
                createdAt={createdAt}
                onInspect={onInspect}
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
    </>
  );
}

/** Stickers, rendered at their native-ish size like the reader does. */
export function MessageStickers({
  stickers,
}: {
  stickers: { id: string; name: string; url: string }[];
}) {
  if (stickers.length === 0) return null;
  return (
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
  );
}

/** The "replying to" bar above a message. */
export function MessageReplyBar({
  replyTo,
  preview,
  onJump,
}: {
  replyTo: ReplyPreviewDto;
  /** Preview text, already stripped of markdown by the caller. */
  preview: string;
  onJump: () => void;
}) {
  if (replyTo.hidden) {
    return (
      <div className="discord-reply-bar cursor-default">
        <span className="text-[var(--discord-muted)] opacity-70">↳</span>
        <span className="discord-reply-snippet italic">Message hidden</span>
      </div>
    );
  }
  return (
    <button type="button" className="discord-reply-bar" onClick={onJump}>
      <span className="text-[var(--discord-muted)] opacity-70">↳</span>
      <span className="discord-reply-author">{replyTo.authorName}</span>
      <span className="discord-reply-snippet">{preview || "Attachment"}</span>
    </button>
  );
}
