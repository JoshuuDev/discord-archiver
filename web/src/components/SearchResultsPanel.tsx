"use client";

/**
 * The search results sidebar.
 *
 * Docked as a real column on desktop (the reader narrows, it is not covered),
 * full screen on phones. It is rendered by ReaderShell, above the page, so the
 * results survive the client-side navigation a result click triggers — opening a
 * hit does not close the panel, exactly like Discord.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownUp, ChevronLeft, ChevronRight, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SearchSort } from "@/lib/searchQuery";
import {
  SEARCH_PANEL_DOCKED_QUERY,
  useSearchPanel,
} from "./SearchPanelContext";
import { SearchResultRow } from "./SearchResultRow";

const SORT_OPTIONS: { value: SearchSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "reactions", label: "Most reactions" },
];

function SortMenu({
  sort,
  onChange,
}: {
  sort: SearchSort;
  onChange: (sort: SearchSort) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !(e.target instanceof Node && ref.current.contains(e.target))) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const current = SORT_OPTIONS.find((o) => o.value === sort) ?? SORT_OPTIONS[0];

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Sort: ${current.label}`}
        className="inline-flex items-center gap-1.5 text-xs px-2 py-1.5 min-h-9 rounded bg-[var(--discord-channel)] border border-[var(--discord-line)] text-[var(--discord-text)] hover:bg-[var(--discord-hover)] chrome-focus"
      >
        <ArrowDownUp className="w-3.5 h-3.5" aria-hidden />
        <span className="hidden sm:inline">{current.label}</span>
        <span className="sm:hidden">Sort</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-50 min-w-[10rem] py-1 rounded-lg bg-[var(--discord-raise)] border border-[var(--discord-line)] shadow-xl text-sm"
        >
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={option.value === sort}
              onClick={() => {
                setOpen(false);
                if (option.value !== sort) onChange(option.value);
              }}
              className={cn(
                "w-full text-left px-3 py-2 hover:bg-[var(--discord-hover)]",
                option.value === sort ? "text-heading" : "text-[var(--discord-text)]"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Filter cheatsheet, shown before the first query. */
function SearchHelp() {
  return (
    <div className="px-3 py-3 text-xs text-[var(--discord-muted)] leading-relaxed">
      <p className="text-[var(--discord-text)] font-medium mb-1.5">
        Search the archive
      </p>
      <p>Filters:</p>
      <ul className="mt-1 space-y-0.5">
        {[
          ["from:", "author (name or id)"],
          ["mentions:", "someone mentioned"],
          ["has:", "image, video, sound, file, link, embed, sticker, poll"],
          ["before: / after: / during:", "a date"],
          ["in:", "channel"],
          ["character:", "character preset"],
          ["sort:", "newest, oldest, reactions"],
        ].map(([token, hint]) => (
          <li key={token}>
            <code className="text-[var(--discord-text)]">{token}</code> {hint}
          </li>
        ))}
      </ul>
      <p className="mt-2">
        Names work in <code className="text-[var(--discord-text)]">from:</code> and{" "}
        <code className="text-[var(--discord-text)]">character:</code> — use{" "}
        <code className="text-[var(--discord-text)]">_</code> for a space, e.g.{" "}
        <code className="text-[var(--discord-text)]">from:Alice_Angel</code>.
      </p>
      <p className="mt-2">
        Results come 25 at a time and sort newest, oldest or most reacted. Only
        messages saved into a session are searchable.
      </p>
    </div>
  );
}

