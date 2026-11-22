/**
 * Store an uploaded avatar: the bytes as they arrived, plus the small copy the
 * site actually paints.
 *
 * The overlay row points at the small copy (that is what every page loads), and
 * the untouched original stays in MinIO with a row in ImageDerivative linking
 * the two — which is what a future "view / re-use the original" feature reads.
 *
 * Nothing here deletes anything, and a compression failure falls back to
 * serving the original rather than failing the upload.
 *
 * The format is sniffed from the bytes; anything but PNG/JPEG/GIF/WebP throws
 * `UnsupportedAvatarFormatError` before anything is stored.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { prisma } from "@/lib/db";
import { putAvatarObject, uploadAvatar, uploadPresetAvatar } from "@/lib/storage";
import { getMinioUrl } from "@/lib/utils";
import { compressImageWithinLimits } from "@/lib/imageCompress";
import { AVATAR_MAX_BYTES, AVATAR_MAX_DIMENSION } from "@/lib/imageLimits";
import {
  sniffAvatarContentType,
  UnsupportedAvatarFormatError,
} from "@/lib/avatarFormat";

export { UnsupportedAvatarFormatError } from "@/lib/avatarFormat";

export interface StoredAvatar {
  /** Key an overlay row should store (the small copy whenever it exists). */
  avatarKey: string;
  avatarUrl: string | null;
  /** Key of the untouched upload. */
  originalKey: string;
  originalBytes: number;
  servedBytes: number;
  width: number | null;
  height: number | null;
  /** False when the original had to be served as-is. */
  compressed: boolean;
}

export async function storeUploadedAvatar(input: {
  buffer: Buffer;
  scope: "preset" | "user";
  /** Preset id (or null for "not created yet") / Discord user id. */
  ownerId?: string | null;
}): Promise<StoredAvatar> {
  const contentType = await sniffAvatarContentType(input.buffer);
  if (!contentType) throw new UnsupportedAvatarFormatError();

  const originalKey =
    input.scope === "preset"
      ? await uploadPresetAvatar(
          input.buffer,
          contentType,
          input.ownerId ?? undefined
        )
      : await uploadAvatar(
          input.buffer,
          input.ownerId || "unknown",
          contentType
        );

  try {
    const compressed = await compressImageWithinLimits(input.buffer, {
      maxBytes: AVATAR_MAX_BYTES,
      maxDimension: AVATAR_MAX_DIMENSION,
    });

    const servedKey = `${path.dirname(originalKey)}/thumbs/${randomUUID()}.webp`;
    await putAvatarObject(servedKey, compressed.data, compressed.contentType);

    await prisma.imageDerivative.upsert({
      where: {
        sourceKind_sourceKey_kind: {
          sourceKind: "avatar",
          sourceKey: originalKey,
          kind: "thumb",
        },
      },
      create: {
        sourceKind: "avatar",
        sourceKey: originalKey,
        kind: "thumb",
        storageKey: servedKey,
        originalKey,
        format: "webp",
        width: compressed.width,
        height: compressed.height,
        bytes: compressed.bytes,
        originalBytes: input.buffer.length,
      },
      update: {
        storageKey: servedKey,
        originalKey,
        width: compressed.width,
        height: compressed.height,
        bytes: compressed.bytes,
        originalBytes: input.buffer.length,
      },
    });

    return {
      avatarKey: servedKey,
      avatarUrl: getMinioUrl(servedKey, "avatars"),
      originalKey,
      originalBytes: input.buffer.length,
      servedBytes: compressed.bytes,
      width: compressed.width,
      height: compressed.height,
      compressed: true,
    };
  } catch (err) {
    // Serve what was uploaded: a big avatar beats a failed upload. The
    // original is already stored, so nothing is lost.
    console.warn("[avatar] compression failed, serving the original:", err);
    return {
      avatarKey: originalKey,
      avatarUrl: getMinioUrl(originalKey, "avatars"),
      originalKey,
      originalBytes: input.buffer.length,
      servedBytes: input.buffer.length,
      width: null,
      height: null,
      compressed: false,
    };
  }
}
