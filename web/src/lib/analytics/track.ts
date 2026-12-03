import { withBasePath } from "@/lib/basePath";

/**
 * Client-side analytics beacon (analytics v2). Buffers events and flushes
 * via fetch; `flushNow` uses sendBeacon so pagehide events survive unload.
 * Same-origin fetch/sendBeacon carry the session cookie, so the server can
 * attribute events to signed-in users (anonymous events stay aggregate).
 */

interface TrackPayload {
  type: "view" | "scroll" | "click";
  sectionId?: string;
  key?: string;
  depth?: number;
  durationMs?: number;
  path?: string;
}

const MAX_BUFFER = 10;
const FLUSH_MS = 2000;

let buffer: TrackPayload[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function enqueue(evt: TrackPayload): void {
  buffer.push(evt);
  if (buffer.length >= MAX_BUFFER) {
    void flush();
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, FLUSH_MS);
  }
}

async function flush(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (buffer.length === 0) return;
  const batch = buffer;
  buffer = [];
  try {
    await fetch(withBasePath("/api/events"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      keepalive: true,
    });
  } catch {
    // Best-effort; drop the batch rather than retry forever.
  }
}

/** Flush synchronously-ish for pagehide/unload (sendBeacon). */
export function flushNow(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (buffer.length === 0) return;
  const batch = buffer;
  buffer = [];
  try {
    const blob = new Blob([JSON.stringify(batch)], { type: "application/json" });
    if (navigator.sendBeacon?.(withBasePath("/api/events"), blob)) return;
    void fetch(withBasePath("/api/events"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

export function trackView(sectionId: string): void {
  enqueue({ type: "view", sectionId });
}

/** `durationMs` = active time since the previous report for this section. */
export function trackScroll(sectionId: string, depth: number, durationMs: number): void {
  // The server rejects anything over an hour; clamp rather than lose the event.
  enqueue({
    type: "scroll",
    sectionId,
    depth: Math.max(0, Math.min(100, Math.round(depth))),
    durationMs: Math.max(0, Math.min(3_600_000, Math.round(durationMs))),
  });
}

export function trackClick(
  key: string,
  sectionId?: string | null,
  path?: string
): void {
  enqueue({
    type: "click",
    key,
    sectionId: sectionId ?? undefined,
    path: path ?? undefined,
  });
}
