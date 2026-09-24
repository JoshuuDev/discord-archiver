/**
 * One-shot backfill: build the derived image copies (reader thumbnails, and an
 * MP4 for every animated image) for what is already in the archive.
 *
 * Nothing here touches an original: derived objects are written under new keys
 * and recorded in ImageDerivative. Re-running skips whatever already has a
 * derivative row, so it is safe to stop and resume.
 *
 * Run (dry run, no writes — prints what would happen):
 *   docker compose run --rm bot node dist/backfillImages.js
 * Run (for real):
 *   docker compose run --rm bot node dist/backfillImages.js --apply
 * Options: --kind=attachments|avatars|all  --limit=N  --report=/tmp/report.json
 */
import { writeFile } from "node:fs/promises";
import { prisma } from "./db.js";
import { config } from "./config.js";
import { planDerivative } from "./images.js";
import {
  deriveAttachment,
  deriveAvatar,
  hasDerivative,
  swapAvatarKey,
  type DerivativeKind,
} from "./imageDerivatives.js";

interface ReportRow {
  sourceKind: "attachment" | "avatar";
  sourceKey: string;
  label: string;
  action: string;
  originalBytes: number;
  derivativeBytes: number;
  kinds: DerivativeKind[];
  keys: string[];
  /** Avatar rows only: overlay rows re-pointed at the small copy. */
  swapped?: number;
  error?: string;
}

interface Options {
  apply: boolean;
  kind: "attachments" | "avatars" | "all";
  limit: number | null;
  report: string;
  /** Avatars: re-point overlay rows at the small copy (default on). */
  swap: boolean;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {
    apply: false,
    kind: "all",
    limit: null,
    report: "/tmp/image-backfill-report.json",
    swap: true,
  };
  for (const arg of argv) {
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--no-swap") opts.swap = false;
    else if (arg.startsWith("--kind=")) {
      const value = arg.slice("--kind=".length);
      if (value === "attachments" || value === "avatars" || value === "all") {
        opts.kind = value;
      } else {
        throw new Error(`Unknown --kind=${value}`);
      }
    } else if (arg.startsWith("--limit=")) {
      opts.limit = Number(arg.slice("--limit=".length));
    } else if (arg.startsWith("--report=")) {
      opts.report = arg.slice("--report=".length);
    } else {
      throw new Error(`Unknown argument ${arg}`);
    }
  }
  return opts;
}

function mb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

interface AttachmentRow {
  id: string;
  messageId: string;
  filename: string;
  contentType: string | null;
  size: number;
  width: number | null;
  height: number | null;
  storageKey: string;
}

async function loadAttachments(limit: number | null): Promise<AttachmentRow[]> {
  return prisma.attachment.findMany({
    where: { isImage: true, storageKey: { not: null } },
    select: {
      id: true,
      messageId: true,
      filename: true,
      contentType: true,
      size: true,
      width: true,
      height: true,
      storageKey: true,
    },
    orderBy: { size: "desc" },
    ...(limit ? { take: limit } : {}),
  }) as Promise<AttachmentRow[]>;
}

