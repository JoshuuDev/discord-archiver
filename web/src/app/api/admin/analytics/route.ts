import { NextRequest, NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import { ingestStatus, ingestWithin } from "@/lib/analytics/ingest";
import { buildAnalyticsReport, resolveWindow } from "@/lib/analytics/report";

export const dynamic = "force-dynamic";

const WINDOW_DAYS = 30;
/** Longest the dashboard waits for a log catch-up before answering. */
const INGEST_WAIT_MS = 1500;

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

export async function GET(req: NextRequest) {
  const session = await requireCapability("analytics");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const timeZone = validTimeZone(req.nextUrl.searchParams.get("tz")) ?? "UTC";

  // Ingestion also runs on a timer (src/instrumentation.ts); this is only a
  // short catch-up so the newest requests show, never a long wait.
  const [ingest, window] = await Promise.all([
    ingestWithin(INGEST_WAIT_MS),
    resolveWindow(timeZone, WINDOW_DAYS),
  ]);
  const report = await buildAnalyticsReport(window);
  const status = ingestStatus();

  return NextResponse.json({
    ...report,
    ingest: {
      filesProcessed: ingest?.filesProcessed ?? 0,
      rowsInserted: ingest?.rowsInserted ?? 0,
      // True while a large catch-up is still running in the background.
      pending: ingest === null && status.lastError === null,
      lastSuccessAt: status.lastSuccessAt?.toISOString() ?? null,
      lastError: status.lastError,
    },
  });
}
