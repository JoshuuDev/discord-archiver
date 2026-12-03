/**
 * DB-backed analytics tests: log ingest de-duplication (copytruncate),
 * time-zone day buckets in the report, and atomic read-progress updates.
 * Needs DATABASE_URL (CI seeds a fresh database). Cleans up its own rows.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

const logDir = mkdtempSync(path.join(tmpdir(), "caddy-logs-"));
process.env.CADDY_LOG_DIR = logDir;

const TEST_PATH = "/archive/section/zz-report-test";
const TEST_USER = "zz-report-test-user";
const TEST_SECTION = "zz-report-test-section";

function line(ts: number, uri: string, ip = "203.0.113.10", duration = 0.01): string {
  return JSON.stringify({
    level: "info",
    ts,
    msg: "handled request",
    request: {
      remote_ip: ip,
      method: "GET",
      uri,
      headers: { "User-Agent": ["Mozilla/5.0 Firefox/152.0"] },
    },
    duration,
    size: 100,
    status: 200,
  });
}

async function main() {
  const { prisma } = await import("../db");
  const { ingestCaddyLogs } = await import("./ingest");
  const { buildAnalyticsReport, calendarDays, resolveWindow } = await import("./report");
  const { handleTrackEvent } = await import("./events");

  // IngestState is keyed by file name only; keep whatever a real install
  // has and put it back afterwards.
  const savedStates = await prisma.ingestState.findMany();
  const cleanup = async () => {
    await prisma.pageView.deleteMany({ where: { path: TEST_PATH } });
    await prisma.ingestState.deleteMany({});
    await prisma.userSectionView.deleteMany({ where: { userId: TEST_USER } });
  };
  await cleanup();

  try {
    // ── calendarDays: plain calendar math, crosses months/leap days ──────
    assert.deepEqual(calendarDays("2028-03-01", 3), ["2028-02-28", "2028-02-29", "2028-03-01"]);

    // ── Ingest: copytruncate copies already-read lines into the archive ──
    // Yesterday 03:00Z (recent, so retention never touches it).
    const today = new Date();
    const dayD = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1)
    );
    const iso = (t: Date) => t.toISOString().slice(0, 10);
    const dayBefore = iso(new Date(dayD.getTime() - 86_400_000));
    const base = dayD.getTime() / 1000 + 3 * 3600;
    const a = line(base, TEST_PATH, "203.0.113.10", 0.011);
    const b = line(base + 60, TEST_PATH, "203.0.113.147", 0.012);
    const c = line(base + 120, TEST_PATH, "203.0.113.148", 0.013);
    const d = line(base + 180, TEST_PATH, "203.0.113.149", 0.014);

    writeFileSync(path.join(logDir, "access.log"), `${a}\n${b}\n`);
    const first = await ingestCaddyLogs();
    assert.equal(first.rowsInserted, 2, "live file ingested");

    // Rotation: archive holds a, b (already stored) and c; live restarts with d.
    writeFileSync(path.join(logDir, "access.log.1.gz"), gzipSync(`${a}\n${b}\n${c}\n`));
    writeFileSync(path.join(logDir, "access.log"), `${d}\n`);
    const second = await ingestCaddyLogs();
    assert.equal(second.rowsInserted, 2, "only the new lines c and d are inserted");
    assert.equal(
      await prisma.pageView.count({ where: { path: TEST_PATH } }),
      4,
      "no duplicate rows after copytruncate"
    );

    // Re-reading everything from scratch is a no-op.
    await prisma.ingestState.deleteMany({});
    const third = await ingestCaddyLogs();
    assert.equal(third.rowsInserted, 0, "re-ingest inserts nothing");

    // ── Report: local-time day buckets ───────────────────────────────────
    // Rows sit at 03:00-03:03Z on day D = the previous evening in New York.
    const now = new Date(dayD.getTime() + 12 * 3600_000);
    const ny = await resolveWindow("America/New_York", 30, now);
    assert.equal(ny.days.at(-1), iso(dayD), "today is the local date");
    assert.equal(ny.days.length, 30);
    const sinceLocal = new Intl.DateTimeFormat("en-GB", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(ny.since);
    assert.equal(sinceLocal, "00:00", "window starts at local midnight");
    assert.equal(ny.days[0], iso(new Date(dayD.getTime() - 29 * 86_400_000)));
    const nyReport = await buildAnalyticsReport(ny, now);
    const nyDay = (day: string) => nyReport.daily.find((r) => r.day === day)?.views ?? 0;
    assert.ok(nyDay(dayBefore) >= 4, "evening views land on the local day");
    assert.equal(nyReport.daily.length, 30, "every day present (zero-filled)");

    const utc = await resolveWindow("UTC", 30, now);
    const utcReport = await buildAnalyticsReport(utc, now);
    assert.ok(
      (utcReport.daily.find((r) => r.day === iso(dayD))?.views ?? 0) >= 4,
      "same views land on day D in UTC"
    );
    assert.ok(utcReport.hourly.hourOfDay[3] >= 4, "hour-of-day in UTC");
    const nyHour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" })
        .format(new Date(base * 1000))
    );
    assert.ok(nyReport.hourly.hourOfDay[nyHour] >= 4, "hour-of-day in New York");

    const bogus = await resolveWindow("Not/AZone", 30, now);
    assert.equal(bogus.timeZone, "UTC", "unknown zone falls back to UTC");

    // ── Read progress: concurrent view + scrolls never drop or regress ───
    const ctx = { userId: TEST_USER, ip: "127.0.0.1" };
    await Promise.all([
      handleTrackEvent({ type: "view", sectionId: TEST_SECTION }, ctx),
      handleTrackEvent({ type: "scroll", sectionId: TEST_SECTION, depth: 75, durationMs: 4000 }, ctx),
      handleTrackEvent({ type: "scroll", sectionId: TEST_SECTION, depth: 25, durationMs: 2000 }, ctx),
    ]);
    const row = await prisma.userSectionView.findUnique({
      where: { userId_sectionId: { userId: TEST_USER, sectionId: TEST_SECTION } },
    });
    assert.ok(row, "progress row exists");
    assert.equal(row!.viewCount, 1);
    assert.equal(row!.maxScrollDepth, 75, "depth never goes down");
    assert.equal(row!.totalSeconds, 6, "time deltas add up");

    console.log("report tests passed");
  } finally {
    await cleanup();
    if (savedStates.length > 0) {
      await prisma.ingestState.createMany({
        data: savedStates.map(({ fileName, byteOffset, contentHash }) => ({
          fileName,
          byteOffset,
          contentHash,
        })),
      });
    }
    rmSync(logDir, { recursive: true, force: true });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
