"use client";

import { useEffect } from "react";

/** Broadcasts active section id so the shell sidebar can highlight it. */
export function ActiveSectionSetter({ sectionId }: { sectionId: string | null }) {
  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent("archiver:active-section", { detail: { sectionId } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("archiver:active-section", { detail: { sectionId: null } })
      );
    };
  }, [sectionId]);
  return null;
}
