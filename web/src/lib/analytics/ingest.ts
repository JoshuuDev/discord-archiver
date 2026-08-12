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
 * re-runs only process new bytes. Archives are ingested once, in rotation
 * order; the live file is tailed from its stored offset.
 *
 * Runs lazily from the admin analytics API (catch-up on dashboard view), so
 * no cron/container/deps are needed.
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
    const raw = await fs.readFile(p);
    const isGz = fileName.endsWith(".gz");

    let data: Buffer;
    if (isGz) {
      data = gunzipSync(raw);
    } else {
      data = start === 0 ? raw : raw.subarray(start);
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

    return { text: data.toString("utf8"), nextOffset: stat.size };
  } catch {
    return null;
  }
}

/**
 * Start byte for a log file on ingest. Archives: 0 unless their name is
 * already tracked (ingested exactly once, from the top); -1 = skip. Live
 * file: the stored watermark, or 0 on first run.
 *
 * NOTE: an archive whose rows were already consumed via the live tail
 * (dashboard viewed before rotation) re-adds them — acceptable duplication
 * at this scale vs. silently losing every un-viewed day at rotation.
 */
export function ingestStartFor(
  fileName: string,
  state: ReadonlyMap<string, number>
): number {
  if (fileName === LIVE_FILE) return state.get(LIVE_FILE) ?? 0;
  return state.has(fileName) ? -1 : 0;
}

/** One parsed log line → a PageView row (null for garbage/skipped paths). */
export function lineToPageView(
  line: string,
  secret: string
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
  const ipBot = matchCrawlerIp(parsed.remoteIp);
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
    networkType: classifyNetwork(parsed.remoteIp),
    status: parsed.status,
    durationMs: parsed.durationMs,
    size: parsed.size,
    createdAt: parsed.ts,
  };
}

// In-process lock: two dashboard views in parallel must not double-ingest.
let ingestLock: Promise<IngestResult> | null = null;

async function runIngest(): Promise<IngestResult> {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "analytics";
  const entries = await fs.readdir(/*turbopackIgnore: true*/ LOG_DIR).catch(() => [] as string[]);
  const archives = entries
    .filter((f) => /^access\.log\.\d+\.gz$/.test(f))
    .sort((a, b) => archiveNum(a) - archiveNum(b));

  const states = await prisma.ingestState.findMany();
  const stateMap = new Map(states.map((s) => [s.fileName, Number(s.byteOffset)]));

  let filesProcessed = 0;
  let rowsInserted = 0;
  const batches: Prisma.PageViewCreateManyInput[] = [];

  const flush = async () => {
    if (batches.length === 0) return;
    await prisma.pageView.createMany({ data: batches });
    rowsInserted += batches.length;
    batches.length = 0;
  };

  for (const fileName of [...archives, LIVE_FILE]) {
    const start = ingestStartFor(fileName, stateMap);
    if (start === -1) continue;

    const chunk = await readLogChunk(fileName, start);
    if (!chunk || !chunk.text) continue;
    filesProcessed += 1;

    for (const line of chunk.text.split("\n")) {
      const row = lineToPageView(line, secret);
      if (row) {
        batches.push(row);
        if (batches.length >= BATCH) await flush();
      }
    }
    await flush();

    await prisma.ingestState.upsert({
      where: { fileName },
      create: { fileName, byteOffset: BigInt(chunk.nextOffset) },
      update: { byteOffset: BigInt(chunk.nextOffset), updatedAt: new Date() },
    });
  }

  // Retention: keep the last 90 days of event rows.
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000);
  await prisma.searchEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
  await prisma.pageView.deleteMany({ where: { createdAt: { lt: cutoff } } });

  return { filesProcessed, rowsInserted };
}

export function ingestCaddyLogs(): Promise<IngestResult> {
  if (!ingestLock) {
    ingestLock = runIngest().finally(() => {
      ingestLock = null;
    });
  }
  return ingestLock;
}
