"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronsUpDown, PanelLeftClose } from "lucide-react";
import { clearSharedSectionScroll } from "@/lib/scrollPosition";

export interface SectionListItem {
  id: string;
  name: string;
  messageCount?: number;
  chapterId?: string | null;
}

export interface ChapterListItem {
  id: string;
  name: string;
}

interface Props {
  sections: SectionListItem[];
  chapters?: ChapterListItem[];
  activeId?: string | null;
  showAdminLink?: boolean;
  showMessageCounts?: boolean;
  onHideSidebar?: () => void;
  /** Called when user picks a section (close mobile drawer) */
  onNavigate?: () => void;
}

const SCROLL_KEY = "archiver.sidebarScroll";
const CHAPTER_KEY = "archiver.activeChapterId";

export function SectionSidebar({
  sections,
  chapters = [],
  activeId,
  showAdminLink = false,
  showMessageCounts = true,
  onHideSidebar,
  onNavigate,
}: Props) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(CHAPTER_KEY);
      if (saved && chapters.some((c) => c.id === saved)) {
        setChapterId(saved);
      } else if (chapters.length > 0) {
        setChapterId(chapters[0].id);
      } else {
        setChapterId(null);
      }
    } catch {
      setChapterId(chapters[0]?.id ?? null);
    }
    setHydrated(true);
  }, [chapters]);

  useEffect(() => {
    if (!hydrated) return;
    if (chapterId && !chapters.some((c) => c.id === chapterId)) {
      const next = chapters[0]?.id ?? null;
      setChapterId(next);
      try {
        if (next) localStorage.setItem(CHAPTER_KEY, next);
        else localStorage.removeItem(CHAPTER_KEY);
      } catch {
        /* ignore */
      }
    }
  }, [chapters, chapterId, hydrated]);

  function onChapterChange(id: string) {
    setChapterId(id);
    try {
      localStorage.setItem(CHAPTER_KEY, id);
    } catch {
      /* ignore */
    }
  }

  const visibleSections = useMemo(() => {
    if (chapters.length === 0) {
      return sections;
    }
    if (!chapterId) return [];
    return sections.filter((s) => s.chapterId === chapterId);
  }, [sections, chapters, chapterId]);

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

  useEffect(() => {
    if (!activeId || !listRef.current) return;
    const active = listRef.current.querySelector(
      `[data-section-id="${activeId}"]`
    );
    if (active instanceof HTMLElement) {
      const parent = listRef.current;
      const aTop = active.offsetTop;
      const aBottom = aTop + active.offsetHeight;
      if (
        aTop < parent.scrollTop ||
        aBottom > parent.scrollTop + parent.clientHeight
      ) {
        active.scrollIntoView({ block: "nearest" });
      }
    }
  }, [activeId, visibleSections]);

  const selectedChapter = chapters.find((c) => c.id === chapterId);
  const chapterMessageTotal = visibleSections.reduce(
    (sum, s) => sum + (s.messageCount ?? 0),
    0
  );

  return (
    <>
      <div className="px-2.5 pt-2.5 pb-1 flex items-center gap-1.5 flex-shrink-0">
        {chapters.length > 0 ? (
          /*
           * The chapter switcher looks like a card but stays a native select
           * laid over it, so keyboard, screen readers and phones get the
           * platform picker.
           */
          <label className="flex-1 min-w-0 relative flex items-center gap-2.5 rounded-xl border border-[var(--discord-line)] bg-[var(--discord-raise)] px-2.5 py-2 hover:border-[color-mix(in_srgb,var(--discord-accent)_45%,transparent)] focus-within:outline focus-within:outline-2 focus-within:outline-[var(--discord-focus-ring)] transition-colors">
            <span className="w-8 h-8 rounded-lg grid place-items-center bg-[var(--discord-accent-soft)] text-accent flex-shrink-0" aria-hidden>
              <BookOpen className="w-4 h-4" />
            </span>
            <span className="flex-1 min-w-0" aria-hidden>
              <span className="block truncate text-sm font-semibold text-heading">
                {selectedChapter?.name ?? "Select chapter"}
              </span>
              <span className="block truncate text-xs text-[var(--discord-muted)]">
                {visibleSections.length}{" "}
                {visibleSections.length === 1 ? "section" : "sections"}
                {chapterMessageTotal > 0
                  ? ` · ${chapterMessageTotal.toLocaleString()} messages`
                  : ""}
              </span>
            </span>
            <ChevronsUpDown className="w-4 h-4 text-[var(--discord-muted)] flex-shrink-0" aria-hidden />
            <span className="sr-only">Chapter</span>
            <select
              value={chapterId ?? ""}
              onChange={(e) => onChapterChange(e.target.value)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              title={selectedChapter?.name ?? "Select chapter"}
            >
              {chapters.map((c) => (
                <option key={c.id} value={c.id} className="bg-[var(--discord-raise)] text-[var(--discord-text)]">
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="font-semibold text-heading truncate px-1 flex-1 min-w-0">
            Discord Archiver
          </span>
        )}
        {onHideSidebar && (
          <button
            type="button"
            onClick={onHideSidebar}
            title="Hide section sidebar"
            aria-label="Hide section sidebar"
            className="hidden md:inline-flex flex-shrink-0 items-center justify-center w-9 h-9 ml-1 rounded-md text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>
      <div ref={listRef} className="flex-1 overflow-y-auto py-2 min-h-0">
        <div className="px-2 mb-1">
          <span className="text-xs font-semibold text-[var(--discord-muted)] px-2">
            Sections
          </span>
        </div>
        {chapters.length === 0 ? (
          sections.length === 0 ? (
            <p className="px-4 text-sm text-[var(--discord-muted)]">
              No sections yet. Use the admin tools or bot to create some.
            </p>
          ) : (
            sections.map((s) => (
              <SectionLink
                key={s.id}
                s={s}
                activeId={activeId}
                showMessageCounts={showMessageCounts}
                onNavigate={onNavigate}
              />
            ))
          )
        ) : !hydrated || !chapterId ? (
          <p className="px-4 text-sm text-[var(--discord-muted)]">Loading…</p>
        ) : visibleSections.length === 0 ? (
          <p className="px-4 text-sm text-[var(--discord-muted)]">
            No sections in this chapter. Assign some in Admin → Chapter Editor.
          </p>
        ) : (
          visibleSections.map((s) => (
            <SectionLink
              key={s.id}
              s={s}
              activeId={activeId}
              showMessageCounts={showMessageCounts}
              onNavigate={onNavigate}
            />
          ))
        )}
      </div>
      {showAdminLink && (
        <div className="p-3 border-t border-[var(--discord-line)] text-xs text-[var(--discord-muted)] safe-pb flex-shrink-0">
          <Link
            href="/admin"
            onClick={() => onNavigate?.()}
            className="inline-flex items-center min-h-10 hover:underline chrome-focus rounded"
          >
            Admin tools
          </Link>
        </div>
      )}
    </>
  );
}

function SectionLink({
  s,
  activeId,
  showMessageCounts,
  onNavigate,
}: {
  s: SectionListItem;
  activeId?: string | null;
  showMessageCounts: boolean;
  onNavigate?: () => void;
}) {
  return (
    <Link
      data-track="section-nav"
      data-section-id={s.id}
      href={`/section/${s.id}`}
      onClick={() => {
        // Picking a session from the sidebar means "read it from the start":
        // drop the remembered position so the reader opens at the top instead
        // of where this session was last left. Refresh, Back, search jumps and
        // the editor round-trip keep their own restore behavior.
        clearSharedSectionScroll(s.id);
        onNavigate?.();
      }}
      aria-current={s.id === activeId ? "page" : undefined}
      className={`flex items-center gap-2 mx-2 my-px px-2.5 py-2.5 md:py-1.5 min-h-11 md:min-h-0 rounded-lg transition-colors chrome-focus ${
        s.id === activeId
          ? "bg-[var(--discord-accent-soft)] text-heading font-semibold"
          : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-[var(--discord-text)]"
      }`}
    >
      <span className={`flex-shrink-0 ${s.id === activeId ? "text-accent" : "opacity-60"}`} aria-hidden>#</span>
      <span className="truncate text-sm flex-1 min-w-0">{s.name}</span>
      {showMessageCounts && s.messageCount != null && (
        <span className="ml-auto text-xs text-[var(--discord-muted)] flex-shrink-0 tabular-nums">
          {s.messageCount.toLocaleString()}
        </span>
      )}
    </Link>
  );
}
