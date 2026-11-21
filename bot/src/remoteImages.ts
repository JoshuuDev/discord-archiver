import { prisma } from "./db.js";
import { config } from "./config.js";
import { downloadRemoteImage, uploadRemoteImage } from "./storage.js";

/**
 * Params that describe how a host renders or authorises a URL, not which file it
 * is: Discord CDN expiry signatures (`ex`/`is`/`hm`) and resizing hints. Dropping
 * them is what makes the same file linked from two messages one cache row — and
 * it is why the web side must strip exactly the same set (twin function lives in
 * `web/src/lib/remoteImages.ts`; the pair is covered by tests on both sides).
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

/** Files worth copying: a real image/animation, not a page that merely links one. */
export function isCacheableImageUrl(url: string): boolean {
  const path = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  })();
  // Tenor serves its GIF loops extension-less: /videos/<hash>/mp4
  if (/\/videos\/[^/]+\/(?:mp4|webm)$/i.test(path)) return true;
  return /\.(png|jpe?g|gif|webp|bmp|avif|tiff?|mp4|webm)$/i.test(path);
}

const URL_RE = /https?:\/\/[^\s"'\\<>)\]]+/g;

function pushUrls(value: unknown, out: string[]): void {
  if (typeof value !== "string") return;
  for (const m of value.matchAll(URL_RE)) out.push(m[0]);
}

/**
 * Every image URL a message points at without attaching it: the images inside
 * its embed cards (`image` / `thumbnail` / `video`, plus their proxy forms) and
 * image-looking URLs in the text. Pure — the caller decides what to fetch.
 */
export function collectRemoteImageUrls(
  raw: unknown,
  content: string | null | undefined
): string[] {
  const found: string[] = [];
  if (content) pushUrls(content, found);

  const embeds = (raw as { embeds?: unknown } | null | undefined)?.embeds;
  if (Array.isArray(embeds)) {
    for (const embed of embeds) {
      if (!embed || typeof embed !== "object") continue;
      for (const field of [
        "image",
        "thumbnail",
        "video",
        "author",
        "footer",
      ]) {
        const media = (embed as Record<string, unknown>)[field];
        if (media && typeof media === "object") {
          const obj = media as Record<string, unknown>;
          pushUrls(obj.url, found);
          pushUrls(obj.proxy_url, found);
        }
      }
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of found) {
    const clean = url.replace(/[",.]+$/, "");
    if (!isCacheableImageUrl(clean)) continue;
    const canonical = canonicalImageUrl(clean);
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}

export interface RemoteImageResult {
  cached: string[];
  /** already held a copy (or a recorded failure) — nothing to do */
  skipped: string[];
  /** the bytes are already in the archive as an attachment — no link copy needed */
  skippedArchived: string[];
  failed: { url: string; error: string }[];
  /** URLs dropped because the per-run cap was reached */
  deferred: number;
}

/**
 * A message can link to an attachment the archive already holds (someone pasted
 * a link to another archived message). Those bytes are not missing, so no copy is
 * stored here — the attachment is served through its own path.
 */
async function isArchivedAttachment(url: string): Promise<string | null> {
  const m = url.match(/\/attachments\/\d+\/(\d+)\//);
  if (!m) return null;
  const row = await prisma.attachment.findFirst({
    where: { discordId: m[1] },
    select: { storageKey: true },
  });
  return row?.storageKey ? m[1] : null;
}

/**
 * Copy the bytes of linked images into MinIO. Failures are recorded on the row
 * (storageKey null + fetchError) instead of thrown: a dead URL must never break
 * an extraction, and the row is what tells the reader there is no copy.
 *
 * `retryFailed` re-attempts URLs whose row holds no copy; without it those are
 * skipped, so a permanently dead URL is not re-fetched on every extraction.
 */
export async function cacheRemoteImages(
  urls: string[],
  origin: "extract" | "backfill",
  opts: { retryFailed?: boolean; limit?: number } = {}
): Promise<RemoteImageResult> {
  const result: RemoteImageResult = {
    cached: [],
    skipped: [],
    skippedArchived: [],
    failed: [],
    deferred: 0,
  };

  const canonical = [...new Set(urls.map(canonicalImageUrl).filter(Boolean))];
  if (canonical.length === 0) return result;

  const cap = opts.limit ?? config.REMOTE_IMAGE_MAX_PER_RUN;
  const chosen = canonical.slice(0, cap);
  result.deferred = canonical.length - chosen.length;

  const existing = await prisma.remoteImage.findMany({
    where: { url: { in: chosen } },
    select: { url: true, storageKey: true },
  });
  const held = new Map(existing.map((r) => [r.url, r.storageKey]));

  for (const url of chosen) {
    const storageKey = held.get(url);
    if (storageKey) {
      result.skipped.push(url);
      continue;
    }

    // Bytes already in the archive as an attachment are not missing — and a row
    // recorded by an earlier run that thought otherwise is now wrong, so drop it.
    if (await isArchivedAttachment(url)) {
      result.skippedArchived.push(url);
      if (held.has(url)) {
        await prisma.remoteImage.delete({ where: { url } }).catch(() => {});
      }
      continue;
    }

    if (held.has(url) && !opts.retryFailed) {
      result.skipped.push(url);
      continue;
    }

    try {
      // The download enforces the byte ceiling while it streams, refuses a host
      // that is not public, and caps its own redirects.
      const { buffer, contentType } = await downloadRemoteImage(url, {
        maxBytes: config.REMOTE_IMAGE_MAX_BYTES,
        timeoutMs: config.REMOTE_IMAGE_TIMEOUT_MS,
      });
      const key = await uploadRemoteImage(buffer, url, contentType);
      await prisma.remoteImage.upsert({
        where: { url },
        create: {
          url,
          storageKey: key,
          contentType,
          bytes: buffer.length,
          origin,
        },
        update: {
          storageKey: key,
          contentType,
          bytes: buffer.length,
          origin,
          fetchError: null,
        },
      });
      result.cached.push(url);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[remote-images] Failed to copy ${url}: ${message}`);
      result.failed.push({ url, error: message });
      await prisma.remoteImage
        .upsert({
          where: { url },
          create: { url, storageKey: null, origin, fetchError: message },
          // Never clobber a copy we already have; only record the new failure.
          update: { fetchError: message },
        })
        .catch(() => {});
    }
  }

  return result;
}
