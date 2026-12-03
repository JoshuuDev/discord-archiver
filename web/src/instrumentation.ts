/**
 * Server startup hook (Next.js instrumentation). Schedules Caddy access-log
 * ingestion so pageviews are collected even when nobody opens the analytics
 * dashboard. logrotate keeps only 7 days of logs, so waiting for a dashboard
 * view used to lose every week that went unwatched.
 *
 * ANALYTICS_INGEST_MINUTES sets the interval (default 10; 0 turns it off,
 * e.g. for a host dev server pointed at the live database).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const minutes = Number(process.env.ANALYTICS_INGEST_MINUTES ?? "10");
  if (!Number.isFinite(minutes) || minutes <= 0) return;

  const g = globalThis as typeof globalThis & { __analyticsIngestTimer?: boolean };
  if (g.__analyticsIngestTimer) return;
  g.__analyticsIngestTimer = true;

  const { ingestCaddyLogs } = await import("./lib/analytics/ingest");
  const tick = () => {
    // Failures are logged and kept in ingestStatus() by ingestCaddyLogs.
    ingestCaddyLogs().catch(() => {});
  };
  // First run shortly after boot, then on the interval.
  setTimeout(tick, 30_000).unref?.();
  setInterval(tick, minutes * 60_000).unref?.();
}
