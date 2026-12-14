/**
 * One-shot cleanup of leftover attachment copies.
 *
 * Before the extractor named stored files by their content, every retried or
 * re-run extract uploaded a message's files again under a new random name and
 * left the earlier copy behind. Nothing points at those leftovers.
 *
 * This removes a file under `messages/` only when ALL of these hold:
 *  - no Attachment row and no ImageDerivative row (storageKey or originalKey)
 *    points at it, checked again right before the delete;
 *  - its bytes hash to the same sha256 as a file that IS still pointed at and
 *    that exists in storage (same message folder, or any Attachment row's
 *    contentHash), so it is never the only copy of anything;
 *  - no extraction job is running.
 * Anything else is listed as "kept" and left alone.
 *
 * Usage (inside the compose network — storage is not published to the host):
 *   docker compose run --rm --no-deps -v "$PWD/out:/out" bot \
 *     node dist/pruneDuplicateAttachments.js --report=/out/prune.json     # report only
 *   ... add --apply to delete what the report lists as removable
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { objectExists, s3 } from "./storage.js";

const BUCKET = config.MINIO_BUCKET_ATTACHMENTS;

function argValue(name: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

async function listObjects(prefix: string) {
  const out: { key: string; size: number }[] = [];
  let token: string | undefined;
  do {
    const res = await s3.send(
      new ListObjectsV2Command({
        Bucket: BUCKET,
        Prefix: prefix,
        ContinuationToken: token,
      })
    );
    for (const o of res.Contents ?? []) {
      if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0 });
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return out;
}

/** Stream the object through sha256 so a 250 MB video is never held whole. */
async function hashObject(key: string): Promise<string> {
  const res = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const hash = createHash("sha256");
  for await (const chunk of res.Body as Readable) hash.update(chunk);
  return hash.digest("hex");
}

async function stillReferenced(key: string): Promise<boolean> {
  const [att, der] = await Promise.all([
    prisma.attachment.count({ where: { storageKey: key } }),
    prisma.imageDerivative.count({
      where: { OR: [{ storageKey: key }, { originalKey: key }] },
    }),
  ]);
  return att + der > 0;
}

interface Entry {
  key: string;
  bytes: number;
  sha256: string | null;
  sameAs: string | null;
  action: "remove" | "removed" | "kept";
  reason?: string;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const reportPath = argValue("report");

  const running = await prisma.extractionJob.count({
    where: { status: { in: ["pending", "running"] } },
  });
  if (running > 0) {
    console.error(
      `[prune] ${running} extraction job(s) pending or running. Try again once they finish.`
    );
    process.exit(1);
  }

  const [attachments, derivatives] = await Promise.all([
    prisma.attachment.findMany({
      where: { storageKey: { not: null } },
      select: { storageKey: true, contentHash: true },
    }),
    prisma.imageDerivative.findMany({
      select: { storageKey: true, originalKey: true },
    }),
  ]);

  const referenced = new Set<string>();
  for (const a of attachments) referenced.add(a.storageKey!);
  for (const d of derivatives) {
    referenced.add(d.storageKey);
    if (d.originalKey) referenced.add(d.originalKey);
  }

  /** contentHash → a referenced key holding those bytes (from the DB rows). */
  const keyByHash = new Map<string, string>();
  for (const a of attachments) {
    if (a.contentHash && !keyByHash.has(a.contentHash)) {
      keyByHash.set(a.contentHash, a.storageKey!);
    }
  }

  const objects = await listObjects("messages/");
  const orphans = objects.filter((o) => !referenced.has(o.key));
  const orphanBytes = orphans.reduce((n, o) => n + o.size, 0);
  console.log(
    `[prune] ${objects.length} files under messages/, ${orphans.length} not pointed at by any row (${(orphanBytes / 1e9).toFixed(2)} GB)`
  );

  // Hashes of the in-use files in each folder that has leftovers, computed from
  // the stored bytes (covers small copies, which have no hash in the DB).
  const folderHashes = new Map<string, Map<string, string>>();
  const sizeByKey = new Map(objects.map((o) => [o.key, o.size]));
  async function hashesFor(folder: string) {
    let m = folderHashes.get(folder);
    if (m) return m;
    m = new Map();
    for (const o of objects) {
      if (path.dirname(o.key) === folder && referenced.has(o.key)) {
        m.set(await hashObject(o.key), o.key);
      }
    }
    folderHashes.set(folder, m);
    return m;
  }

  const entries: Entry[] = [];
  for (const o of orphans) {
    let sha: string | null = null;
    try {
      sha = await hashObject(o.key);
    } catch (err) {
      entries.push({ key: o.key, bytes: o.size, sha256: null, sameAs: null, action: "kept", reason: `could not read: ${err}` });
      continue;
    }
    const local = (await hashesFor(path.dirname(o.key))).get(sha);
    const global = keyByHash.get(sha);
    const sameAs = local ?? (global && sizeByKey.has(global) ? global : null);
    if (!sameAs || !(await objectExists(BUCKET, sameAs))) {
      entries.push({ key: o.key, bytes: o.size, sha256: sha, sameAs: null, action: "kept", reason: "only copy of these bytes" });
      continue;
    }
    entries.push({ key: o.key, bytes: o.size, sha256: sha, sameAs, action: "remove" });
  }

  const removable = entries.filter((e) => e.action === "remove");
  const removableBytes = removable.reduce((n, e) => n + e.bytes, 0);
  const kept = entries.filter((e) => e.action === "kept");
  console.log(
    `[prune] removable: ${removable.length} files, ${(removableBytes / 1e9).toFixed(2)} GB; kept: ${kept.length}`
  );

  if (apply) {
    let freed = 0;
    for (const e of removable) {
      if (await stillReferenced(e.key)) {
        e.action = "kept";
        e.reason = "a row points at it now";
        continue;
      }
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: e.key }));
      e.action = "removed";
      freed += e.bytes;
    }
    console.log(`[prune] removed ${entries.filter((e) => e.action === "removed").length} files, ${(freed / 1e9).toFixed(2)} GB`);
  } else {
    console.log("[prune] report only — add --apply to delete the removable files");
  }

  if (reportPath) {
    writeFileSync(reportPath, JSON.stringify(entries, null, 2));
    console.log(`[prune] report written to ${reportPath}`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
