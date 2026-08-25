/**
 * Pure hourly-view aggregation over PageView rows.
 *
 * Kept DB-free (structural row type only) so it can be unit-tested without a
 * database. All bucketing is timezone-aware: `hourKey`/`dayKey`/`computeHourly`
 * accept an IANA `timeZone` (default "UTC" = historical behavior). Wall-clock
 * fields are extracted with `Intl.DateTimeFormat.formatToParts` (Node 24 ships
 * full ICU — no dependency needed).
 */

/** Archive pages that count as a visit. Images, API, admin, and scanners do not. */
export const PUBLIC_ROUTE_TYPES = ["home", "section", "legal"] as const;

export type PublicRouteType = (typeof PUBLIC_ROUTE_TYPES)[number];

/** True when a stored PageView should appear on the public traffic cards. */
export function isPublicPageView(row: {
  routeType: string;
  status: number;
}): boolean {
  return (
    (PUBLIC_ROUTE_TYPES as readonly string[]).includes(row.routeType) &&
    (row.status === 200 || row.status === 304)
  );
}

/** Minimal structural row type — the route's prisma rows satisfy this. */
export interface HourlyRow {
  createdAt: Date;
}

/** Wall-clock fields of `d` in `timeZone`. */
export interface TzFields {
  year: string;
  month: string;
  day: string;
  hour: string;
}

/** Wall-clock fields of `d` in `timeZone`, via Intl. */
export function tzParts(d: Date, timeZone: string): TzFields {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23", // avoids the "24:00" midnight quirk
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") };
}

/** Hour key, e.g. "2026-08-12T14" — UTC, or the local hour key for `timeZone`. */
export function hourKey(d: Date, timeZone = "UTC"): string {
  if (timeZone === "UTC") return d.toISOString().slice(0, 13); // hot path, same result
  const p = tzParts(d, timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}`;
}

/** Day key, e.g. "2026-08-12" — UTC, or the local day key for `timeZone`. */
export function dayKey(d: Date, timeZone = "UTC"): string {
  if (timeZone === "UTC") return d.toISOString().slice(0, 10);
  const p = tzParts(d, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * Hourly view bucketing over an already-filtered row set.
 *
 * `hourOfDay` — 24 counts by hour of day (0-23) in `timeZone`, across ALL rows
 * passed in (the route passes the 30-day window; this is the "when do people
 * visit" pattern).
 *
 * `last24h` — 24 zero-filled buckets from now-23h .. now, oldest first; rows
 * outside [now-23h, now] in wall-clock ms are excluded. Bucket KEYS are local
 * hours in `timeZone`, so around a DST change the 24 local-hour keys may span
 * 23 or 25 real hours — fine for analytics; the newest bucket is always the
 * current local hour.
 *
 * NOTE (approximation): unique-visitor counts per LOCAL day in the analytics
 * route are slightly approximate — the visitor-hash salt rotates on UTC days
 * by design, so a visitor crossing a local midnight within one UTC day can be
 * under- or double-counted across local-day buckets. View counts are exact.
 */
export interface HourlyBuckets {
  hourOfDay: number[];
  last24h: { hour: string; views: number }[];
}

export function computeHourly(
  rows: HourlyRow[],
  now: Date,
  timeZone = "UTC"
): HourlyBuckets {
  const hourOfDay = Array.from({ length: 24 }, () => 0);
  const hourMs = 3_600_000;
  const currentHourStart = Math.floor(now.getTime() / hourMs) * hourMs;
  const oldest = currentHourStart - 23 * hourMs;
  const nextHourStart = currentHourStart + hourMs;

  const last24 = new Map<string, number>();
  for (let i = 0; i < 24; i++) {
    last24.set(hourKey(new Date(currentHourStart - (23 - i) * hourMs), timeZone), 0);
  }

  for (const r of rows) {
    const t = r.createdAt.getTime();
    const p = tzParts(r.createdAt, timeZone);
    hourOfDay[Number(p.hour)] += 1;
    if (t >= oldest && t < nextHourStart) {
      const k = hourKey(r.createdAt, timeZone);
      if (last24.has(k)) last24.set(k, (last24.get(k) ?? 0) + 1);
    }
  }

  return {
    hourOfDay,
    last24h: [...last24.entries()].map(([hour, views]) => ({ hour, views })),
  };
}
