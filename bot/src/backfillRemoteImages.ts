/**
 * One-shot recovery sweep for images the archive only *links* to.
 *
 * Reads every message that points at an image by URL (a pasted link, or an embed
 * card's image), then copies the bytes into MinIO and records them in
 * `RemoteImage`. Run it after adding the table, and any time a sweep is wanted;
 * it is resumable because it re-reads what is already held.
 *
 * Usage (inside the compose network — MinIO is not published to the host):
 *   docker compose run --rm bot node dist/backfillRemoteImages.js            # report only
 *   docker compose run --rm bot node dist/backfillRemoteImages.js --apply
 *     --retry-failed   re-attempt URLs whose row holds no copy (dead ones 404 again)
 *     --limit=N        cap the number of URLs fetched in this run
 *     --report=path    write the per-URL result as JSON
 */
import { prisma } from "./db.js";
import { collectRemoteImageUrls, cacheRemoteImages } from "./remoteImages.js";
import { writeFileSync } from "fs";

interface Row {
  id: string;
  content: string | null;
  raw: unknown;
}

function argValue(name: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const retryFailed = process.argv.includes("--retry-failed");
  const limit = argValue("limit") ? Number(argValue("limit")) : undefined;
  const reportPath = argValue("report");

  // Only messages that reference an image by URL can contribute; the scan is the
  // same predicate the audit used, so nothing is missed by a narrower filter.
  const rows = await prisma.$queryRaw<Row[]>`
    SELECT id, content, raw FROM "Message"
    WHERE content ~* 'https?://'
       OR jsonb_array_length(coalesce(raw->'embeds','[]'::jsonb)) > 0
    ORDER BY "createdAt"`;

  const urls = new Set<string>();
  for (const row of rows) {
    for (const url of collectRemoteImageUrls(row.raw, row.content)) {
      urls.add(url);
    }
  }

  console.log(
    `[remote-images] ${rows.length} messages reference an image by URL; ${urls.size} distinct images`
  );

  if (!apply) {
    console.log(
      "[remote-images] report only — add --apply to copy the bytes into MinIO"
    );
    for (const url of urls) console.log(`  would fetch ${url}`);
    return;
  }

  const started = Date.now();
  const result = await cacheRemoteImages([...urls], "backfill", {
    retryFailed,
    limit,
  });

  console.log(
    `[remote-images] ${result.cached.length} copied, ${result.skipped.length} skipped (already held), ${result.skippedArchived.length} skipped (already in the archive), ${result.failed.length} failed` +
      (result.deferred > 0 ? `, ${result.deferred} deferred (limit)` : "")
  );
  for (const f of result.failed) console.log(`  failed ${f.url} — ${f.error}`);

  if (reportPath) {
    writeFileSync(
      reportPath,
      JSON.stringify(
        {
          ranAt: new Date().toISOString(),
          messagesScanned: rows.length,
          distinctImages: urls.size,
          ...result,
          seconds: Math.round((Date.now() - started) / 1000),
        },
        null,
        2
      )
    );
    console.log(`[remote-images] report written to ${reportPath}`);
  }

  const held = await prisma.remoteImage.count({
    where: { storageKey: { not: null } },
  });
  const missing = await prisma.remoteImage.count({
    where: { storageKey: null },
  });
  console.log(
    `[remote-images] RemoteImage now holds ${held} copies, ${missing} rows with no copy`
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error("[remote-images] failed:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
