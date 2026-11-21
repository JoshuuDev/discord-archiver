import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { config } from "./config.js";
import path from "path";
import { createHash, randomUUID } from "crypto";
import net from "node:net";
import { lookup } from "node:dns/promises";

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

/** Types a linked image may be stored as. */
const MEDIA_CONTENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/tiff",
  "video/mp4",
  "video/webm",
]);

/**
 * What a linked image is stored *as*. `/files/<key>` is served from our own
 * origin, so the remote host's word for the type is not enough: anything that
 * is not a known image or video is stored as an opaque download and cannot be
 * rendered as a document in the archive's origin.
 */
export function safeRemoteContentType(declared: string | null): string {
  const value = (declared ?? "").split(";")[0].trim().toLowerCase();
  return MEDIA_CONTENT_TYPES.has(value) ? value : "application/octet-stream";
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
        ContentType: safeRemoteContentType(contentType),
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

/** IPv4 ranges that are never a public host: this box, its LAN, and the
 *  loopback/link-local/metadata space a hostile link would aim at. */
function isBlockedIPv4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  if (!Number.isInteger(a) || !Number.isInteger(b)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 carrier NAT
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 0 || b === 168)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  return a >= 224; // multicast, reserved, broadcast
}

function isBlockedIPv6(ip: string): boolean {
  const value = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (value === "::" || value === "::1") return true;
  if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
  if (/^fe[89ab]/.test(value)) return true; // link-local
  if (value.startsWith("ff")) return true; // multicast
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isBlockedIPv4(mapped[1]);
  const hexMapped = value.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const n =
      (Number.parseInt(hexMapped[1], 16) << 16) |
      Number.parseInt(hexMapped[2], 16);
    return isBlockedIPv4(
      `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`
    );
  }
  return false;
}

/** True when an address must never be fetched from. Unparseable input counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isBlockedIPv4(ip);
  if (version === 6) return isBlockedIPv6(ip);
  return true;
}

/**
 * Resolve the host and refuse anything that is not a public address. Runs on
 * every hop, not just the first: a public URL that redirects to 127.0.0.1 is
 * the whole reason this exists.
 */
async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, "");
  const addresses = net.isIP(host)
    ? [host]
    : (await lookup(host, { all: true })).map((a) => a.address);
  if (addresses.length === 0) throw new Error(`could not resolve ${host}`);
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new Error(
        `refusing to fetch ${host}: it resolves to non-public address ${address}`
      );
    }
  }
}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

/**
 * Fetch an image a message only links to. Those URLs come out of archived
 * message text, so they are treated as hostile: every hop has to resolve to a
 * public address, redirects are capped, the body streams against a byte
 * ceiling instead of being buffered whole, and the request is time-limited.
 * Attachments use `downloadDiscordFile` — their URL comes from Discord's API.
 */
export async function downloadRemoteImage(
  url: string,
  opts: { maxBytes: number; timeoutMs: number }
): Promise<{ buffer: Buffer; contentType: string | null; size: number }> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`refusing to fetch ${current}: unsupported protocol`);
    }
    await assertPublicHost(parsed.hostname);

    const res = await fetch(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs),
      headers: { "user-agent": "DiscordArchiver-bot/1.0" },
    });

    if (REDIRECT_STATUS.has(res.status)) {
      const location = res.headers.get("location");
      if (!location) {
        throw new Error(`${res.status} from ${current} without a location`);
      }
      current = new URL(location, current).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(
        `Failed to download ${current}: ${res.status} ${res.statusText}`
      );
    }

    // A declared length over the ceiling never gets read at all.
    const declared = Number(res.headers.get("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > opts.maxBytes) {
      throw new Error(`too large (${(declared / 1024 / 1024).toFixed(1)} MB)`);
    }

    const chunks: Buffer[] = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > opts.maxBytes) {
          await res.body.cancel().catch(() => {});
          throw new Error(
            `too large (over ${(opts.maxBytes / 1024 / 1024).toFixed(1)} MB)`
          );
        }
        chunks.push(Buffer.from(chunk));
      }
    }
    return {
      buffer: Buffer.concat(chunks),
      contentType: res.headers.get("content-type"),
      size,
    };
  }
  throw new Error(`too many redirects (over ${MAX_REDIRECTS}) for ${url}`);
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
