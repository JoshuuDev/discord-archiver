import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  classifyDeviceType,
  classifyPath,
  dailySalt,
  hashIp,
  matchBotUa,
  parseCaddyLine,
} from "./logParse";
import { matchCrawlerIp } from "./botIps";
import { classifyNetwork } from "./networkType";

/**
 * Caddy access-log ingestion (Tier 0 analytics).
 *
 * Reads the host-mounted log dir (/caddy-logs) — rotated daily by host
 * logrotate into access.log.N.gz archives — and appends one PageView row
 * per request, tracking a byte-offset watermark per file in IngestState so
 * re-runs only process new bytes. Archives are identified by CONTENT hash
 * (logrotate recycles names nightly, so names are not stable identity);
 * the live file is tailed from its stored offset, restarting at 0 when
 * logrotate's copytruncate empties it overnight.
 *
 * Runs on a timer inside the web server (see src/instrumentation.ts) and as
 * a catch-up when the admin analytics page loads. It used to run ONLY on
 * dashboard views, and logrotate keeps 7 days, so any week nobody opened the
 * dashboard was lost for good.
 *
 * Re-reading a line is harmless: PageView has a unique request key
 * (migration 20261203020000) and inserts skip duplicates. That matters
 * because copytruncate copies already-ingested live lines into the archive.
 */

const LOG_DIR = process.env.CADDY_LOG_DIR ?? "/caddy-logs";
const LIVE_FILE = "access.log";
const RETENTION_DAYS = 90;
const BATCH = 500;

export interface IngestResult {
  filesProcessed: number;
  rowsInserted: number;
}

const archiveNum = (f: string) => parseInt(f.match(/\.(\d+)\.gz$/)![1], 10);

/** Read a log chunk starting at byte `start`; never advance past an incomplete trailing line. */
async function readLogChunk(
  fileName: string,
  start: number
): Promise<{ text: string; nextOffset: number } | null> {
  const p = path.join(/*turbopackIgnore: true*/ LOG_DIR, fileName);
  try {
    const stat = await fs.stat(p);
    if (start >= stat.size) return null;
    const isGz = fileName.endsWith(".gz");

    let data: Buffer;
    if (isGz) {
      data = gunzipSync(await fs.readFile(p));
    } else {
      // Only read the new tail of the live file, not the whole day's log.
      const fh = await fs.open(p, "r");
      try {
        const len = stat.size - start;
        data = Buffer.alloc(len);
        let read = 0;
        while (read < len) {
          const { bytesRead } = await fh.read(data, read, len - read, start + read);
          if (bytesRead === 0) break;
          read += bytesRead;
        }
        data = data.subarray(0, read);
      } finally {
        await fh.close();
      }
    }

    if (!isGz) {
      // The writer may be mid-line; only consume complete lines (ending in \n)
      // so the partial line is re-read once it finishes.
      const lastNl = data.lastIndexOf(0x0a);
      if (lastNl === -1) return null;
      if (lastNl !== data.length - 1) {
        return {
          text: data.subarray(0, lastNl + 1).toString("utf8"),
          nextOffset: start + lastNl + 1,
        };
      }
    }

    return { text: data.toString("utf8"), nextOffset: isGz ? stat.size : start + data.length };
  } catch (err) {
    console.error(`[analytics] could not read ${fileName}:`, err);
    return null;
  }
}