export function SearchResultsPanel({ sectionId }: { sectionId: string | null }) {
  const panel = useSearchPanel();
  const router = useRouter();

  const openResult = useCallback(
    (item: { sectionId: string; message: { id: string } }) => {
      router.push(`/section/${item.sectionId}#msg-${item.message.id}`);
      // On phones the panel covers the reader, so it has to get out of the way;
      // on desktop it stays open (Discord behaviour).
      const docked =
        typeof window !== "undefined" &&
        window.matchMedia(SEARCH_PANEL_DOCKED_QUERY).matches;
      if (!docked) panel?.closePanel();
    },
    [router, panel]
  );

  if (!panel || !panel.open) return null;

  const {
    submitted,
    results,
    total,
    terms,
    loading,
    paging,
    error,
    unresolved,
    scopeSection,
    sort,
    page,
    pageSize,
    hasPrev,
    hasNext,
  } = panel;

  const pageCount =
    total != null ? Math.max(1, Math.ceil(total / pageSize)) : null;
  // For character: searches the SQL count is an upper bound (precedence can drop
  // rows), so say "about" rather than pretending to know the last page.
  const approximatePages = /(^|\s)(character|preset):/i.test(submitted);
  const notes = unresolved
    ? [
        ...unresolved.from.map((t) => `No author named “${t}”`),
        ...unresolved.mentions.map((t) => `No person named “${t}”`),
        ...unresolved.character.map((t) => `No character preset named “${t}”`),
      ]
    : [];

  return (
    <aside
      role="region"
      aria-label="Search results"
      aria-busy={loading || paging}
      className="bg-[var(--discord-sidebar)] border-l border-[var(--discord-line)] flex flex-col safe-pt safe-pb w-full lg:w-[25rem] lg:flex-shrink-0 max-lg:fixed max-lg:inset-0 max-lg:z-50"
    >
      <header className="h-12 min-h-12 px-3 flex items-center gap-2 border-b border-[var(--discord-line)] flex-shrink-0">
        <h2 className="text-sm font-semibold text-heading truncate min-w-0">
          {submitted
            ? loading
              ? "Searching…"
              : `${total ?? results.length} result${(total ?? results.length) === 1 ? "" : "s"}`
            : "Search"}
        </h2>
        {submitted && !loading && (
          <span className="text-xs text-[var(--discord-muted)] truncate min-w-0 hidden sm:inline">
            for “{submitted}”
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
          {sectionId && (
            <label
              className="hidden lg:flex items-center gap-1.5 text-[11px] text-[var(--discord-muted)] cursor-pointer"
              title="Search only this session"
            >
              <input
                type="checkbox"
                checked={scopeSection}
                onChange={(e) => panel.setScopeSection(e.target.checked)}
              />
              This section
            </label>
          )}
          <SortMenu sort={sort} onChange={panel.setSort} />
          <button
            type="button"
            onClick={panel.closePanel}
            aria-label="Close search results"
            className="inline-flex items-center justify-center w-9 h-9 rounded text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        {!submitted && <SearchHelp />}

        {submitted && loading && (
          <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">Searching…</p>
        )}

        {!loading && error && (
          <div className="px-3 py-3 text-xs">
            <p className="text-red-400">{error}</p>
            <button
              type="button"
              onClick={panel.retry}
              className="mt-2 text-[#00a8fc] hover:underline"
            >
              Try again
            </button>
          </div>
        )}

        {!loading &&
          !error &&
          notes.map((note) => (
            <p
              key={note}
              className="px-3 py-2 text-xs text-[var(--discord-muted)] border-b border-black/10"
            >
              {note}
            </p>
          ))}

        {!loading && !error && submitted && results.length === 0 && (
          <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">
            No messages matched.
          </p>
        )}

        {!loading &&
          !error &&
          results.map((item) => (
            <SearchResultRow
              key={item.message.id}
              item={item}
              terms={terms}
              onOpen={() => openResult(item)}
            />
          ))}
      </div>

      {submitted && !loading && !error && (
        <footer className="h-11 min-h-11 px-2 flex items-center gap-2 border-t border-[var(--discord-line)] flex-shrink-0 text-xs text-[var(--discord-muted)]">
          <button
            type="button"
            onClick={panel.prevPage}
            disabled={!hasPrev || paging}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded hover:bg-[var(--discord-hover)] hover:text-heading disabled:opacity-40 disabled:hover:bg-transparent chrome-focus"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden /> Prev
          </button>
          <span className="mx-auto inline-flex items-center gap-1.5">
            {paging && <Loader2 className="w-3 h-3 animate-spin" aria-hidden />}
            Page {page}
            {pageCount != null && (
              <>
                {" "}
                of {approximatePages ? "~" : ""}
                {pageCount}
              </>
            )}
          </span>
          <button
            type="button"
            onClick={panel.nextPage}
            disabled={!hasNext || paging}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded hover:bg-[var(--discord-hover)] hover:text-heading disabled:opacity-40 disabled:hover:bg-transparent chrome-focus"
          >
            Next <ChevronRight className="w-3.5 h-3.5" aria-hidden />
          </button>
        </footer>
      )}
    </aside>
  );
}
