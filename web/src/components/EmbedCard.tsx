"use client";

import { discordMarkdownToHtml, type DiscordMarkdownOptions } from "@/lib/discordMarkdown";
import { LazyImage } from "./LazyImage";

export interface DiscordEmbed {
  type?: string | null;
  title?: string | null;
  description?: string | null;
  url?: string | null;
  color?: number | null;
  timestamp?: string | null;
  footer?: { text?: string; icon_url?: string; iconURL?: string } | null;
  image?: { url?: string; width?: number; height?: number } | null;
  thumbnail?: { url?: string; width?: number; height?: number } | null;
  author?: {
    name?: string;
    url?: string;
    icon_url?: string;
    iconURL?: string;
  } | null;
  fields?: { name: string; value: string; inline?: boolean }[] | null;
  provider?: { name?: string; url?: string } | null;
  video?: { url?: string; width?: number; height?: number } | null;
}

interface Props {
  embed: DiscordEmbed;
  mdOpts?: DiscordMarkdownOptions;
  /** Skip image URLs already shown as attachments */
  skipImageUrls?: Set<string>;
}

function colorCss(color?: number | null): string {
  if (color == null) return "#202225";
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`;
}

function md(html: string | null | undefined, opts?: DiscordMarkdownOptions) {
  if (!html) return null;
  return (
    <span
      className="discord-content"
      dangerouslySetInnerHTML={{ __html: discordMarkdownToHtml(html, opts) }}
    />
  );
}

export function EmbedCard({ embed, mdOpts, skipImageUrls }: Props) {
  const imageUrl = embed.image?.url;
  const showImage = imageUrl && !skipImageUrls?.has(imageUrl);
  const thumbUrl = embed.thumbnail?.url;
  const authorIcon = embed.author?.icon_url || embed.author?.iconURL;
  const footerIcon = embed.footer?.icon_url || embed.footer?.iconURL;

  // Pure image/gif embeds (Tenor etc.) still show useful provider + image
  const hasText =
    embed.title ||
    embed.description ||
    embed.author?.name ||
    (embed.fields && embed.fields.length > 0) ||
    embed.footer?.text;

  if (!hasText && !showImage && !thumbUrl && !embed.video?.url) {
    return null;
  }

  return (
    <div className="discord-embed" style={{ borderLeftColor: colorCss(embed.color) }}>
      <div className="discord-embed-inner">
        {embed.provider?.name && (
          <div className="discord-embed-provider">{embed.provider.name}</div>
        )}
        {embed.author?.name && (
          <div className="discord-embed-author">
            {authorIcon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={authorIcon} alt="" />
            )}
            {embed.author.url ? (
              <a href={embed.author.url} target="_blank" rel="noopener noreferrer">
                {embed.author.name}
              </a>
            ) : (
              <span>{embed.author.name}</span>
            )}
          </div>
        )}
        {embed.title && (
          <div className="discord-embed-title">
            {embed.url ? (
              <a href={embed.url} target="_blank" rel="noopener noreferrer">
                {embed.title}
              </a>
            ) : (
              embed.title
            )}
          </div>
        )}
        {embed.description && (
          <div className="discord-embed-description">{md(embed.description, mdOpts)}</div>
        )}
        {embed.fields && embed.fields.length > 0 && (
          <div className="discord-embed-fields">
            {embed.fields.map((f, i) => (
              <div
                key={i}
                className={`discord-embed-field${f.inline ? " inline" : ""}`}
              >
                <div className="discord-embed-field-name">{md(f.name, mdOpts)}</div>
                <div className="discord-embed-field-value">{md(f.value, mdOpts)}</div>
              </div>
            ))}
          </div>
        )}
        {showImage && imageUrl && (
          <div className="discord-embed-image">
            <LazyImage
              src={imageUrl}
              alt={embed.title || "embed"}
              width={embed.image?.width}
              height={embed.image?.height}
              href={imageUrl}
              maxHeight={300}
            />
          </div>
        )}
        {embed.video?.url && !showImage && (
          <div className="discord-embed-image mt-2">
            <a
              href={embed.video.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#00a8fc] text-sm"
            >
              Open video / GIF
            </a>
          </div>
        )}
        {(embed.footer?.text || embed.timestamp) && (
          <div className="discord-embed-footer">
            {footerIcon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={footerIcon} alt="" className="w-5 h-5 rounded-full" />
            )}
            <span>
              {embed.footer?.text}
              {embed.footer?.text && embed.timestamp ? " • " : ""}
              {embed.timestamp
                ? new Date(embed.timestamp).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                : null}
            </span>
          </div>
        )}
      </div>
      {thumbUrl && !showImage && (
        <div className="discord-embed-thumb">
          <LazyImage
            src={thumbUrl}
            alt=""
            width={embed.thumbnail?.width ?? 80}
            height={embed.thumbnail?.height ?? 80}
            maxHeight={80}
            href={thumbUrl}
          />
        </div>
      )}
    </div>
  );
}
