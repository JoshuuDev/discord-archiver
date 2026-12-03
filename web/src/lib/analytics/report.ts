import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { PUBLIC_ROUTE_TYPES } from "./traffic";

/**
 * Admin analytics report, aggregated in Postgres.
 *
 * The dashboard used to pull every PageView/SearchEvent/UserEvent row of the
 * window into Node and bucket them one by one (building an Intl formatter per
 * row for local time). Each card is now one GROUP BY, run in parallel.
 *
 * Days and hours are bucketed in the viewer's time zone, and the window
 * starts at local midnight `windowDays - 1` days ago, so the first day is a
 * whole day and today's local date is always present (zero-filled).
 */

export interface ReportWindow {
  timeZone: string;
  /** UTC instant of local midnight, first day of the window. */
  since: Date;
  /** Local calendar days, oldest first ("YYYY-MM-DD"). */
  days: string[];
}

/** Local calendar days ending at `today` ("YYYY-MM-DD"), oldest first. */
export function calendarDays(today: string, count: number): string[] {
  const [y, m, d] = today.split("-").map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Resolve the window in Postgres so the database's own tz rules decide local
 * midnight. Falls back to UTC if Postgres does not know the zone name.
 */
export async function resolveWindow(
  timeZone: string,
  windowDays: number,
  now: Date = new Date()
): Promise<ReportWindow> {
  const query = (tz: string) =>
    prisma.$queryRaw<{ since: Date; today: string }[]>(Prisma.sql`
      SELECT
        ((date_trunc('day', ${now}::timestamptz AT TIME ZONE ${tz})
          - (${windowDays - 1})::int * interval '1 day')
          AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS since,
        to_char(${now}::timestamptz AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS today
    `);
  let tz = timeZone;
  let rows: { since: Date; today: string }[];
  try {
    rows = await query(tz);
  } catch {
    tz = "UTC";
    rows = await query(tz);
  }
  const { since, today } = rows[0];
  return { timeZone: tz, since, days: calendarDays(today, windowDays) };
}

/** Local wall-clock timestamp of a stored (UTC) createdAt column. */
const local = (tz: string, col = Prisma.raw(`"createdAt"`)) =>
  Prisma.sql`((${col} AT TIME ZONE 'UTC') AT TIME ZONE ${tz})`;

const publicViews = (since: Date) => Prisma.sql`
  "createdAt" >= ${since}
  AND "routeType" IN (${Prisma.join([...PUBLIC_ROUTE_TYPES])})
  AND "status" IN (200, 304)`;

export function refererHost(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

const n = (v: bigint | number | null | undefined) => Number(v ?? 0);

function topN<T>(m: Map<T, number>, count: number): [T, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, count);
}

export async function buildAnalyticsReport(
  win: ReportWindow,
  now: Date = new Date()
) {
  const { timeZone: tz, since, days } = win;
  const hourMs = 3_600_000;
  const currentHourStart = Math.floor(now.getTime() / hourMs) * hourMs;
  const last24Start = new Date(currentHourStart - 23 * hourMs);
  const where = publicViews(since);

  const [
    dailyRows,
    hourOfDayRows,
    last24Rows,
    totalsRows,
    sectionRows,
    refererRows,
    deviceRows,
    networkRows,
    botRows,
    searchTotalsRows,
    queryRows,
    recentSearches,
    clickRows,
    settingRows,
  ] = await Promise.all([
    prisma.$queryRaw<{ day: string; views: bigint; visitors: bigint; bots: bigint }[]>(Prisma.sql`
      SELECT to_char(${local(tz)}, 'YYYY-MM-DD') AS day,
             count(*) FILTER (WHERE NOT "isBot") AS views,
             count(DISTINCT "visitorHash") FILTER (WHERE NOT "isBot") AS visitors,
             count(*) FILTER (WHERE "isBot") AS bots
      FROM "PageView" WHERE ${where}
      GROUP BY 1`),
    prisma.$queryRaw<{ hour: number; views: bigint }[]>(Prisma.sql`
      SELECT extract(hour FROM ${local(tz)})::int AS hour, count(*) AS views
      FROM "PageView" WHERE ${where} AND NOT "isBot"
      GROUP BY 1`),
    prisma.$queryRaw<{ hour: string; views: bigint }[]>(Prisma.sql`
      SELECT to_char(${local(tz)}, 'YYYY-MM-DD"T"HH24') AS hour, count(*) AS views
      FROM "PageView" WHERE ${where} AND NOT "isBot" AND "createdAt" >= ${last24Start}
      GROUP BY 1`),
    prisma.$queryRaw<{ views: bigint; visitors: bigint; bots: bigint; total: bigint }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE NOT "isBot") AS views,
             count(DISTINCT "visitorHash") FILTER (WHERE NOT "isBot") AS visitors,
             count(*) FILTER (WHERE "isBot") AS bots,
             count(*) AS total
      FROM "PageView" WHERE ${where}`),
    prisma.$queryRaw<{ sectionId: string; views: bigint; name: string | null }[]>(Prisma.sql`
      SELECT p."sectionId", count(*) AS views, s."name"
      FROM "PageView" p LEFT JOIN "Section" s ON s."id" = p."sectionId"
      WHERE p."createdAt" >= ${since} AND p."routeType" = 'section'
        AND p."status" IN (200, 304) AND NOT p."isBot" AND p."sectionId" IS NOT NULL
      GROUP BY p."sectionId", s."name"
      ORDER BY views DESC LIMIT 10`),
    prisma.$queryRaw<{ referer: string; views: bigint }[]>(Prisma.sql`
      SELECT "referer", count(*) AS views
      FROM "PageView" WHERE ${where} AND NOT "isBot" AND "referer" IS NOT NULL
      GROUP BY 1`),
    prisma.$queryRaw<{ type: string | null; views: bigint }[]>(Prisma.sql`
      SELECT "deviceType" AS type, count(*) AS views
      FROM "PageView" WHERE ${where} AND NOT "isBot" GROUP BY 1`),
    prisma.$queryRaw<{ type: string | null; views: bigint }[]>(Prisma.sql`
      SELECT "networkType" AS type, count(*) AS views
      FROM "PageView" WHERE ${where} AND NOT "isBot" GROUP BY 1`),
    prisma.$queryRaw<{ name: string; views: bigint }[]>(Prisma.sql`
      SELECT coalesce("botName", 'unknown') AS name, count(*) AS views
      FROM "PageView" WHERE ${where} AND "isBot"
      GROUP BY 1 ORDER BY views DESC LIMIT 10`),
    prisma.$queryRaw<{ public: bigint; misses: bigint; signedIn: bigint }[]>(Prisma.sql`
      SELECT count(*) FILTER (WHERE "userId" IS NULL) AS public,
             count(*) FILTER (WHERE "userId" IS NULL AND "resultCount" = 0) AS misses,
             count(*) FILTER (WHERE "userId" IS NOT NULL) AS "signedIn"
      FROM "SearchEvent" WHERE "createdAt" >= ${since}`),
    prisma.$queryRaw<{ query: string; signedIn: boolean; count: bigint; misses: bigint }[]>(Prisma.sql`
      SELECT "query", ("userId" IS NOT NULL) AS "signedIn", count(*) AS count,
             count(*) FILTER (WHERE "resultCount" = 0) AS misses
      FROM "SearchEvent" WHERE "createdAt" >= ${since}
      GROUP BY 1, 2`),
    prisma.searchEvent.findMany({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 25,
      select: { query: true, resultCount: true, userId: true, createdAt: true },
    }),
    prisma.$queryRaw<{ key: string; count: bigint }[]>(Prisma.sql`
      SELECT "key", count(*) AS count FROM "UserEvent"
      WHERE "createdAt" >= ${since} AND "type" = 'click' AND "key" IS NOT NULL
      GROUP BY 1 ORDER BY count DESC LIMIT 15`),
    prisma.$queryRaw<{ key: string; count: bigint; users: bigint }[]>(Prisma.sql`
      SELECT "key", count(*) AS count, count(DISTINCT "userId") AS users FROM "UserEvent"
      WHERE "createdAt" >= ${since} AND "type" = 'settings_change' AND "key" IS NOT NULL
      GROUP BY 1 ORDER BY count DESC LIMIT 10`),
  ]);

  // ── Traffic ────────────────────────────────────────────────────────────
  const byDay = new Map(dailyRows.map((r) => [r.day, r]));
  const hourOfDay = Array.from({ length: 24 }, () => 0);
  for (const r of hourOfDayRows) hourOfDay[r.hour] = n(r.views);

  // 24 local-hour keys ending at the current hour (same keys the SQL emits).
  const hourFmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const hourKeyOf = (d: Date) => {
    const p = Object.fromEntries(hourFmt.formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}`;
  };
  const last24 = new Map<string, number>();
  for (let i = 0; i < 24; i++) {
    last24.set(hourKeyOf(new Date(currentHourStart - (23 - i) * hourMs)), 0);
  }
  for (const r of last24Rows) {
    if (last24.has(r.hour)) last24.set(r.hour, n(r.views));
  }

  const refererCounts = new Map<string, number>();
  for (const r of refererRows) {
    const host = refererHost(r.referer);
    if (host) refererCounts.set(host, (refererCounts.get(host) ?? 0) + n(r.views));
  }
  const deviceCounts = new Map(deviceRows.map((r) => [r.type ?? "unknown", n(r.views)]));
  const networkCounts = new Map(networkRows.map((r) => [r.type ?? "unknown", n(r.views)]));
  const totals = totalsRows[0];

  // ── Search ─────────────────────────────────────────────────────────────
  const st = searchTotalsRows[0];
  const publicSearches = n(st?.public);
  const zeroResultSearches = n(st?.misses);
  const queryCounts = new Map<string, number>();
  const missCounts = new Map<string, number>();
  const signedInCounts = new Map<string, number>();
  for (const r of queryRows) {
    if (r.signedIn) {
      signedInCounts.set(r.query, n(r.count));
    } else {
      queryCounts.set(r.query, n(r.count));
      if (n(r.misses) > 0) missCounts.set(r.query, n(r.misses));
    }
  }

  return {
    windowDays: days.length,
    timeZone: tz,
    since: since.toISOString(),
    daily: days.map((day) => ({
      day,
      views: n(byDay.get(day)?.views),
      visitors: n(byDay.get(day)?.visitors),
    })),
    hourly: {
      hourOfDay,
      last24h: [...last24.entries()].map(([hour, views]) => ({ hour, views })),
    },
    bots: {
      views: n(totals?.bots),
      totalViews: n(totals?.total),
      daily: days.map((day) => ({ day, views: n(byDay.get(day)?.bots) })),
      topBots: botRows.map((r) => ({ name: r.name, views: n(r.views) })),
    },
    totals: {
      views: n(totals?.views),
      visitors: n(totals?.visitors),
      searches: publicSearches,
      zeroResultSearches,
      signedInSearches: n(st?.signedIn),
    },
    topSections: sectionRows.map((r) => ({
      id: r.sectionId,
      name: r.name ?? r.sectionId,
      views: n(r.views),
    })),
    topReferrers: topN(refererCounts, 10).map(([host, views]) => ({ host, views })),
    devices: (["desktop", "mobile", "tablet", "unknown"] as const).map((type) => ({
      type,
      views: deviceCounts.get(type) ?? 0,
    })),
    networks: (["residential", "hosting", "proxy", "tor", "unknown"] as const).map((type) => ({
      type,
      views: networkCounts.get(type) ?? 0,
    })),
    topQueries: topN(queryCounts, 15).map(([query, count]) => ({ query, count })),
    topMisses: topN(missCounts, 15).map(([query, count]) => ({ query, count })),
    zeroResultRate: publicSearches > 0 ? zeroResultSearches / publicSearches : 0,
    recentSearches: recentSearches.map((s) => ({
      query: s.query,
      resultCount: s.resultCount,
      signedIn: !!s.userId,
      at: s.createdAt.toISOString(),
    })),
    signedInTopQueries: topN(signedInCounts, 10).map(([query, count]) => ({ query, count })),
    topClicks: clickRows.map((r) => ({ key: r.key, count: n(r.count) })),
    settingsSummary: settingRows.map((r) => ({
      key: r.key,
      count: n(r.count),
      users: n(r.users),
    })),
  };
}

export type AnalyticsReport = Awaited<ReturnType<typeof buildAnalyticsReport>>;
