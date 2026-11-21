import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { config } from "./config.js";
import path from "path";
import { createHash, randomUUID } from "crypto";

export const s3 = new S3Client({
  endpoint: `http${config.MINIO_USE_SSL ? "s" : ""}://${config.MINIO_ENDPOINT}:${config.MINIO_PORT}`,
  region: "us-east-1",
  credentials: {
    accessKeyId: config.MINIO_ACCESS_KEY,
    secretAccessKey: config.MINIO_SECRET_KEY,
  },
  forcePathStyle: true,
});

export function sha256(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export async function objectExists(bucket: string, key: string): Promise<boolean> {
  try {
    await s3.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function uploadAttachment(
  buffer: Buffer,
  filename: string,
  contentType: string | null,
  messageId: string
): Promise<string> {
  const ext = path.extname(filename) || "";
  const key = `messages/${messageId}/${randomUUID()}${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: config.MINIO_BUCKET_ATTACHMENTS,
      Key: key,
      Body: buffer,
      ContentType: contentType || "application/octet-stream",
    })
  );

  return key;
}

export async function uploadEmoji(
  buffer: Buffer,
  emojiId: string,
  animated: boolean,
  contentType: string | null
): Promise<string> {
  const ext = animated ? ".gif" : contentType?.includes("webp") ? ".webp" : ".png";
  const key = `emojis/${emojiId}${ext}`;

  const exists = await objectExists(config.MINIO_BUCKET_ATTACHMENTS, key);
  if (!exists) {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.MINIO_BUCKET_ATTACHMENTS,
        Key: key,
        Body: buffer,
        ContentType: contentType || (animated ? "image/gif" : "image/png"),
      })
    );
  }

  return key;
}

export async function uploadAvatar(
  buffer: Buffer,
  userId: string,
  contentType: string
): Promise<string> {
  const ext = contentType.includes("png")
    ? ".png"
    : contentType.includes("gif")
      ? ".gif"
      : ".jpg";
  const key = `users/${userId}/${randomUUID()}${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: config.MINIO_BUCKET_AVATARS,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  );

  return key;
}

/**
 * Store a Discord avatar image under a deterministic, dedupe-able key
 * (`users/{userId}/avatars/{avatarHash}{ext}`). One object per avatar hash —
 * re-fetching the same hash is a no-op, and a user changing their avatar
 * simply adds a new object (the AvatarCache row points at the current one).
 */
export async function uploadAvatarCache(
  buffer: Buffer,
  userId: string,
  avatarHash: string,
  contentType: string | null
): Promise<string> {
  const ext = contentType?.includes("png")
    ? ".png"
    : contentType?.includes("gif")
      ? ".gif"
      : contentType?.includes("webp")
        ? ".webp"
        : ".jpg";
  const key = `users/${userId}/avatars/${avatarHash}${ext}`;

  const exists = await objectExists(config.MINIO_BUCKET_AVATARS, key);
  if (!exists) {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.MINIO_BUCKET_AVATARS,
        Key: key,
        Body: buffer,
        ContentType: contentType || "image/png",
      })
    );
  }

  return key;
}

/**
 * Store a copy of an image a message only links to, under a deterministic key
 * derived from its canonical URL (`remote/{sha256}{ext}`). One object per URL:
 * re-running a backfill re-uses the bytes already stored.
 */
export async function uploadRemoteImage(
  buffer: Buffer,
  url: string,
  contentType: string | null
): Promise<string> {
  const fromType = contentType?.includes("png")
    ? ".png"
    : contentType?.includes("gif")
      ? ".gif"
      : contentType?.includes("webp")
        ? ".webp"
        : contentType?.includes("jpeg") || contentType?.includes("jpg")
          ? ".jpg"
          : contentType?.includes("mp4")
            ? ".mp4"
            : contentType?.includes("webm")
              ? ".webm"
              : "";
  const fromUrl = (path.extname(new URL(url).pathname) || "").toLowerCase();
  const ext = fromType || (fromUrl.length <= 5 ? fromUrl : "");
  const digest = createHash("sha256").update(url).digest("hex").slice(0, 32);
  const key = `remote/${digest}${ext}`;

  const exists = await objectExists(config.MINIO_BUCKET_ATTACHMENTS, key);
  if (!exists) {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.MINIO_BUCKET_ATTACHMENTS,
        Key: key,
        Body: buffer,
        ContentType: contentType || "application/octet-stream",
      })
    );
  }

  return key;
}

export async function downloadDiscordFile(
  url: string
): Promise<{ buffer: Buffer; contentType: string | null; size: number }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`);
  }
  const contentType = res.headers.get("content-type");
  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  return { buffer, contentType, size: buffer.length };
}

/** Read an object we already stored (the source of a derived image). */
export async function downloadObject(
  bucket: string,
  key: string
): Promise<{ buffer: Buffer; contentType: string | null; size: number }> {
  const res = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
  const bytes = await res.Body?.transformToByteArray();
  if (!bytes) throw new Error(`Empty object body for ${bucket}/${key}`);
  const buffer = Buffer.from(bytes);
  return {
    buffer,
    contentType: res.ContentType ?? null,
    size: buffer.length,
  };
}

/**
 * Store a derived image (thumbnail, looping video) under a fresh key next to
 * its source. Objects are immutable once written, so a re-run stores a new key
 * rather than overwriting; the derivative row is what points at the current one.
 */
export async function uploadDerivative(
  bucket: string,
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return key;
}
