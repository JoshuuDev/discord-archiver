/**
 * Read-side resolution of the derived image copies the bot stores
 * (ImageDerivative): reader-sized thumbnails and the looping MP4 an animated
 * image is played as.
 *
 * One query per page load, never per message. Nothing here writes: a missing
 * row means "there is no thumbnail, serve the original object".
 */
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";

export interface AttachmentDerivativeView {
  /** Reader-sized copy of the attachment, or null when there is none. */
  thumbUrl: string | null;
  thumbWidth: number | null;
  thumbHeight: number | null;
  /** Looping video that replaces an animated image, or null. */
  videoUrl: string | null;
  videoWidth: number | null;
  videoHeight: number | null;
  /** First frame of `videoUrl`, shown until it plays. */
  posterUrl: string | null;
}

const EMPTY: AttachmentDerivativeView = {
  thumbUrl: null,
  thumbWidth: null,
  thumbHeight: null,
  videoUrl: null,
  videoWidth: null,
  videoHeight: null,
  posterUrl: null,
};

interface DerivativeRow {
  sourceKey: string;
  kind: string;
  storageKey: string;
  width: number | null;
  height: number | null;
}

/** Rows are what prisma returns; the mapping is pure so it can be tested. */

export function collectAttachmentDerivatives(
  rows: DerivativeRow[]
): Map<string, AttachmentDerivativeView> {
  const map = new Map<string, AttachmentDerivativeView>();
  for (const row of rows) {
    const view = map.get(row.sourceKey) ?? { ...EMPTY };
    const url = getMinioUrl(row.storageKey, "attachments");
    if (!url) continue;
    if (row.kind === "thumb") {
      view.thumbUrl = url;
      view.thumbWidth = row.width;
      view.thumbHeight = row.height;
    } else if (row.kind === "video") {
      view.videoUrl = url;
      view.videoWidth = row.width;
      view.videoHeight = row.height;
    } else if (row.kind === "poster") {
      view.posterUrl = url;
    }
    map.set(row.sourceKey, view);
  }
  return map;
}

/** Thumbnails and looping videos for the attachments on one page. */
export async function loadAttachmentDerivatives(
  attachmentIds: string[]
): Promise<Map<string, AttachmentDerivativeView>> {
  const ids = [...new Set(attachmentIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const rows = await prisma.imageDerivative.findMany({
    where: { sourceKind: "attachment", sourceKey: { in: ids } },
    select: {
      sourceKey: true,
      kind: true,
      storageKey: true,
      width: true,
      height: true,
    },
  });
  return collectAttachmentDerivatives(rows);
}

/**
 * Avatar thumbnails by the key an overlay row points at.
 *
 * Uploads store the resized copy and point the row at it directly, so this is
 * only needed for keys that still name an original — and it is what a future
 * "show the original" feature reads to go the other way.
 */
export async function loadAvatarThumbs(
  servedKeys: string[]
): Promise<Map<string, string>> {
  const keys = [...new Set(servedKeys.filter(Boolean))];
  if (keys.length === 0) return new Map();
  const rows = await prisma.imageDerivative.findMany({
    where: { sourceKind: "avatar", storageKey: { in: keys } },
    select: { storageKey: true, originalKey: true },
  });
  const map = new Map<string, string>();
  for (const row of rows) {
    if (!row.originalKey) continue;
    const url = getMinioUrl(row.originalKey, "avatars");
    if (url) map.set(row.storageKey, url);
  }
  return map;
}

/**
 * The untouched original behind a served avatar key, for the "view original"
 * path. Falls back to the served key itself when it is already an original.
 */
export async function resolveAvatarOriginal(
  servedKey: string
): Promise<string | null> {
  const rows = await prisma.imageDerivative.findMany({
    where: { sourceKind: "avatar", storageKey: servedKey },
    select: { originalKey: true },
    take: 1,
  });
  const key = rows[0]?.originalKey ?? servedKey;
  return getMinioUrl(key, "avatars");
}
