"use client";
import { useEffect } from "react";
import { trackClick } from "@/lib/analytics/track";

/**
 * Global click tracker: records clicks on elements annotated with
 * `data-track="<key>"`. The key is the stable analytics identifier; the
 * enclosing `data-section-id` (when present) attributes the click to a
 * section. Renders nothing.
 */
export function ClickTracker() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const target = el?.closest("[data-track]") ?? null;
      if (!target) return;
      const key = target.getAttribute("data-track");
      if (!key) return;
      const sectionEl = target.closest("[data-section-id]");
      const sectionId = sectionEl?.getAttribute("data-section-id") ?? undefined;
      trackClick(key, sectionId, window.location.pathname);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  return null;
}