/** Every distinct avatar key any overlay row points at. */
async function loadAvatarKeys(limit: number | null): Promise<string[]> {
  const [presets, speakers, splits, overrides] = await Promise.all([
    prisma.characterPreset.findMany({
      where: { avatarKey: { not: null } },
      select: { avatarKey: true },
    }),
    prisma.speakerOverride.findMany({
      where: { avatarKey: { not: null } },
      select: { avatarKey: true },
    }),
    prisma.characterSplit.findMany({
      where: { avatarKey: { not: null } },
      select: { avatarKey: true },
    }),
    prisma.userOverride.findMany({
      where: { avatarKey: { not: null } },
      select: { avatarKey: true },
    }),
  ]);
  const keys = new Set<string>();
  for (const rows of [presets, speakers, splits, overrides]) {
    for (const row of rows) if (row.avatarKey) keys.add(row.avatarKey);
  }
  const list = [...keys];
  return limit ? list.slice(0, limit) : list;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log(
    `[backfill:images] mode=${opts.apply ? "APPLY" : "dry-run"} kind=${opts.kind}` +
      (opts.limit ? ` limit=${opts.limit}` : "")
  );

  const rows: ReportRow[] = [];

  if (opts.kind === "attachments" || opts.kind === "all") {
    const attachments = await loadAttachments(opts.limit);
    const totalBytes = attachments.reduce((a, r) => a + r.size, 0);
    console.log(
      `[backfill:images] attachments: ${attachments.length} images, ${mb(totalBytes)}`
    );

    let done = 0;
    let skipped = 0;
    let failed = 0;

    for (const att of attachments) {
      done++;
      if (done % 100 === 0) {
        console.log(
          `[backfill:images] ${done}/${attachments.length} (${skipped} skipped, ${failed} failed)`
        );
      }
      if (opts.apply && (await hasDerivative("attachment", att.id))) {
        skipped++;
        continue;
      }
      // GIFs are the animated ones in this archive; the plan only needs to know
      // that plus the declared size so the dry run can project without decoding.
      const plan = planDerivative({
        bytes: att.size,
        pages: (att.contentType || "").includes("gif") ? 2 : 1,
        width: att.width,
        height: att.height,
      });
      if (plan.action === "skip") {
        skipped++;
        continue;
      }
      if (!opts.apply) {
        rows.push({
          sourceKind: "attachment",
          sourceKey: att.id,
          label: att.filename,
          action: plan.action,
          originalBytes: att.size,
          derivativeBytes: 0,
          kinds: [],
          keys: [att.storageKey],
        });
        continue;
      }
      try {
        const work = await deriveAttachment({
          attachmentId: att.id,
          messageId: att.messageId,
          storageKey: att.storageKey,
          size: att.size,
        });
        if (work.results.length === 0) {
          skipped++;
          continue;
        }
        rows.push({
          sourceKind: "attachment",
          sourceKey: att.id,
          label: att.filename,
          action: work.plan.action,
          originalBytes: att.size,
          derivativeBytes: work.results.reduce((a, r) => a + r.bytes, 0),
          kinds: work.results.map((r) => r.kind),
          keys: work.results.map((r) => r.storageKey),
        });
      } catch (err) {
        failed++;
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[backfill:images] ${att.filename} failed: ${message}`);
        rows.push({
          sourceKind: "attachment",
          sourceKey: att.id,
          label: att.filename,
          action: "error",
          originalBytes: att.size,
          derivativeBytes: 0,
          kinds: [],
          keys: [],
          error: message,
        });
      }
    }
    console.log(
      `[backfill:images] attachments done: ${done} considered, ${skipped} skipped, ${failed} failed`
    );
  }

  if (opts.kind === "avatars" || opts.kind === "all") {
    const keys = await loadAvatarKeys(opts.limit);
    // Skip keys that already have a derivative, and keys that ARE a derivative
    // (a swapped row points at the small copy, which must not be re-derived).
    const existing = await prisma.imageDerivative.findMany({
      where: { sourceKind: "avatar" },
      select: { sourceKey: true, storageKey: true },
    });
    const derivedSources = new Set(existing.map((r) => r.sourceKey));
    const servedKeys = new Set(existing.map((r) => r.storageKey));
    const pending = keys.filter(
      (key) => !derivedSources.has(key) && !servedKeys.has(key)
    );
    console.log(
      `[backfill:images] avatars: ${keys.length} distinct keys, ${pending.length} to do`
    );
    let failed = 0;
    let swappedRows = 0;
    for (const key of pending) {
      if (!opts.apply) {
        rows.push({
          sourceKind: "avatar",
          sourceKey: key,
          label: key,
          action: "thumb",
          originalBytes: 0,
          derivativeBytes: 0,
          kinds: [],
          keys: [key],
        });
        continue;
      }
      try {
        const work = await deriveAvatar({ avatarKey: key });
        if (work.results.length === 0) continue;
        const thumb = work.results.find((r) => r.kind === "thumb");
        const swapped =
          opts.swap && thumb ? await swapAvatarKey(key, thumb.storageKey) : 0;
        swappedRows += swapped;
        rows.push({
          sourceKind: "avatar",
          sourceKey: key,
          label: key,
          action: work.plan.action,
          originalBytes: work.results[0].originalBytes,
          derivativeBytes: work.results.reduce((a, r) => a + r.bytes, 0),
          kinds: work.results.map((r) => r.kind),
          keys: work.results.map((r) => r.storageKey),
          swapped,
        });
      } catch (err) {
        failed++;
        console.warn(`[backfill:images] avatar ${key} failed:`, err);
      }
    }
    console.log(
      `[backfill:images] avatars done: ${failed} failed, ${swappedRows} overlay rows now use the small copy`
    );
  }

  const originals = rows.reduce((a, r) => a + r.originalBytes, 0);
  const derived = rows.reduce((a, r) => a + r.derivativeBytes, 0);
  const byKind = rows.reduce<Record<string, { n: number; bytes: number }>>(
    (acc, row) => {
      const k = row.action;
      acc[k] = acc[k] || { n: 0, bytes: 0 };
      acc[k].n++;
      acc[k].bytes += row.derivativeBytes;
      return acc;
    },
    {}
  );
  console.log(
    `[backfill:images] ${opts.apply ? "derived" : "would derive"} ${rows.length} images`
  );
  console.log(
    `[backfill:images] originals ${mb(originals)} → derived ${mb(derived)}${
      opts.apply ? "" : " (projected)"
    }`
  );
  for (const [kind, agg] of Object.entries(byKind)) {
    console.log(`  ${kind}: ${agg.n} (${mb(agg.bytes)})`);
  }

  await writeFile(
    opts.report,
    JSON.stringify(
      {
        mode: opts.apply ? "apply" : "dry-run",
        kind: opts.kind,
        generatedAt: new Date().toISOString(),
        minioBucket: config.MINIO_BUCKET_ATTACHMENTS,
        totals: { items: rows.length, originalsBytes: originals, derivativeBytes: derived, byAction: byKind },
        rows,
      },
      null,
      2
    )
  );
  console.log(`[backfill:images] report written to ${opts.report}`);

  await prisma.$disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error("[backfill:images] failed:", err);
  await prisma.$disconnect();
  process.exit(1);
});
