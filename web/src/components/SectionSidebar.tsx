"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

export interface SectionListItem {
  id: string;
  name: string;
  messageCount?: number;
}

interface Props {
  sections: SectionListItem[];
  activeId?: string | null;
  showAdminLink?: boolean;
}

const SCROLL_KEY = "archiver.sidebarScroll";

export function SectionSidebar({
  sections,
  activeId,
  showAdminLink = false,
}: Props) {
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (saved) {
      const y = Number(saved);
      if (Number.isFinite(y)) el.scrollTop = y;
    }
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onScroll = () => {
      sessionStorage.setItem(SCROLL_KEY, String(el.scrollTop));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // Keep active section in view when navigating, without resetting full list scroll
  useEffect(() => {
    if (!activeId || !listRef.current) return;
    const active = listRef.current.querySelector(`[data-section-id="${activeId}"]`);
    if (active instanceof HTMLElement) {
      const parent = listRef.current;
      const aTop = active.offsetTop;
      const aBottom = aTop + active.offsetHeight;
      if (aTop < parent.scrollTop || aBottom > parent.scrollTop + parent.clientHeight) {
        active.scrollIntoView({ block: "nearest" });
      }
    }
  }, [activeId]);

  return (
    <>
      <div className="h-12 px-4 flex items-center shadow-md font-semibold text-white border-b border-black/20">
        Discord Archiver Viewer
      </div>
      <div ref={listRef} className="flex-1 overflow-y-auto py-2">
        <div className="px-2 mb-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)] px-2">
            Sections
          </span>
        </div>
        {sections.length === 0 ? (
          <p className="px-4 text-sm text-[var(--discord-muted)]">
            No sections yet. Use the admin tools or bot to create some.
          </p>
        ) : (
          sections.map((s) => (
            <Link
              key={s.id}
              data-section-id={s.id}
              href={`/section/${s.id}`}
              className={`flex items-center gap-2 mx-2 px-2 py-1.5 rounded transition-colors ${
                s.id === activeId
                  ? "bg-[var(--discord-hover)] text-white"
                  : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
              }`}
            >
              <span className="text-lg opacity-60">#</span>
              <span className="truncate text-sm flex-1 min-w-0">{s.name}</span>
              {typeof s.messageCount === "number" && (
                <span className="ml-auto text-xs opacity-50 flex-shrink-0">
                  {s.messageCount.toLocaleString()}
                </span>
              )}
            </Link>
          ))
        )}
      </div>
      {showAdminLink && (
        <div className="p-3 border-t border-black/20 text-xs text-[var(--discord-muted)]">
          <Link href="/admin" className="hover:underline">
            Admin tools
          </Link>
        </div>
      )}
    </>
  );
}
