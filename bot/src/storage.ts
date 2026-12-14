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
import dns, { type LookupAddress, type LookupOptions } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";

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

/**
 * Object key for an attachment's original bytes. It is named by the file's
 * sha256, so the same file in the same message always lands on the same key:
 * a retried or re-run extract finds the copy it already made instead of adding
 * another full one.
 */
export function attachmentKey(
  messageId: string,
  contentHash: string,
  filename: string
): string {
  const ext = path.extname(filename) || "";
  return `messages/${messageId}/${contentHash}${ext}`;
}

export async function uploadAttachment(
  buffer: Buffer,
  filename: string,
  contentType: string | null,
  messageId: string,
  contentHash: string = sha256(buffer)
): Promise<string> {
  const key = attachmentKey(messageId, contentHash, filename);

  // Same key means same bytes: never upload a file that is already there.
  if (await objectExists(config.MINIO_BUCKET_ATTACHMENTS, key)) return key;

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

/**
 * Addresses that are never a public host: this box, its LAN, the
 * loopback/link-local/metadata space a hostile link would aim at, and the IPv6
 * forms that tunnel or translate to an IPv4 address (NAT64, 6to4, Teredo,
 * IPv4-compatible). IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is checked against the
 * IPv4 rules by `BlockList` itself.
 */
const BLOCKED_SUBNETS: Array<[string, number, "ipv4" | "ipv6"]> = [
  ["0.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"], // carrier NAT
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"], // link-local + cloud metadata
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 16, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"], // benchmark
  ["224.0.0.0", 3, "ipv4"], // multicast, reserved, broadcast
  ["::", 96, "ipv6"], // unspecified, loopback, IPv4-compatible
  ["64:ff9b::", 96, "ipv6"], // NAT64
  ["64:ff9b:1::", 48, "ipv6"], // local NAT64
  ["100::", 64, "ipv6"], // discard
  ["2001::", 32, "ipv6"], // Teredo
  ["2001:db8::", 32, "ipv6"], // documentation
  ["2002::", 16, "ipv6"], // 6to4
  ["fc00::", 7, "ipv6"], // unique local
  ["fe80::", 10, "ipv6"], // link-local
  ["fec0::", 10, "ipv6"], // site-local
  ["ff00::", 8, "ipv6"], // multicast
];

const blockedAddresses = new net.BlockList();
for (const [network, prefix, family] of BLOCKED_SUBNETS) {
  blockedAddresses.addSubnet(network, prefix, family);
}

/** True when an address must never be fetched from. Unparseable input counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const value = ip.replace(/^\[|\]$/g, "");
  const version = net.isIP(value);
  if (version === 4) return blockedAddresses.check(value, "ipv4");
  if (version === 6) return blockedAddresses.check(value, "ipv6");
  return true;
}

/**
 * DNS lookup for linked-image connections. The block-list check runs on the
 * exact addresses the socket is about to connect to, so a name that answers
 * differently on a second lookup (DNS rebinding) cannot slip past it.
 */
function publicOnlyLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number
  ) => void
): void {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (addresses.length === 0) {
      return callback(new Error(`could not resolve ${hostname}`), []);
    }
    const blocked = addresses.find((a) => isBlockedAddress(a.address));
    if (blocked) {
      return callback(
        new Error(
          `refusing to fetch ${hostname}: it resolves to non-public address ${blocked.address}`
        ),
        []
      );
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

/** Connections for linked images: every socket resolves through `publicOnlyLookup`. */
const remoteImageAgent = new Agent({ connect: { lookup: publicOnlyLookup } });

/**
 * A host written as an IP literal never reaches a DNS lookup, so it is checked
 * here; names are checked at connect time by `publicOnlyLookup`.
 */
function assertPublicLiteral(hostname: string): void {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isBlockedAddress(host)) {
    throw new Error(`refusing to fetch ${host}: non-public address`);
  }
}

/** Sniff the stored type from the first bytes, for hosts that mislabel images. */
function sniffMediaType(buffer: Buffer): string | null {
  const ascii = (start: number, end: number) =>
    buffer.subarray(start, end).toString("latin1");
  if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    return brand === "avif" || brand === "avis" ? "image/avif" : "video/mp4";
  }
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0x1a45dfa3) return "video/webm";
  if (ascii(0, 2) === "BM") return "image/bmp";
  if (ascii(0, 4) === "II*\0" || ascii(0, 4) === "MM\0*") return "image/tiff";
  return null;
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
    assertPublicLiteral(parsed.hostname);

    const res = await undiciFetch(current, {
      dispatcher: remoteImageAgent,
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
    // Only media is kept: anything else (an error page, a JSON API, an internal
    // service's reply) is refused instead of being published under /files.
    const buffer = Buffer.concat(chunks);
    const declaredType = res.headers.get("content-type");
    const contentType =
      safeRemoteContentType(declaredType) !== "application/octet-stream"
        ? declaredType
        : sniffMediaType(buffer);
    if (!contentType) {
      throw new Error(
        `not an image (${declaredType ?? "no content-type"}) from ${current}`
      );
    }
    return { buffer, contentType, size };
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
