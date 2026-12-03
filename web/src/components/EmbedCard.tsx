"use client";

import { discordMarkdownToHtml, type DiscordMarkdownOptions } from "@/lib/discordMarkdown";
import {
  isDirectVideoUrl,
  parseProviderVideoUrl,
  providerEmbedSrc,
} from "@/lib/videoEmbed";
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
  video?: {
    url?: string;
    proxy_url?: string;
    proxyURL?: string;
    width?: number;
    height?: number;
  } | null;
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

function resolveVideoSrc(embed: DiscordEmbed): string | null {
  const v = embed.video;
  if (!v) return null;
  const candidates = [v.proxy_url, v.proxyURL, v.url].filter(
    (u): u is string => Boolean(u)
  );
  for (const c of candidates) {
    if (isDirectVideoUrl(c)) return c;
  }
  // Some Discord gifv / video embeds use proxy without a clear extension
  return candidates[0] || null;
}

function InlineVideoPlayer({ embed }: { embed: DiscordEmbed }) {
  // Prefer known provider iframes (YouTube / Vimeo) from page or video URL
  const provider =
    parseProviderVideoUrl(embed.url) ||
    parseProviderVideoUrl(embed.video?.url) ||
    parseProviderVideoUrl(embed.video?.proxy_url) ||
    parseProviderVideoUrl(embed.video?.proxyURL);

  if (provider) {
    const src = providerEmbedSrc(provider);
    const w = embed.video?.width ?? 400;
    const h = embed.video?.height ?? 225;
    return (
      <div className="discord-embed-video">
        <iframe
          src={src}
          title={embed.title || "Video"}
          width={w}
          height={h}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          style={{
            aspectRatio: w && h ? `${w} / ${h}` : "16 / 9",
            maxHeight: 320,
          }}
        />
      </div>
    );
  }

  const direct = resolveVideoSrc(embed);
  if (direct && (isDirectVideoUrl(direct) || embed.type === "gifv" || embed.type === "video")) {
    const w = embed.video?.width;
    const h = embed.video?.height;
    return (
      <div className="discord-embed-video">
        <video
          src={direct}
          controls
          playsInline
          preload="metadata"
          width={w ?? undefined}
          height={h ?? undefined}
          style={{
            maxHeight: 320,
            width: "100%",
            aspectRatio: w && h ? `${w} / ${h}` : undefined,
          }}
        />
      </div>
    );
  }

  // Last resort: external link (no playable source)
  if (embed.video?.url || embed.url) {
    const href = embed.video?.url || embed.url!;
    return (
      <div className="discord-embed-image mt-2">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#00a8fc] text-sm"
        >
          Open video
        </a>
      </div>
    );
  }

  return null;
}

export function EmbedCard({ embed, mdOpts, skipImageUrls }: Props) {
  const imageUrl = embed.image?.url;
  const thumbUrl = embed.thumbnail?.url;
  const authorIcon = embed.author?.icon_url || embed.author?.iconURL;
  const footerIcon = embed.footer?.icon_url || embed.footer?.iconURL;

  const provider =
    parseProviderVideoUrl(embed.url) ||
    parseProviderVideoUrl(embed.video?.url) ||
    parseProviderVideoUrl(embed.video?.proxy_url) ||
    parseProviderVideoUrl(embed.video?.proxyURL);

  const directVideo = resolveVideoSrc(embed);
  const canPlayInline = Boolean(
    provider ||
      (directVideo &&
        (isDirectVideoUrl(directVideo) ||
          embed.type === "gifv" ||
          embed.type === "video"))
  );
  const hasVideoField = Boolean(
    embed.video?.url || embed.video?.proxy_url || embed.video?.proxyURL || provider
  );

  // When an inline player is available, skip duplicate still images / thumbs
  const showImage =
    Boolean(imageUrl) &&
    !skipImageUrls?.has(imageUrl!) &&
    !canPlayInline;

  // Pure image/gif embeds (Tenor etc.) still show useful provider + image
  const hasText =
    embed.title ||
    embed.description ||
    embed.author?.name ||
    (embed.fields && embed.fields.length > 0) ||
    embed.footer?.text;

  if (!hasText && !showImage && !thumbUrl && !hasVideoField) {
    return null;
  }

  const showThumb = Boolean(thumbUrl) && !showImage && !canPlayInline;

  return (
    <div
      className="discord-embed"
      data-colored={embed.color != null ? "" : undefined}
      style={
        embed.color != null
          ? ({ "--embed-color": colorCss(embed.color) } as React.CSSProperties)
          : undefined
      }
    >
      <div className="discord-embed-inner">
        {embed.provider?.name && (
          <div className="discord-embed-provider">{embed.provider.name}</div>
        )}
        {embed.author?.name && (
          <div className="discord-embed-author">
            {authorIcon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={authorIcon}
                alt=""
                onError={(e) => {
                  // Hide dead icons (CDN URLs can 404) instead of a broken image
                  e.currentTarget.style.display = "none";
                }}
              />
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
        {hasVideoField && <InlineVideoPlayer embed={embed} />}
        {(embed.footer?.text || embed.timestamp) && (
          <div className="discord-embed-footer">
            {footerIcon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={footerIcon}
                alt=""
                className="w-5 h-5 rounded-full"
                onError={(e) => {
                  // Hide dead icons (CDN URLs can 404) instead of a broken image
                  e.currentTarget.style.display = "none";
                }}
              />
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
      {showThumb && thumbUrl && (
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
