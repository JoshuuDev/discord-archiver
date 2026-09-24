/**
 * Derived image copies for the archive: reader thumbnails, and the looping MP4
 * an animated image is played as (plus its poster frame).
 *
 * Originals are never touched. Every derived object is stored under a new key
 * next to its source, and the ImageDerivative row is what tells the reader to
 * prefer it. A missing row always means "serve the original", so this is safe
 * to run at any time and safe to interrupt: re-running skips what exists.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { downloadObject, uploadDerivative } from "./storage.js";
import {
  makeAnimatedVideo,
  makePoster,
  makeThumb,
  planDerivative,
  readImageFacts,
  type DerivativePlan,
} from "./images.js";

export type DerivativeKind = "thumb" | "video" | "poster";

export interface DerivativeResult {
  kind: DerivativeKind;
  storageKey: string;
  format: string;
  width: number | null;
  height: number | null;
  bytes: number;
  /** Size of the object this was derived from (for the reports). */
  originalBytes: number;
}

export interface DerivativeWork {
  plan: DerivativePlan;
  results: DerivativeResult[];
}

/** `messages/{id}/{uuid}.png` → `messages/{id}/derived-thumb-{uuid}.webp` */
export function derivativeKey(
  sourceKey: string,
  kind: DerivativeKind,
  ext: string
): string {
  return `${path.dirname(sourceKey)}/derived-${kind}-${randomUUID()}${ext}`;
}

/**
 * Build the derived objects for one image's bytes. Pure work: uploads to MinIO
 * and returns what should be recorded; the caller writes the rows so extraction
 * can batch them with its own attachment upserts.
 */
export async function buildDerivatives(input: {
  bucket: string;
  sourceKey: string;
  buffer: Buffer;
  bytes: number;
}): Promise<DerivativeWork> {
  const facts = await readImageFacts(input.buffer);
  const plan = planDerivative({
    bytes: input.bytes,
    pages: facts.pages,
    width: facts.width,
    height: facts.height,
  });
  if (plan.action === "skip") return { plan, results: [] };

  if (plan.action === "video") {
    const video = await makeAnimatedVideo(
      input.buffer,
      facts.width,
      facts.height
    );
    const videoKey = derivativeKey(input.sourceKey, "video", ".mp4");
    await uploadDerivative(input.bucket, videoKey, video.data, "video/mp4");

    const results: DerivativeResult[] = [
      {
        kind: "video",
        storageKey: videoKey,
        format: "mp4",
        width: video.width || null,
        height: video.height || null,
        bytes: video.data.length,
        originalBytes: input.bytes,
      },
    ];

    try {
      const poster = await makePoster(input.buffer);
      const posterKey = derivativeKey(input.sourceKey, "poster", ".webp");
      await uploadDerivative(input.bucket, posterKey, poster.data, "image/webp");
      results.push({
        kind: "poster",
        storageKey: posterKey,
        format: "webp",
        width: poster.width || null,
        height: poster.height || null,
        bytes: poster.data.length,
        originalBytes: input.bytes,
      });
    } catch (err) {
      // A poster is a nicety; the video alone still works.
      console.warn("[derivatives] poster failed:", err);
    }
    return { plan, results };
  }

  const thumb = await makeThumb(input.buffer);
  const thumbKey = derivativeKey(input.sourceKey, "thumb", ".webp");
  await uploadDerivative(input.bucket, thumbKey, thumb.data, "image/webp");
  return {
    plan,
    results: [
      {
        kind: "thumb",
        storageKey: thumbKey,
        format: "webp",
        width: thumb.width || null,
        height: thumb.height || null,
        bytes: thumb.data.length,
        originalBytes: input.bytes,
      },
    ],
  };
}

/** Record (or refresh) the rows for one source. */
export async function saveDerivatives(input: {
  sourceKind: "attachment" | "avatar";
  sourceKey: string;
  originalKey: string | null;
  originalBytes: number;
  results: DerivativeResult[];
}): Promise<void> {
  for (const r of input.results) {
    await prisma.imageDerivative.upsert({
      where: {
        sourceKind_sourceKey_kind: {
          sourceKind: input.sourceKind,
          sourceKey: input.sourceKey,
          kind: r.kind,
        },
      },
      create: {
        sourceKind: input.sourceKind,
        sourceKey: input.sourceKey,
        kind: r.kind,
        storageKey: r.storageKey,
        originalKey: input.originalKey,
        format: r.format,
        width: r.width,
        height: r.height,
        bytes: r.bytes,
        originalBytes: input.originalBytes,
      },
      update: {
        storageKey: r.storageKey,
        originalKey: input.originalKey,
        format: r.format,
        width: r.width,
        height: r.height,
        bytes: r.bytes,
        originalBytes: input.originalBytes,
      },
    });
  }
}

