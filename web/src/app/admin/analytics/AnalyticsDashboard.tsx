"use client";
import { withBasePath } from "@/lib/basePath";
import Link from "next/link";
import { useEffect, useState } from "react";

interface AnalyticsData {
  windowDays: number;
  ingest: {
    filesProcessed: number;
    rowsInserted: number;
    pending: boolean;
    lastSuccessAt: string | null;
    lastError: string | null;
  };
  daily: { day: string; views: number; visitors: number }[];
  hourly: {
    hourOfDay: number[];
    last24h: { hour: string; views: number }[];
  };
  bots: {
    views: number;
    totalViews: number;
    daily: { day: string; views: number }[];
    topBots: { name: string; views: number }[];
  };
  totals: {
    views: number;
    visitors: number;
    searches: number;
    zeroResultSearches: number;
    signedInSearches: number;
  };
  topSections: { id: string; name: string; views: number }[];
  topReferrers: { host: string; views: number }[];
  devices: { type: string; views: number }[];
  networks: { type: string; views: number }[];
  topQueries: { query: string; count: number }[];
  topMisses: { query: string; count: number }[];
  zeroResultRate: number;
  recentSearches: { query: string; resultCount: number; signedIn: boolean; at: string }[];
  signedInTopQueries: { query: string; count: number }[];
  topClicks: { key: string; count: number }[];
  settingsSummary: { key: string; count: number; users: number }[];
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-[var(--discord-sidebar)] rounded-lg p-4">
      <h2 className="font-semibold text-white mb-3 text-sm uppercase tracking-wide">
        {title}
      </h2>
      {children}
    </section>
  );
}

