import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ingestCaddyLogs } from "@/lib/analytics/ingest";
import { computeHourly, dayKey } from "@/lib/analytics/traffic";

export const dynamic = "force-dynamic";

const WINDOW_DAYS = 30;
/** Route types that count as "public pageviews" (api/admin/editor/other are not). */
const PUBLIC_ROUTES = ["home", "section", "legal", "file"];

/** Validates an IANA timezone name; returns undefined for missing/invalid. */
function validTimeZone(tz: string | null): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function refererHost(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const timeZone = validTimeZone(req.nextUrl.searchParams.get("tz")) ?? "UTC";

  // Lazy catch-up: ingest anything new from the Caddy log before querying.
  const ingest = await ingestCaddyLogs();

  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);

  // ── Traffic (Caddy log) ────────────────────────────────────────────────
  // One pass over public routes; humans and bots are split after the query
  // so bot traffic can be shown (and kept out of every other card).
  const allViews = await prisma.pageView.findMany({
    where: {
      createdAt: { gte: since },
      routeType: { in: PUBLIC_ROUTES },
    },
    select: {
      createdAt: true,
      visitorHash: true,
      routeType: true,
      sectionId: true,
      referer: true,
      deviceType: true,
      botName: true,
      networkType: true,
      isBot: true,
    },
  });
  const views = allViews.filter((v) => !v.isBot);
  const botViews = allViews.filter((v) => v.isBot);

  const daily = new Map<string, { views: number; visitors: Set<string> }>();
  const botDaily = new Map<string, number>();
  for (let i = WINDOW_DAYS - 1; i >= 0; i--) {
    daily.set(dayKey(new Date(Date.now() - i * 86_400_000)), { views: 0, visitors: new Set() });
    botDaily.set(dayKey(new Date(Date.now() - i * 86_400_000)), 0);
  }

  for (const v of botViews) {
    const k = dayKey(v.createdAt, timeZone);
    if (botDaily.has(k)) botDaily.set(k, (botDaily.get(k) ?? 0) + 1);
  }

  const botCounts = new Map<string, number>();
  for (const v of botViews) {
    const n = v.botName ?? "unknown";
    botCounts.set(n, (botCounts.get(n) ?? 0) + 1);
  }

  const sectionCounts = new Map<string, number>();
  const refererCounts = new Map<string, number>();
  const deviceCounts = new Map<string, number>();
  const networkCounts = new Map<string, number>();

  for (const v of views) {
    const k = dayKey(v.createdAt, timeZone);
    const bucket = daily.get(k);
    if (bucket) {
      bucket.views += 1;
      if (v.visitorHash) bucket.visitors.add(v.visitorHash);
    }
    if (v.routeType === "section" && v.sectionId) {
      sectionCounts.set(v.sectionId, (sectionCounts.get(v.sectionId) ?? 0) + 1);
    }
    const host = refererHost(v.referer);
    if (host) refererCounts.set(host, (refererCounts.get(host) ?? 0) + 1);
    const device = v.deviceType ?? "unknown";
    deviceCounts.set(device, (deviceCounts.get(device) ?? 0) + 1);
    const network = v.networkType ?? "unknown";
    networkCounts.set(network, (networkCounts.get(network) ?? 0) + 1);
  }

  const hourly = computeHourly(views, new Date(), timeZone);

  const topSectionIds = [...sectionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([id]) => id);
  const sections = await prisma.section.findMany({
    where: { id: { in: topSectionIds } },
    select: { id: true, name: true },
  });
  const sectionName = new Map(sections.map((s) => [s.id, s.name]));

  const totalViews = views.length;
  const totalVisitors = new Set(views.map((v) => v.visitorHash).filter(Boolean)).size;

  // ── Search (SearchEvent) ───────────────────────────────────────────────
  const searches = await prisma.searchEvent.findMany({
    where: { createdAt: { gte: since } },
    select: { query: true, resultCount: true, userId: true, createdAt: true },
  });

  const publicSearches = searches.filter((s) => !s.userId);
  const signedInSearches = searches.filter((s) => !!s.userId);

  const queryCounts = new Map<string, number>();
  const missCounts = new Map<string, number>();
  for (const s of publicSearches) {
    queryCounts.set(s.query, (queryCounts.get(s.query) ?? 0) + 1);
    if (s.resultCount === 0) missCounts.set(s.query, (missCounts.get(s.query) ?? 0) + 1);
  }
  const signedInCounts = new Map<string, number>();
  for (const s of signedInSearches) {
    signedInCounts.set(s.query, (signedInCounts.get(s.query) ?? 0) + 1);
  }

  const top = (m: Map<string, number>, n: number) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  // ── Clicks + settings (UserEvent) ──────────────────────────────────────
  const userEvents = await prisma.userEvent.findMany({
    where: { createdAt: { gte: since } },
    select: { type: true, key: true, userId: true },
  });
  const clickCounts = new Map<string, number>();
  const settingCounts = new Map<string, { count: number; users: Set<string> }>();
  for (const e of userEvents) {
    if (e.type === "click" && e.key) {
      clickCounts.set(e.key, (clickCounts.get(e.key) ?? 0) + 1);
    } else if (e.type === "settings_change" && e.key) {
      const agg = settingCounts.get(e.key) ?? { count: 0, users: new Set<string>() };
      agg.count += 1;
      if (e.userId) agg.users.add(e.userId);
      settingCounts.set(e.key, agg);
    }
  }

  const recent = [...searches]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 25);

  return NextResponse.json({
    windowDays: WINDOW_DAYS,
    timeZone,
    ingest: { filesProcessed: ingest.filesProcessed, rowsInserted: ingest.rowsInserted },
    daily: [...daily.entries()].map(([day, b]) => ({
      day,
      views: b.views,
      visitors: b.visitors.size,
    })),
    hourly,
    bots: {
      views: botViews.length,
      totalViews: allViews.length,
      daily: [...botDaily.entries()].map(([day, views]) => ({ day, views })),
      topBots: top(botCounts, 10).map(([name, views]) => ({ name, views })),
    },
    totals: {
      views: totalViews,
      visitors: totalVisitors,
      searches: publicSearches.length,
      zeroResultSearches: publicSearches.filter((s) => s.resultCount === 0).length,
      signedInSearches: signedInSearches.length,
    },
    topSections: top(sectionCounts, 10).map(([id, views]) => ({
      id,
      name: sectionName.get(id) ?? id,
      views,
    })),
    topReferrers: top(refererCounts, 10).map(([host, views]) => ({ host, views })),
    devices: (["desktop", "mobile", "tablet", "unknown"] as const).map((type) => ({
      type,
      views: deviceCounts.get(type) ?? 0,
    })),
    networks: (["residential", "hosting", "proxy", "tor", "unknown"] as const).map(
      (type) => ({
        type,
        views: networkCounts.get(type) ?? 0,
      })
    ),
    topQueries: top(queryCounts, 15).map(([query, count]) => ({ query, count })),
    topMisses: top(missCounts, 15).map(([query, count]) => ({ query, count })),
    zeroResultRate:
      publicSearches.length > 0
        ? publicSearches.filter((s) => s.resultCount === 0).length / publicSearches.length
        : 0,
    recentSearches: recent.map((s) => ({
      query: s.query,
      resultCount: s.resultCount,
      signedIn: !!s.userId,
      at: s.createdAt.toISOString(),
    })),
    signedInTopQueries: top(signedInCounts, 10).map(([query, count]) => ({ query, count })),
    topClicks: top(clickCounts, 15).map(([key, count]) => ({ key, count })),
    settingsSummary: [...settingCounts.entries()]
      .map(([key, agg]) => ({ key, count: agg.count, users: agg.users.size }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10),
  });
}
