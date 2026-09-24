/**
 * Image work for the archive: reader-sized thumbnails, and the MP4 an animated
 * image is played as. Originals are never modified — every function here takes
 * bytes in and hands bytes back, and the caller stores the result under a NEW
 * MinIO key.
 *
 * Decisions are pure (`planDerivative`) so the rules can be checked without
 * decoding anything; the builders do the actual decoding.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { resolveFfmpegBin } from "./ffmpegBin.js";

/**
 * Longest side of a reader thumbnail. The reader's image box is at most 520 px
 * wide, so 1040 covers a 2x display, and 2x is where browsers stop asking.
 */
export const THUMB_MAX_PX = 1040;
/** WebP quality for thumbnails (measured: a 5 MB screenshot PNG lands at ~45 KB). */
export const THUMB_QUALITY = 80;
/** A still image under both limits is already what the reader wants. */
export const THUMB_TRIGGER_BYTES = 200 * 1024;
/** Animated images are played as video, up to this width. */
export const VIDEO_MAX_WIDTH = 720;
/** x264 quality for the video copy; 27 is visually fine for screen recordings. */
export const VIDEO_CRF = 27;
/** An animated file below this is left alone — the win would not pay for itself. */
export const ANIMATED_MIN_BYTES = 1 * 1024 * 1024;
/** One ffmpeg run may not outlive this; a stuck decode must not stall a backfill. */
export const CONVERT_TIMEOUT_MS = 180_000;
/**
 * Refuse still images whose decoded size would blow up memory (the host has no
 * swap). 80 MP is ~320 MB of RGBA, comfortably more than the largest archived
 * file; anything past it is logged and left as the original.
 */
export const MAX_INPUT_PIXELS = 80_000_000;

export type DerivativePlan =
  | { action: "skip"; reason: "small" }
  | { action: "thumb"; resize: boolean }
  | { action: "video" };

export interface ImageFacts {
  /** sharp's format name: 'gif', 'png', 'jpeg', 'webp', ... */
  format: string;
  width: number | null;
  height: number | null;
  /** 1 for a still image; animation (GIF/APNG/WebP) reports its frame count. */
  pages: number;
}

/**
 * What to build for one image, from what we know without decoding it.
 *
 * Animated images become a looping MP4 (they are screen recordings in
 * practice, where H.264 beats GIF by 40x or more). Everything else becomes a
 * WebP thumbnail when it is either larger than the reader's box or heavy for
 * its size. Small stills are left exactly as they are, so the reader keeps
 * serving originals wherever there is nothing to win.
 */
export function planDerivative(input: {
  bytes: number;
  pages?: number;
  width?: number | null;
  height?: number | null;
}): DerivativePlan {
  const pages = input.pages ?? 1;
  if (pages > 1) {
    return input.bytes >= ANIMATED_MIN_BYTES
      ? { action: "video" }
      : { action: "skip", reason: "small" };
  }
  const longest = Math.max(input.width ?? 0, input.height ?? 0);
  if (longest > THUMB_MAX_PX) return { action: "thumb", resize: true };
  if (input.bytes > THUMB_TRIGGER_BYTES) return { action: "thumb", resize: false };
  return { action: "skip", reason: "small" };
}

/**
 * Decode just enough metadata to plan (never the pixels).
 *
 * The pixel limit is off here on purpose: with `animated` set sharp counts
 * every frame, so a 1080p 54-frame GIF is 111 M "pixels" while decoding only
 * its header. The limit that matters is on the decoders below, which each read
 * a single frame.
 */
export async function readImageFacts(buffer: Buffer): Promise<ImageFacts> {
  const meta = await sharp(buffer, {
    animated: true,
    limitInputPixels: false,
  }).metadata();
  const pages = meta.pages ?? 1;
  // For an animated image libvips reports every frame stacked in one tall
  // bitmap (a 54-frame 1080p GIF is 1920x58320), so one frame's height has to
  // come from pageHeight — otherwise the reader would reserve a box 54x too
  // tall and the video would carry nonsense dimensions.
  const height =
    pages > 1
      ? meta.pageHeight ?? (meta.height ? Math.round(meta.height / pages) : null)
      : meta.height ?? null;
  return {
    format: meta.format ?? "unknown",
    width: meta.width ?? null,
    height,
    pages,
  };
}

export interface BuiltImage {
  data: Buffer;
  width: number;
  height: number;
}

/** Reader thumbnail: WebP, inside THUMB_MAX_PX, never upscaled, EXIF-rotated. */
export async function makeThumb(buffer: Buffer): Promise<BuiltImage> {
  const out = await sharp(buffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "none",
  })
    .rotate()
    .resize({
      width: THUMB_MAX_PX,
      height: THUMB_MAX_PX,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: THUMB_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

/** First frame of an animated image, sized like the video it stands in for. */
export async function makePoster(buffer: Buffer): Promise<BuiltImage> {
  const out = await sharp(buffer, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: "none",
  })
    .rotate()
    .resize({
      width: VIDEO_MAX_WIDTH,
      height: VIDEO_MAX_WIDTH,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: THUMB_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

/**
 * Animated image → looping MP4 (H.264, no audio, faststart so it starts
 * playing before the whole file arrives). The reader plays it muted on a loop
 * like a GIF, which is what it replaced.
 *
 * Frame rate is left as the source has it: forcing a rate would duplicate
 * frames on slow GIFs, and the files here are 10-20 fps screen recordings.
 *
 * Width comes back scaled to VIDEO_MAX_WIDTH unless the source is narrower.
 * Sizes are computed rather than probed: ffmpeg's own scale filter is
 * `min(VIDEO_MAX_WIDTH, iw)` with an even-rounded height, and skipping the
 * probe keeps one process per file.
 */
export async function makeAnimatedVideo(
  buffer: Buffer,
  sourceWidth: number | null,
  sourceHeight: number | null
): Promise<BuiltImage> {
  const dir = await mkdtemp(path.join(tmpdir(), "deriv-"));
  const input = path.join(dir, "in.bin");
  const output = path.join(dir, "out.mp4");
  try {
    await writeFile(input, buffer);
    await runFfmpeg([
      "-y",
      "-v",
      "error",
      "-i",
      input,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      String(VIDEO_CRF),
      "-pix_fmt",
      "yuv420p",
      "-vf",
      // Both sides must be even for yuv420p/H.264: an odd source width (269px
      // GIFs exist) makes x264 refuse to open the encoder, so the width is
      // rounded down to an even number as well as the height.
      `scale='trunc(min(${VIDEO_MAX_WIDTH},iw)/2)*2':-2:flags=lanczos`,
      "-movflags",
      "+faststart",
      "-an",
      output,
    ]);
    const data = await readFile(output);
    // Mirrors the scale filter above: even on both sides, never upscaled.
    const width = sourceWidth
      ? Math.max(
          2,
          2 * Math.trunc(Math.min(VIDEO_MAX_WIDTH, sourceWidth) / 2)
        )
      : VIDEO_MAX_WIDTH;
    const height =
      sourceWidth && sourceHeight
        ? Math.max(2, 2 * Math.round((width * sourceHeight) / sourceWidth / 2))
        : VIDEO_MAX_WIDTH;
    return { data, width, height };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const bin = resolveFfmpegBin();
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`ffmpeg timed out after ${CONVERT_TIMEOUT_MS} ms`));
    }, CONVERT_TIMEOUT_MS);
    child.stderr.on("data", (chunk: Buffer) => {
      // Keep the tail only: a failing decode can print a lot.
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
    });
  });
}
