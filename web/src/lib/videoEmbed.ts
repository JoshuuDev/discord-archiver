/**
 * Helpers for inline video: direct media files and known provider embeds.
 */

const VIDEO_EXT_RE = /\.(mp4|webm|mov|ogg|m4v)(?:$|\?)/i;

export function isDirectVideoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const path = new URL(url).pathname;
    return VIDEO_EXT_RE.test(path);
  } catch {
    return VIDEO_EXT_RE.test(url);
  }
}

export function isVideoAttachment(
  contentType: string | null | undefined,
  filename: string | null | undefined
): boolean {
  if ((contentType || "").toLowerCase().startsWith("video/")) return true;
  if (filename && VIDEO_EXT_RE.test(filename)) return true;
  return false;
}

export type ProviderEmbed =
  | { kind: "youtube"; id: string }
  | { kind: "vimeo"; id: string };

export function parseProviderVideoUrl(
  url: string | null | undefined
): ProviderEmbed | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();

  // YouTube
  if (host === "youtu.be") {
    const id = u.pathname.replace(/^\//, "").split("/")[0];
    if (id) return { kind: "youtube", id };
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    if (u.pathname.startsWith("/embed/")) {
      const id = u.pathname.slice("/embed/".length).split("/")[0];
      if (id) return { kind: "youtube", id };
    }
    if (u.pathname.startsWith("/shorts/")) {
      const id = u.pathname.slice("/shorts/".length).split("/")[0];
      if (id) return { kind: "youtube", id };
    }
    const v = u.searchParams.get("v");
    if (v) return { kind: "youtube", id: v };
  }
  if (host === "youtube-nocookie.com") {
    if (u.pathname.startsWith("/embed/")) {
      const id = u.pathname.slice("/embed/".length).split("/")[0];
      if (id) return { kind: "youtube", id };
    }
  }

  // Vimeo
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    // player.vimeo.com/video/123 or vimeo.com/123
    const id =
      parts[0] === "video" ? parts[1] : parts.find((p) => /^\d+$/.test(p));
    if (id && /^\d+$/.test(id)) return { kind: "vimeo", id };
  }

  return null;
}

export function providerEmbedSrc(embed: ProviderEmbed): string {
  if (embed.kind === "youtube") {
    return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(embed.id)}`;
  }
  return `https://player.vimeo.com/video/${encodeURIComponent(embed.id)}`;
}
