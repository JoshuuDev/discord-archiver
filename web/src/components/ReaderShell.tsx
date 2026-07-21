"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { SectionSidebar, type SectionListItem } from "./SectionSidebar";

const WIDTH_KEY = "archiver.sidebarWidth";
const MIN_W = 200;
const MAX_W = 420;
const DEFAULT_W = 240;

interface Props {
  sections: SectionListItem[];
  activeSectionId?: string | null;
  children: React.ReactNode;
  showAdminLink?: boolean;
}

export function ReaderShell({
  sections,
  activeSectionId: initialActive,
  children,
  showAdminLink = false,
}: Props) {
  const [width, setWidth] = useState(DEFAULT_W);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(
    initialActive ?? null
  );
  const pathname = usePathname();
  const dragging = useRef(false);
  const startX = useRef(0);
  const startW = useRef(DEFAULT_W);

  // Derive active section from path as a reliable fallback
  useEffect(() => {
    const m = pathname?.match(/^\/section\/([^/]+)/);
    if (m) setActiveSectionId(m[1]);
    else if (pathname === "/") setActiveSectionId(null);
  }, [pathname]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ sectionId: string | null }>).detail;
      setActiveSectionId(detail?.sectionId ?? null);
    };
    window.addEventListener("archiver:active-section", handler);
    return () => window.removeEventListener("archiver:active-section", handler);
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(WIDTH_KEY);
      if (saved) {
        const n = Number(saved);
        if (Number.isFinite(n)) setWidth(Math.min(MAX_W, Math.max(MIN_W, n)));
      }
    } catch {
      // ignore
    }
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      dragging.current = true;
      startX.current = e.clientX;
      startW.current = width;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    },
    [width]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current) return;
      const dx = e.clientX - startX.current;
      const next = Math.min(MAX_W, Math.max(MIN_W, startW.current + dx));
      setWidth(next);
    };
    const onUp = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setWidth((w) => {
        try {
          localStorage.setItem(WIDTH_KEY, String(w));
        } catch {
          // ignore
        }
        return w;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <div className="flex h-screen">
      <aside
        className="flex-shrink-0 bg-[var(--discord-sidebar)] flex flex-col"
        style={{ width }}
      >
        <SectionSidebar
          sections={sections}
          activeId={activeSectionId}
          showAdminLink={showAdminLink}
        />
      </aside>
      <div
        className="sidebar-resize-handle"
        onPointerDown={onPointerDown}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize section list"
      />
      <main className="flex-1 flex flex-col min-w-0 bg-[var(--discord-bg)] h-full overflow-hidden">
        {children}
      </main>
    </div>
  );
}
