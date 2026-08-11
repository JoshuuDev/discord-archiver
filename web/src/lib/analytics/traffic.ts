/**
 * Pure hourly-view aggregation over PageView rows.
 *
 * Kept DB-free (structural row type only) so it can be unit-tested without a
 * database. All bucketing is UTC, consistent with the daily chart in the
 * analytics route (`dayKey` slices `toISOString`).
 */

/** Minimal structural row type — the route's prisma rows satisfy this. */
export interface HourlyRow {
  createdAt: Date;
}

/** UTC hour key, e.g. "2026-08-12T14". */
export function hourKey(d: Date): string {
  return d.toISOString().slice(0, 13);
}

/**
 * Hourly view bucketing over an already-filtered row set.
 *
 * `hourOfDay` — 24 counts by UTC hour of day (0-23), across ALL rows passed
 * in (the route passes the 30-day window; this is the "when do people visit"
 * pattern).
 *
 * `last24h` — 24 zero-filled buckets from now-23h .. now (UTC hours), oldest
 * first; rows outside [now-23h, now] are excluded.
 */
export function computeHourly(
  rows: HourlyRow[],
  now: Date
): {
  hourOfDay: number[];
  last24h: { hour: string; views: number }[];
} {
  const hourOfDay = new Array<number>(24).fill(0);
  const hourMs = 3_600_000;
  const currentHourStart = Math.floor(now.getTime() / hourMs) * hourMs;
  const oldest = currentHourStart - 23 * hourMs;
  const nextHourStart = currentHourStart + hourMs;

  const last24 = new Map<string, number>();
  for (let i = 0; i < 24; i++) {
    last24.set(hourKey(new Date(currentHourStart - (23 - i) * hourMs)), 0);
  }

  for (const r of rows) {
    hourOfDay[r.createdAt.getUTCHours()] += 1;
    const t = r.createdAt.getTime();
    if (t >= oldest && t < nextHourStart) {
      const k = hourKey(r.createdAt);
      if (last24.has(k)) last24.set(k, (last24.get(k) ?? 0) + 1);
    }
  }

  return {
    hourOfDay,
    last24h: [...last24.entries()].map(([hour, views]) => ({ hour, views })),
  };
}