/** First-line hash of the live access log (used to detect copytruncate). */
async function peekLiveHeadHash(): Promise<string | null> {
  const p = path.join(/*turbopackIgnore: true*/ LOG_DIR, LIVE_FILE);
  try {
    const fh = await fs.open(p, "r");
    try {
      const buf = Buffer.alloc(8192);
      const { bytesRead } = await fh.read(buf, 0, 8192, 0);
      return hashFirstLine(buf.subarray(0, bytesRead).toString("utf8"));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** SHA-256 of the first complete line, or null if the file has none yet. */
export function hashFirstLine(text: string): string | null {
  const nl = text.indexOf("\n");
  if (nl <= 0) return null;
  return createHash("sha256").update(text.slice(0, nl)).digest("hex");
}

/**
 * Start byte for a log file on ingest.
 *
 * Live file: the stored watermark, or 0 on first run. logrotate's
 * copytruncate empties the live file in place every night, so a watermark
 * past EOF means "rotated since last read" → restart from 0. If the new
 * day's file grows past the old watermark before anyone opens the
 * dashboard, size-alone cannot see the rotation — `liveHeadChanged` is the
 * first-line hash flip that catches that case.
 *
 * Archives: skip only when the same NAME holds the same SIZE as last time.
 * logrotate recycles archive names nightly (.1 → .2, …), so a name match
 * alone is NOT identity — a recycled name carrying different bytes is
 * re-read, and the content-hash dedup in runIngest decides whether the
 * bytes are actually new.
 */
export function ingestStartFor(
  fileName: string,
  state: ReadonlyMap<string, number>,
  fileSize: number,
  liveHeadChanged = false
): number {
  if (fileName === LIVE_FILE) {
    if (liveHeadChanged) return 0;
    const watermark = state.get(LIVE_FILE) ?? 0;
    return fileSize < watermark ? 0 : watermark;
  }
  const seen = state.get(fileName);
  return seen !== undefined && seen === fileSize ? -1 : 0;
}

/** Content hashes of every archive already ingested (under any name). */
export function seenArchiveHashes(
  states: readonly { contentHash: string | null }[]
): Set<string> {
  return new Set(
    states.map((s) => s.contentHash).filter((h): h is string => h !== null)
  );
}

/**
 * Memoize a per-IP classifier. The crawler/network lookups scan a few
 * thousand ranges each, and one visitor's IP repeats on every line.
 */
export function memoByIp<T>(fn: (ip: string) => T): (ip: string) => T {
  const cache = new Map<string, T>();
  return (ip) => {
    let v = cache.get(ip);
    if (v === undefined && !cache.has(ip)) {
      v = fn(ip);
      if (cache.size > 50_000) cache.clear();
      cache.set(ip, v);
    }
    return v as T;
  };
}

export interface IpClassifiers {
  crawler: (ip: string) => string | null;
  network: (ip: string) => ReturnType<typeof classifyNetwork>;
}

const directClassifiers: IpClassifiers = {
  crawler: matchCrawlerIp,
  network: classifyNetwork,
};

/** One parsed log line → a PageView row (null for garbage/skipped paths). */
export function lineToPageView(
  line: string,
  secret: string,
  ip: IpClassifiers = directClassifiers
): Prisma.PageViewCreateManyInput | null {
  const parsed = parseCaddyLine(line);
  if (!parsed) return null;
  const cls = classifyPath(parsed.path);
  if (cls.routeType === "skip") return null;
  // Next.js <Link> prefetches (Next-Router-Prefetch: 1) are cache-warming
  // RSC requests: one page load fires one per visible section/legal link,
  // which would otherwise count dozens of fake "views" per real visit.
  // Real navigations (incl. client-side RSC) do NOT send that header.
  if (parsed.isPrefetch) return null;

  const uaBot = matchBotUa(parsed.userAgent);
  const ipBot = ip.crawler(parsed.remoteIp);
  // Empty/missing UA = a script (real browsers always send one).
  const isBot = parsed.userAgent ? uaBot !== null || ipBot !== null : true;

  return {
    path: parsed.path,
    routeType: cls.routeType,
    sectionId: cls.sectionId,
    messageId: cls.messageId,
    visitorHash: parsed.remoteIp ? hashIp(parsed.remoteIp, dailySalt(secret, parsed.ts)) : null,
    referer: parsed.referer,
    isBot,
    botName: isBot ? (uaBot ?? ipBot ?? "unknown") : null,
    deviceType: classifyDeviceType(parsed.userAgent),
    networkType: ip.network(parsed.remoteIp),
    status: parsed.status,
    durationMs: parsed.durationMs,
    size: parsed.size,
    createdAt: parsed.ts,
  };
}

// In-process lock: the timer and a dashboard view must not ingest at once.
let ingestLock: Promise<IngestResult> | null = null;

/** Outcome of the most recent ingest run, shown on the dashboard. */
export interface IngestStatus {
  lastRunAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  lastResult: IngestResult | null;
}
const status: IngestStatus = {
  lastRunAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastResult: null,
};
export function ingestStatus(): IngestStatus {
  return { ...status };
}

const RETENTION_EVERY_MS = 60 * 60_000;
let lastRetentionAt = 0;

async function runIngest(): Promise<IngestResult> {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "analytics";
  const entries = await fs.readdir(/*turbopackIgnore: true*/ LOG_DIR).catch((): string[] => []);
  const archives = entries
    .filter((f) => /^access\.log\.\d+\.gz$/.test(f))
    .sort((a, b) => archiveNum(a) - archiveNum(b));

  const states = await prisma.ingestState.findMany();
  const stateMap = new Map(states.map((s) => [s.fileName, Number(s.byteOffset)]));
  const seenHashes = seenArchiveHashes(states);
  const liveStoredHash =
    states.find((s) => s.fileName === LIVE_FILE)?.contentHash ?? null;
  const liveHeadHash = await peekLiveHeadHash();

  let filesProcessed = 0;
  let rowsInserted = 0;
  const batches: Prisma.PageViewCreateManyInput[] = [];
  const classifiers: IpClassifiers = {
    crawler: memoByIp(matchCrawlerIp),
    network: memoByIp(classifyNetwork),
  };

  const flush = async () => {
    if (batches.length === 0) return;
    // Lines already stored (copytruncate copies, re-read archives) are
    // skipped by the PageView_request_key unique index.
    const { count } = await prisma.pageView.createMany({
      data: batches,
      skipDuplicates: true,
    });
    rowsInserted += count;
    batches.length = 0;
  };

  for (const fileName of [...archives, LIVE_FILE]) {
    const stat = await fs
      .stat(path.join(/*turbopackIgnore: true*/ LOG_DIR, fileName))
      .catch(() => null);
    if (!stat) continue;

    const liveHeadChanged =
      fileName === LIVE_FILE &&
      liveStoredHash !== null &&
      liveHeadHash !== null &&
      liveStoredHash !== liveHeadHash;
    const start = ingestStartFor(fileName, stateMap, stat.size, liveHeadChanged);
    if (start === -1) continue;

    const chunk = await readLogChunk(fileName, start);
    if (!chunk || !chunk.text) continue;
    filesProcessed += 1;

    // Archives are identified by CONTENT, not name: logrotate recycles
    // names nightly, so a rotated-in file may carry bytes already ingested
    // under an older name. Skip those (record the name so the size fast
    // path covers it on the next run). The live file stores the first-line
    // hash instead, so a copytruncate rewrite is visible even after the
    // new file has grown past yesterday's watermark.
    let contentHash: string | null = null;
    if (fileName !== LIVE_FILE) {
      contentHash = createHash("sha256").update(chunk.text).digest("hex");
      if (seenHashes.has(contentHash)) {
        await prisma.ingestState.upsert({
          where: { fileName },
          create: { fileName, byteOffset: BigInt(chunk.nextOffset), contentHash },
          update: { byteOffset: BigInt(chunk.nextOffset), contentHash, updatedAt: new Date() },
        });
        continue;
      }
    }

    for (const line of chunk.text.split("\n")) {
      const row = lineToPageView(line, secret, classifiers);
      if (row) {
        batches.push(row);
        if (batches.length >= BATCH) await flush();
      }
    }
    await flush();
    if (fileName === LIVE_FILE) contentHash = liveHeadHash;
    if (contentHash) seenHashes.add(contentHash);

    await prisma.ingestState.upsert({
      where: { fileName },
      create: { fileName, byteOffset: BigInt(chunk.nextOffset), contentHash },
      update: { byteOffset: BigInt(chunk.nextOffset), contentHash, updatedAt: new Date() },
    });
  }

  // Retention: keep the last 90 days of event rows (checked hourly at most).
  if (Date.now() - lastRetentionAt > RETENTION_EVERY_MS) {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
    await prisma.searchEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
    await prisma.pageView.deleteMany({ where: { createdAt: { lt: cutoff } } });
    lastRetentionAt = Date.now();
  }

  return { filesProcessed, rowsInserted };
}

export function ingestCaddyLogs(): Promise<IngestResult> {
  if (!ingestLock) {
    status.lastRunAt = new Date();
    ingestLock = runIngest()
      .then(
        (result) => {
          status.lastSuccessAt = new Date();
          status.lastError = null;
          status.lastResult = result;
          if (result.rowsInserted > 0) {
            console.log(
              `[analytics] ingested ${result.rowsInserted} pageviews from ${result.filesProcessed} log file(s)`
            );
          }
          return result;
        },
        (err: unknown) => {
          status.lastError = err instanceof Error ? err.message : String(err);
          console.error("[analytics] log ingest failed:", err);
          throw err;
        }
      )
      .finally(() => {
        ingestLock = null;
      });
  }
  return ingestLock;
}

/**
 * Wait for an ingest run, but give up waiting after `ms` so a large catch-up
 * never holds the dashboard hostage. The run keeps going in the background
 * and the next load sees its rows. Errors are reported via ingestStatus().
 */
export async function ingestWithin(ms: number): Promise<IngestResult | null> {
  const run = ingestCaddyLogs().catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([run, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
