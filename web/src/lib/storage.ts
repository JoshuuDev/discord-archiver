import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import path from "path";

const endpoint = process.env.MINIO_ENDPOINT || "localhost";
const port = process.env.MINIO_PORT || "9000";
const useSsl = process.env.MINIO_USE_SSL === "true";

export const s3 = new S3Client({
  endpoint: `http${useSsl ? "s" : ""}://${endpoint}:${port}`,
  region: "us-east-1",
  credentials: {
    accessKeyId: process.env.MINIO_ACCESS_KEY || "minioadmin",
    secretAccessKey: process.env.MINIO_SECRET_KEY || "minioadmin",
  },
  forcePathStyle: true,
});

const AVATARS_BUCKET = process.env.MINIO_BUCKET_AVATARS || "avatars";

/** Bucket name for avatar objects (presets, users, cached Discord avatars). */
export function avatarsBucket(): string {
  return AVATARS_BUCKET;
}

/** Store any object in the bucket avatars live in. */
export async function putAvatarObject(
  key: string,
  body: Buffer,
  contentType: string
): Promise<string> {
  await s3.send(
    new PutObjectCommand({
      Bucket: AVATARS_BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
    })
  );
  return key;
}

function extFromContentType(contentType: string): string {
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("gif")) return ".gif";
  if (contentType.includes("webp")) return ".webp";
  return ".jpg";
}

export async function uploadAvatar(
  buffer: Buffer,
  userId: string,
  contentType: string
): Promise<string> {
  const ext = extFromContentType(contentType);
  const key = `users/${userId}/${randomUUID()}${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: AVATARS_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  );

  return key;
}

/** Upload avatar for an admin CharacterPreset (not tied to a Discord user). */
export async function uploadPresetAvatar(
  buffer: Buffer,
  contentType: string,
  presetId?: string
): Promise<string> {
  const ext = extFromContentType(contentType);
  const folder = presetId || "tmp";
  const key = `presets/${folder}/${randomUUID()}${ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: AVATARS_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    })
  );

  return key;
}
