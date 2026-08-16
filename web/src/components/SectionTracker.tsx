"use client";
import { useEffect, useRef } from "react";
import { flushNow, trackScroll, trackView } from "@/lib/analytics/track";

/**
 * Per-section read tracking: fires a view event on mount, tracks max scroll
 * depth (reported at 25/50/75/100% thresholds), accumulates active visibility
 * time (pauses when the tab is hidden), and flushes a final scroll event on
 * pagehide. Renders nothing.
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
  const sectionRef = useRef(sectionId);
  const maxDepth = useRef(0);
  const fired = useRef<Set<number>>(new Set());
  const activeMs = useRef(0);
  const lastTick = useRef(Date.now());
  sectionRef.current = sectionId;

  useEffect(() => {
    maxDepth.current = 0;
    fired.current = new Set();
    activeMs.current = 0;
    lastTick.current = Date.now();
    trackView(sectionId);

    const scroller = resolveScroller();

    const onScroll = () => {
      const depth = scrollDepth(scroller);
      maxDepth.current = Math.max(maxDepth.current, depth);
      for (const t of THRESHOLDS) {
        if (depth >= t && !fired.current.has(t)) {
          fired.current.add(t);
          trackScroll(sectionRef.current, t, activeMs.current);
        }
      }
    };

    const onVisibility = () => {
      const now = Date.now();
      if (document.hidden) {
        activeMs.current += now - lastTick.current;
      } else {
        lastTick.current = now;
      }
    };

    const onHide = () => {
      const now = Date.now();
      if (!document.hidden) activeMs.current += now - lastTick.current;
      trackScroll(sectionRef.current, maxDepth.current, activeMs.current);
      flushNow();
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
    };
  }, [sectionId]);

  return null;
}
