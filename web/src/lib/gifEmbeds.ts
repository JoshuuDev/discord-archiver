import type { DiscordEmbed } from "@/components/EmbedCard";

const GIF_PROVIDER_NAMES = ["tenor", "giphy", "klipy", "clipy"];

const GIF_HOST_RE =
  /(?:^|\.)(?:tenor\.com|giphy\.com|gph\.is|media\.tenor\.com|c\.tenor\.com|media\d*\.giphy\.com|i\.giphy\.com|klipy\.com|cdn\.klipy\.com)/i;

function urlsFromEmbed(embed: DiscordEmbed): string[] {
  return [
    embed.url,
    embed.provider?.url,
    embed.image?.url,
    embed.video?.url,
    embed.thumbnail?.url,
  ].filter((u): u is string => Boolean(u));
}

/**
 * True for Tenor / Giphy / Klipy (and similar) GIF embeds Discord unfurls from links.
 */
export function isGifProviderEmbed(embed: DiscordEmbed): boolean {
  const type = embed.type?.toLowerCase();
  if (type === "gifv" || type === "image") {
    const name = (embed.provider?.name || "").toLowerCase();
    if (GIF_PROVIDER_NAMES.some((p) => name.includes(p))) return true;
    if (urlsFromEmbed(embed).some((u) => GIF_HOST_RE.test(safeHost(u)))) return true;
  }

  const name = (embed.provider?.name || "").toLowerCase();
  if (GIF_PROVIDER_NAMES.some((p) => name.includes(p))) return true;

  return urlsFromEmbed(embed).some((u) => GIF_HOST_RE.test(safeHost(u)));
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export interface GifMedia {
  src: string;
  width: number | null;
  height: number | null;
  /** mp4/webm gifv → use <video>; otherwise <img> */
  kind: "image" | "video";
}

/** Hide raw Tenor / Giphy / Klipy URLs when the GIF itself is shown. */
export function stripGifProviderUrls(content: string): string {
  return content
    .replace(
      /https?:\/\/[^\s<>]*?(?:tenor\.com|giphy\.com|gph\.is|klipy\.com|clipy\.com)[^\s<>]*/gi,
      ""
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Best media URL to show a provider GIF full-size (like Discord's inline GIF).
 * Prefer animated image; fall back to muted looping video for gifv MP4s; then thumbnail.
 */
export function getGifMediaFromEmbed(embed: DiscordEmbed): GifMedia | null {
  const image = embed.image;
  if (image?.url) {
    return {
      src: image.url,
      width: image.width ?? null,
      height: image.height ?? null,
      kind: "image",
    };
  }

  const video = embed.video;
  if (video?.url) {
    const lower = video.url.toLowerCase().split("?")[0];
    if (lower.endsWith(".gif") || lower.endsWith(".webp") || lower.endsWith(".png")) {
      return {
        src: video.url,
        width: video.width ?? null,
        height: video.height ?? null,
        kind: "image",
      };
    }
    return {
      src: video.url,
      width: video.width ?? null,
      height: video.height ?? null,
      kind: "video",
    };
  }

  const thumb = embed.thumbnail;
  if (thumb?.url) {
    return {
      src: thumb.url,
      width: thumb.width ?? null,
      height: thumb.height ?? null,
      kind: "image",
    };
  }

  return null;
}
