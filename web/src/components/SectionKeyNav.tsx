"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { clearSharedSectionScroll } from "@/lib/scrollPosition";

/**
 * Alt + Up / Alt + Down move to the previous / next section, opening it at the
 * top like a sidebar click. Ignored while typing in a field.
 */
export function SectionKeyNav({
  prevId,
  nextId,
}: {
  prevId: string | null;
  nextId: string | null;
}) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
      ) {
        return;
      }
      const target = e.key === "ArrowDown" ? nextId : prevId;
      if (!target) return;
      e.preventDefault();
      clearSharedSectionScroll(target);
      router.push(`/section/${target}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router, prevId, nextId]);
  return null;
}
