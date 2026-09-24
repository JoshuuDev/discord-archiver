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
 * Avatar copies are stored at 512 px. The largest any avatar is painted at is
 * 48 px, so this is ten times what a 2x display can resolve — room for a
 * bigger slot later, and still around 10-15 KB per avatar. It also matches the
 * size the bot's backfill produces for the presets already on disk, so an
 * uploaded avatar and an old one are served at the same quality.
 */
export const AVATAR_MAX_DIMENSION = 512;

/** The historical per-avatar byte cap, kept as the compression target. */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

/** Refuse inputs whose decoded size would not fit in memory (no swap here). */
export const MAX_DECODE_PIXELS = 80_000_000;

/** Human-readable form for error messages. */
export function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}