function BarChart({ data }: { data: { label: string; views: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.views));
  return (
    <div className="flex items-end gap-[3px] h-28">
      {data.map((d) => (
        <div
          key={d.label}
          className="flex-1 flex flex-col justify-end items-center gap-1 h-full group"
          title={`${d.label}: ${d.views} views`}
        >
          <div
            className="w-full bg-[var(--discord-accent)]/70 hover:bg-[var(--discord-accent)] rounded-t transition-colors"
            style={{ height: `${Math.max(2, (d.views / max) * 100)}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function RowList({
  rows,
}: {
  rows: { label: string; value: number; pct?: number }[];
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.label} className="text-sm">
          <div className="flex justify-between gap-3 mb-0.5">
            <span className="truncate text-[var(--discord-text)]">{r.label}</span>
            <span className="text-[var(--discord-muted)] shrink-0">
              {r.pct !== undefined && <span className="mr-2">{r.pct}%</span>}
              {r.value}
            </span>
          </div>
          <div className="h-1.5 bg-black/30 rounded overflow-hidden">
            <div
              className="h-full bg-[var(--discord-accent)]/60 rounded"
              style={{ width: `${(r.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function AnalyticsDashboard() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hourMode, setHourMode] = useState<"pattern" | "recent">("pattern");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const res = await fetch(
          withBasePath(`/api/admin/analytics?tz=${encodeURIComponent(tz)}`)
        );
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load analytics");
        if (!cancelled) setData(json);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Failed to load analytics");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-red-400">
        Failed to load analytics: {error}
      </div>
    );
  }
  if (!data) {
    return (
      <div className="bg-[var(--discord-sidebar)] rounded-lg p-4 text-sm text-[var(--discord-muted)]">
        Loading analytics…
      </div>
    );
  }

  const { totals, zeroResultRate } = data;
  const missPct = Math.round(zeroResultRate * 100);

  const statCard = (label: string, value: string | number, sub?: string) => (
    <div className="bg-[var(--discord-sidebar)] rounded-lg p-4">
      <div className="text-2xl font-bold text-white">{value}</div>
      <div className="text-sm text-[var(--discord-muted)]">{label}</div>
      {sub && <div className="text-xs text-[var(--discord-muted)]/70 mt-1">{sub}</div>}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {statCard("Page views", totals.views, `last ${data.windowDays} days`)}
        {statCard("Unique visitors", totals.visitors, "daily-rotating IP hashes")}
        {statCard("Searches", totals.searches, `${totals.zeroResultSearches} found nothing`)}
        {statCard("Zero-result rate", `${missPct}%`, "searches with no results")}
        {statCard("Signed-in searches", totals.signedInSearches, "operator activity, kept separate")}
      </div>

      {data.ingest.rowsInserted > 0 && (
        <p className="text-xs text-[var(--discord-muted)]">
          Ingested {data.ingest.rowsInserted} new log rows from {data.ingest.filesProcessed} file
          {data.ingest.filesProcessed === 1 ? "" : "s"}.
        </p>
      )}
      {data.ingest.pending && (
        <p className="text-xs text-[var(--discord-muted)]">
          Still reading new log entries in the background; reload in a minute for the latest.
        </p>
      )}
      {data.ingest.lastError && (
        <p className="text-xs text-red-400">
          Log collection failed: {data.ingest.lastError}
        </p>
      )}

      <Card title="Daily views (public, non-bot)">
        <BarChart data={data.daily.map((d) => ({ label: d.day, views: d.views }))} />
        <p className="text-xs text-[var(--discord-muted)]/70 mt-3">
          Archive pages only (home, section, legal). Images, API calls, and
          redirects are not views.
        </p>
      </Card>

      <Card title="Views by hour">
        <div className="flex gap-2 mb-3">
          <button
            onClick={() => setHourMode("pattern")}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              hourMode === "pattern"
                ? "bg-[var(--discord-accent)]/70 text-white"
                : "bg-black/30 text-[var(--discord-muted)]"
            }`}
          >
            Hour of day
          </button>
          <button
            onClick={() => setHourMode("recent")}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              hourMode === "recent"
                ? "bg-[var(--discord-accent)]/70 text-white"
                : "bg-black/30 text-[var(--discord-muted)]"
            }`}
          >
            Last 24 hours
          </button>
        </div>
        {hourMode === "pattern" ? (
          <BarChart
            data={data.hourly.hourOfDay.map((views, h) => ({
              label: `${String(h).padStart(2, "0")}:00`,
              views,
            }))}
          />
        ) : (
          <BarChart
            data={data.hourly.last24h.map((b) => ({
              label: `${b.hour.replace("T", " ")}:00`,
              views: b.views,
            }))}
          />
        )}
      </Card>

      <Card title="Visitors by device">
        <RowList
          rows={data.devices.map((d) => ({
            label: d.type.charAt(0).toUpperCase() + d.type.slice(1),
            value: d.views,
            pct:
              totals.views > 0 ? Math.round((d.views / totals.views) * 100) : 0,
          }))}
        />
        <p className="text-xs text-[var(--discord-muted)]/70 mt-3">
          From the browser User-Agent. Views before device tracking existed
          count as unknown.
        </p>
      </Card>

      <Card title="Visitors by network">
        <RowList
          rows={data.networks.map((d) => ({
            label: d.type.charAt(0).toUpperCase() + d.type.slice(1),
            value: d.views,
            pct:
              totals.views > 0 ? Math.round((d.views / totals.views) * 100) : 0,
          }))}
        />
        <p className="text-xs text-[var(--discord-muted)]/70 mt-3">
          From the visitor IP: Tor exits, known VPN/proxy ranges, and datacenter
          blocks. Residential means no proxy signal — residential VPN services
          stay invisible.
        </p>
      </Card>

      <Card title="Bot traffic">
        <div className="flex items-baseline gap-3 mb-3">
          <span className="text-2xl font-bold text-white">{data.bots.views}</span>
          <span className="text-sm text-[var(--discord-muted)]">
            {data.bots.totalViews > 0
              ? Math.round((data.bots.views / data.bots.totalViews) * 100)
              : 0}
            % of {data.bots.totalViews} public views · excluded from the cards
            above
          </span>
        </div>
        <BarChart
          data={data.bots.daily.map((d) => ({ label: d.day, views: d.views }))}
        />
        {data.bots.topBots.length > 0 && (
          <div className="mt-4">
            <h3 className="text-xs uppercase tracking-wide text-[var(--discord-muted)] mb-2">
              Top bots
            </h3>
            <RowList
              rows={data.bots.topBots.map((b) => ({
                label: b.name,
                value: b.views,
              }))}
            />
          </div>
        )}
        <p className="text-xs text-[var(--discord-muted)]/70 mt-3">
          Crawlers, Discord and link previews, uptime monitors, and scripts —
          detected from the User-Agent or published crawler IP ranges.
        </p>
      </Card>

      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Top sections">
          <RowList rows={data.topSections.map((s) => ({ label: s.name, value: s.views }))} />
        </Card>
        <Card title="Top referrers">
          <RowList rows={data.topReferrers.map((r) => ({ label: r.host, value: r.views }))} />
        </Card>
        <Card title="Top searches">
          <RowList rows={data.topQueries.map((q) => ({ label: q.query, value: q.count }))} />
        </Card>
        <Card title="Searches with no results">
          {data.topMisses.length === 0 ? (
            <p className="text-sm text-[var(--discord-muted)]">None — every public search found something.</p>
          ) : (
            <RowList rows={data.topMisses.map((q) => ({ label: q.query, value: q.count }))} />
          )}
        </Card>
        <Card title="Top clicks">
          {data.topClicks.length === 0 ? (
            <p className="text-sm text-[var(--discord-muted)]">No clicks recorded yet.</p>
          ) : (
            <RowList rows={data.topClicks.map((c) => ({ label: c.key, value: c.count }))} />
          )}
        </Card>
        <Card title="Settings changes">
          {data.settingsSummary.length === 0 ? (
            <p className="text-sm text-[var(--discord-muted)]">No settings changes yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {data.settingsSummary.map((s) => (
                <li key={s.key} className="flex items-center gap-2 text-sm">
                  <span className="truncate">{s.key}</span>
                  <span className="ml-auto shrink-0 text-xs text-[var(--discord-muted)]">
                    {s.count} change{s.count === 1 ? "" : "s"} · {s.users} user{s.users === 1 ? "" : "s"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-xs text-[var(--discord-muted)]">
          Signed-in users: read-progress per section, scroll depth, activity timeline.
        </p>
        <Link
          href="/admin/analytics/users"
          className="text-sm text-[var(--discord-accent)] hover:underline"
        >
          User activity →
        </Link>
      </div>

      <Card title="Recent searches">
        <ul className="space-y-1.5">
          {data.recentSearches.map((s, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              <span className="truncate">{s.query}</span>
              <span
                className={`shrink-0 text-xs px-1.5 py-0.5 rounded ${
                  s.resultCount === 0
                    ? "bg-red-500/20 text-red-400"
                    : "bg-black/30 text-[var(--discord-muted)]"
                }`}
              >
                {s.resultCount === 0 ? "no results" : `${s.resultCount} result${s.resultCount === 1 ? "" : "s"}`}
              </span>
              {s.signedIn && (
                <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-[var(--discord-accent)]/20 text-[var(--discord-accent)]">
                  signed in
                </span>
              )}
              <span className="shrink-0 text-xs text-[var(--discord-muted)]/70">
                {new Date(s.at).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {data.signedInTopQueries.length > 0 && (
        <Card title="Signed-in (operator) searches">
          <RowList rows={data.signedInTopQueries.map((q) => ({ label: q.query, value: q.count }))} />
        </Card>
      )}
    </div>
  );
}
