/**
 * Decide what an uploaded avatar really is from its bytes.
 *
 * The browser-supplied `File.type` is attacker-controlled: an SVG sent as
 * `image/svg+xml` (or labelled `image/png`) would otherwise be stored and
 * served from /files on the site origin, where its script runs. Only raster
 * formats are accepted, and the stored content type comes from the sniffed
 * format, never from the client.
 */
import sharp from "sharp";
import { MAX_DECODE_PIXELS } from "@/lib/imageLimits";

const AVATAR_CONTENT_TYPES = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
} as const;

export type AvatarContentType =
  (typeof AVATAR_CONTENT_TYPES)[keyof typeof AVATAR_CONTENT_TYPES];

export class UnsupportedAvatarFormatError extends Error {
  constructor() {
    super("Only PNG, JPEG, GIF and WebP images are allowed.");
  }
}

/** Content type for an accepted avatar, or null when the bytes are not one. */
export async function sniffAvatarContentType(
  buffer: Buffer
): Promise<AvatarContentType | null> {
  let format: string | undefined;
  try {
    ({ format } = await sharp(buffer, {
      limitInputPixels: MAX_DECODE_PIXELS,
    }).metadata());
  } catch {
    return null;
  }
  if (format && Object.hasOwn(AVATAR_CONTENT_TYPES, format)) {
    return AVATAR_CONTENT_TYPES[format as keyof typeof AVATAR_CONTENT_TYPES];
  }
  return null;
}
