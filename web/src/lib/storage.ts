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

export async function uploadAvatar(
  buffer: Buffer,
  userId: string,
  contentType: string
): Promise<string> {
  const ext = contentType.includes("png")
    ? ".png"
    : contentType.includes("gif")
      ? ".gif"
      : contentType.includes("webp")
        ? ".webp"
        : ".jpg";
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
