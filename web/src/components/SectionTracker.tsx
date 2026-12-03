"use client";
import { useEffect } from "react";
import { flushNow, trackScroll, trackView } from "@/lib/analytics/track";

/**
 * Per-section read tracking: fires a view event on mount, tracks max scroll
 * depth (reported at 25/50/75/100% thresholds), accumulates active visibility
 * time (pauses when the tab is hidden), and reports time on tab-hide,
 * pagehide and when the reader moves to another section. Renders nothing.
 *
 * The reader scrolls an inner container (MessageList's [data-scroll-container]),
 * NOT the document — depth is computed against whichever element actually
 * scrolls, falling back to the document.
 */
const THRESHOLDS = [25, 50, 75, 100];

function resolveScroller(): HTMLElement {
  const el = document.querySelector("[data-scroll-container]");
  return el instanceof HTMLElement ? el : document.documentElement;
}

function scrollDepth(el: HTMLElement): number {
  const scrollable = el.scrollHeight - el.clientHeight;
  if (scrollable <= 0) return 100;
  return Math.min(100, Math.round((el.scrollTop / scrollable) * 100));
}

export function SectionTracker({ sectionId }: { sectionId: string }) {
  useEffect(() => {
    let maxDepth = 0;
    const fired = new Set<number>();
    // Active (visible) time, and how much of it the server already has.
    // Reports carry only the unreported part, so time is never counted twice.
    let activeMs = 0;
    let reportedMs = 0;
    let reportedDepth = 0;
    let lastTick = Date.now();
    trackView(sectionId);

    const scroller = resolveScroller();

    const tickActive = () => {
      const now = Date.now();
      if (!document.hidden) activeMs += now - lastTick;
      lastTick = now;
    };

    /** Send depth + unreported time, if anything changed since the last report. */
    const report = () => {
      tickActive();
      const delta = activeMs - reportedMs;
      if (delta < 1000 && maxDepth <= reportedDepth) return;
      reportedMs = activeMs;
      reportedDepth = maxDepth;
      trackScroll(sectionId, maxDepth, delta);
    };

    const onScroll = () => {
      const depth = scrollDepth(scroller);
      maxDepth = Math.max(maxDepth, depth);
      for (const t of THRESHOLDS) {
        if (depth >= t && !fired.has(t)) {
          fired.add(t);
          reportedDepth = Math.max(reportedDepth, t);
          trackScroll(sectionId, t, 0);
        }
      }
    };

    // Mobile browsers often never fire pagehide; "hidden" is the last
    // reliable moment to send, so report and flush there too.
    const onVisibility = () => {
      if (document.hidden) {
        report();
        flushNow();
      } else {
        lastTick = Date.now();
      }
    };

    const onHide = () => {
      report();
      flushNow();
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      // Moving to another section in-app: report this one's time and depth,
      // which used to be lost (only a full page unload reported them).
      report();
    };
  }, [sectionId]);

  return null;
}
