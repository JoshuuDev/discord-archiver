/**
 * Squeeze an uploaded image into the site's limits instead of rejecting it.
 *
 * Two steps, in this order, so quality is only given up when it has to be:
 *   1. resize to the largest size the site ever paints (`maxDimension`);
 *   2. walk a WebP quality ladder until the result fits `maxBytes`, shrinking
 *      further in small steps if even the lowest quality is still too big.
 *
 * Returns the bytes plus what happened, which is what the upload routes hand
 * back to the client and what the reports count.
 */
import sharp from "sharp";
import { MAX_DECODE_PIXELS } from "@/lib/imageLimits";

export interface CompressionOptions {
  maxBytes: number;
  maxDimension: number;
}

export interface CompressionResult {
  data: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
  /** WebP quality that fit, or the lowest tried when a shrink was needed. */
  quality: number;
  /** True when the pixels were reduced (not just re-encoded). */
  resized: boolean;
  originalBytes: number;
  bytes: number;
  originalWidth: number | null;
  originalHeight: number | null;
}

/** Highest quality first: the first one that fits wins. */
const QUALITY_STEPS = [85, 80, 74, 68, 60, 52];
/** Rescaled attempts use one mid quality: the size comes from fewer pixels. */
const RESCALE_QUALITY = 74;
/** Give up shrinking below this (a 32 px avatar is worse than a byte over). */
const MIN_DIMENSION = 32;
/** Safety margin on the size estimate, and a cap on how many passes we try. */
const SIZE_SAFETY = 0.95;
const MAX_PASSES = 10;

export class ImageTooLargeError extends Error {}

export async function compressImageWithinLimits(
  buffer: Buffer,
  opts: CompressionOptions
): Promise<CompressionResult> {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: MAX_DECODE_PIXELS }).metadata();
  } catch {
    throw new ImageTooLargeError("That file could not be read as an image.");
  }

  const originalWidth = meta.width ?? null;
  const originalHeight = meta.height ?? null;
  const longest = Math.max(originalWidth ?? 0, originalHeight ?? 0);

  let dimension = opts.maxDimension;
  let smallest: CompressionResult | null = null;
  // Kept as a plain number as well: the loop below needs the best byte count,
  // and reading it off `smallest` runs into narrowing across the closure.
  let smallestBytes = Number.POSITIVE_INFINITY;

  const encode = async (quality: number) => {
    const out = await sharp(buffer, { limitInputPixels: MAX_DECODE_PIXELS })
      .rotate() // honour EXIF orientation from phone cameras
      .resize({
        width: dimension,
        height: dimension,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality })
      .toBuffer({ resolveWithObject: true });

    const result: CompressionResult = {
      data: out.data,
      contentType: "image/webp",
      width: out.info.width,
      height: out.info.height,
      quality,
      resized: longest > Math.max(out.info.width, out.info.height),
      originalBytes: buffer.length,
      bytes: out.data.length,
      originalWidth,
      originalHeight,
    };
    if (result.bytes < smallestBytes) {
      smallestBytes = result.bytes;
      smallest = result;
    }
    return result;
  };

  for (let pass = 0; pass < MAX_PASSES && dimension >= MIN_DIMENSION; pass++) {
    // First pass walks the whole ladder at the size we want; later passes are
    // already smaller than the target, so one quality is enough.
    for (const quality of pass === 0 ? QUALITY_STEPS : [RESCALE_QUALITY]) {
      const result = await encode(quality);
      if (result.bytes <= opts.maxBytes) return result;
    }

    // Still over: work out the dimension that should fit. Bytes track pixels,
    // so the area ratio (and with it the width) comes from the byte ratio.
    if (!Number.isFinite(smallestBytes)) break;
    const ratio = opts.maxBytes / smallestBytes;
    const next = Math.floor(dimension * Math.sqrt(ratio) * SIZE_SAFETY);
    dimension = Math.max(MIN_DIMENSION, Math.min(dimension - 1, next));
  }

  // Best effort: the shrink floor was reached before the limit was met. The
  // caller gets the smallest copy produced (never the original size).
  if (!smallest) throw new ImageTooLargeError("That image could not be compressed.");
  return smallest;
}