/**
 * Point every overlay row that stored `originalKey` at the small copy.
 *
 * Overlay tables are the editable layer, so this is a normal write — and the
 * original stays exactly where it was, recorded as `originalKey` on the
 * derivative row, so a future "use the original" feature can still find it.
 * Returns how many rows now serve the small copy.
 */
export async function swapAvatarKey(
  originalKey: string,
  servedKey: string
): Promise<number> {
  const where = { avatarKey: originalKey };
  const data = { avatarKey: servedKey };
  const [presets, speakers, splits, overrides] = await Promise.all([
    prisma.characterPreset.updateMany({ where, data }),
    prisma.speakerOverride.updateMany({ where, data }),
    prisma.characterSplit.updateMany({ where, data }),
    prisma.userOverride.updateMany({ where, data }),
  ]);
  return (
    presets.count + speakers.count + splits.count + overrides.count
  );
}

/** Does a complete derivative set already exist for this source? */
export async function hasDerivative(
  sourceKind: "attachment" | "avatar",
  sourceKey: string
): Promise<boolean> {
  const row = await prisma.imageDerivative.findFirst({
    where: { sourceKind, sourceKey, kind: { in: ["thumb", "video"] } },
    select: { id: true },
  });
  return Boolean(row);
}

/**
 * Derive one archived attachment from its stored object.
 * Used by the extract hook (which passes bytes it already has) and by the
 * backfill (which downloads them).
 */
export async function deriveAttachment(opts: {
  attachmentId: string;
  messageId: string;
  storageKey: string;
  size: number;
  buffer?: Buffer;
}): Promise<DerivativeWork> {
  const buffer =
    opts.buffer ??
    (await downloadObject(config.MINIO_BUCKET_ATTACHMENTS, opts.storageKey))
      .buffer;
  const work = await buildDerivatives({
    bucket: config.MINIO_BUCKET_ATTACHMENTS,
    sourceKey: opts.storageKey,
    buffer,
    bytes: opts.size || buffer.length,
  });
  if (work.results.length) {
    await saveDerivatives({
      sourceKind: "attachment",
      sourceKey: opts.attachmentId,
      originalKey: opts.storageKey,
      originalBytes: opts.size || buffer.length,
      results: work.results,
    });
  }
  return work;
}

/** Derive a 128 px avatar copy for a key one of the overlay rows points at. */
export async function deriveAvatar(opts: {
  avatarKey: string;
  /** Overrides the source size when the caller knows it (uploads do). */
  originalBytes?: number;
}): Promise<DerivativeWork> {
  const source = await downloadObject(
    config.MINIO_BUCKET_AVATARS,
    opts.avatarKey
  );
  const work = await buildDerivatives({
    bucket: config.MINIO_BUCKET_AVATARS,
    sourceKey: opts.avatarKey,
    buffer: source.buffer,
    bytes: source.size,
  });
  if (work.results.length) {
    await saveDerivatives({
      sourceKind: "avatar",
      sourceKey: opts.avatarKey,
      originalKey: opts.avatarKey,
      originalBytes: opts.originalBytes ?? source.size,
      results: work.results,
    });
  }
  return work;
}

/**
 * Drop derivative rows for attachments that no longer exist (a force
 * re-extract deletes and recreates Attachment rows). The MinIO objects are
 * left in place: they are unreferenced, cost nothing to a reader, and deleting
 * bytes is the one thing this feature must never do by accident.
 */
export async function pruneDerivativesForAttachments(
  attachmentIds: string[]
): Promise<number> {
  if (attachmentIds.length === 0) return 0;
  const { count } = await prisma.imageDerivative.deleteMany({
    where: { sourceKind: "attachment", sourceKey: { in: attachmentIds } },
  });
  return count;
}
