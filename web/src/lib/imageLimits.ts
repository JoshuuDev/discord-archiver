/**
 * Upload limits and what the archive does with them.
 *
 * Nobody should have to resize a picture before uploading it: anything up to
 * `maxUploadBytes` is accepted and then compressed to what the site actually
 * paints, so the old "must be under 5 MB" wall is gone. The original bytes are
 * stored untouched either way — compressing never destroys anything.
 */

/** Largest file we accept at all (bytes). */
const envMaxUploadMb = Number(process.env.AVATAR_UPLOAD_MAX_MB || "");
export const AVATAR_MAX_UPLOAD_BYTES =
  (Number.isFinite(envMaxUploadMb) && envMaxUploadMb > 0 ? envMaxUploadMb : 25) *
  1024 * 1024;

/**
 * Avatar copies are stored at 128 px: the largest any avatar is painted at is
 * 48 px (the reader's 40 px circle, the preset previews' 48 px), so 128 px is
 * already more than a 2x display can use, and it matches what the bot caches
 * from Discord (~8 KB WebP).
 */
export const AVATAR_MAX_DIMENSION = 128;

/** The historical per-avatar byte cap, kept as the compression target. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Refuse inputs whose decoded size would not fit in memory (no swap here). */
export const MAX_DECODE_PIXELS = 80_000_000;

/** Human-readable form for error messages. */
export function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}
