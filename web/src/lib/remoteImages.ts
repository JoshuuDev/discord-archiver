import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";

/**
 * Params that describe how a host renders or authorises a URL, not which file it
 * is: Discord CDN expiry signatures (`ex`/`is`/`hm`) and resizing hints. The bot
 * strips exactly the same set before storing a copy (`bot/src/remoteImages.ts`) —
 * if the two lists ever disagree, the reader stops finding copies it actually has,
 * so the pair is covered by tests on both sides.
 */
const VOLATILE_PARAMS = new Set([
  "ex",
  "is",
  "hm",
  "width",
  "height",
  "quality",
  "format",
  "size",
]);

export function canonicalImageUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url.trim();
  }
  u.host = u.host.toLowerCase();
  u.hash = "";
  const kept = [...u.searchParams.entries()]
    .filter(([k]) => !VOLATILE_PARAMS.has(k.toLowerCase()))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  u.search = "";
  for (const [k, v] of kept) u.searchParams.append(k, v);
  return u.toString();
}

function mediaUrl(embed: unknown, field: string): string | null {
  if (!embed || typeof embed !== "object") return null;
  const media = (embed as Record<string, unknown>)[field];
  if (!media || typeof media !== "object") return null;
  const url = (media as Record<string, unknown>).url;
  return typeof url === "string" && url.length > 0 ? url : null;
}

function mediaProxyUrl(embed: unknown, field: string): string | null {
  if (!embed || typeof embed !== "object") return null;
  const media = (embed as Record<string, unknown>)[field];
  if (!media || typeof media !== "object") return null;
  const url = (media as Record<string, unknown>).proxy_url;
  return typeof url === "string" && url.length > 0 ? url : null;
}

/**
 * The image URLs a reader actually paints out of an embed card, plus Discord's
 * proxy form of each. The proxy is worth looking up: when the original host has
 * deleted the file, the proxy copy is often the only one left, which is how a
 * Tenor thumbnail from 2020 is still recoverable today.
 */
export function collectEmbedImageUrls(raw: unknown): string[] {
  const embeds = (raw as { embeds?: unknown } | null | undefined)?.embeds;
  if (!Array.isArray(embeds)) return [];
  const out: string[] = [];
  for (const embed of embeds) {
    for (const field of ["image", "thumbnail", "video"]) {
      const url = mediaUrl(embed, field);
      if (url) out.push(canonicalImageUrl(url));
      const proxy = mediaProxyUrl(embed, field);
      if (proxy) out.push(canonicalImageUrl(proxy));
    }
  }
  return out;
}

/**
 * Canonical URL → MinIO URL for every linked image on the page that has a stored
 * copy. One query per page load; an image without a row keeps its original URL.
 */
export async function loadRemoteImageMap(
  raws: unknown[]
): Promise<Map<string, string>> {
  const wanted = new Set<string>();
  for (const raw of raws) {
    for (const url of collectEmbedImageUrls(raw)) wanted.add(url);
  }
  const map = new Map<string, string>();
  if (wanted.size === 0) return map;

  const rows = await prisma.remoteImage.findMany({
    where: { url: { in: [...wanted] }, storageKey: { not: null } },
    select: { url: true, storageKey: true },
  });
  for (const row of rows) {
    const minio = getMinioUrl(row.storageKey, "attachments");
    if (minio) map.set(row.url, minio);
  }
  return map;
}

/**
 * Point an embed's media at the stored copies. When the animated file itself is
 * gone but a still was copied, the video URL is dropped so the reader falls
 * through to the still instead of showing a dead player.
 */
export function rewriteEmbedImageUrls(
  embeds: unknown,
  map: Map<string, string>
): unknown {
  if (!Array.isArray(embeds) || map.size === 0) return embeds;
  let changed = false;

  // A copy is found by the media's own URL, or by Discord's proxy form of it —
  // the proxy is what survives once the original host deletes the file.
  const copyFor = (embed: unknown, field: string): string | null => {
    const url = mediaUrl(embed, field);
    if (url) {
      const direct = map.get(canonicalImageUrl(url));
      if (direct) return direct;
    }
    const proxy = mediaProxyUrl(embed, field);
    if (proxy) {
      const viaProxy = map.get(canonicalImageUrl(proxy));
      if (viaProxy) return viaProxy;
    }
    return null;
  };

  const next = embeds.map((embed) => {
    if (!embed || typeof embed !== "object") return embed;
    const src = embed as Record<string, unknown>;
    const out: Record<string, unknown> = { ...src };

    for (const field of ["image", "thumbnail", "video"]) {
      if (!mediaUrl(src, field)) continue;
      const replacement = copyFor(src, field);
      const current = mediaUrl(src, field);
      if (replacement && replacement !== current) {
        out[field] = { ...(src[field] as Record<string, unknown>), url: replacement };
        changed = true;
      }
    }

    const videoItself = mediaUrl(src, "video");
    if (videoItself && !copyFor(src, "video")) {
      const still = copyFor(src, "image") ? "image" : copyFor(src, "thumbnail") ? "thumbnail" : null;
      if (still) {
        delete out.video;
        changed = true;
      }
    }
    return out;
  });

  return changed ? next : embeds;
}
