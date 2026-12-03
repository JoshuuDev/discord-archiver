"use client";

/**
 * The search palette.
 *
 * A centred dialog (full screen on phones) opened from the header button or
 * Ctrl/Cmd+K. It keeps every search feature the old sidebar had: Discord-style
 * filters typed into the box, quick filter chips that insert them, "this
 * section" scope, sort, paging and the rich result rows. Results are grouped by
 * section. Arrow keys move through the results and Enter opens one.
 *
 * Its state lives in SearchPanelProvider (mounted by ReaderShell), so opening a
 * result closes the palette but the next Ctrl+K brings the same search back.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDownUp, ChevronLeft, ChevronRight, Loader2, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SearchSort } from "@/lib/searchQuery";
import {
  useSearchPanel,
  type SearchResultItem,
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
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs border border-[var(--discord-line)] text-[var(--discord-text)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
      >
        <ArrowDownUp className="w-3.5 h-3.5" aria-hidden />
        <span>{current.label}</span>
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

/** Chips that type a filter into the box, so nobody has to remember the syntax. */
const QUICK_FILTERS: { token: string; label: string }[] = [
  { token: "from:", label: "From someone" },
  { token: "character:", label: "Character" },
  { token: "mentions:", label: "Mentions" },
  { token: "has:image", label: "Has image" },
  { token: "has:link", label: "Has link" },
  { token: "in:", label: "In channel" },
  { token: "during:", label: "On a date" },
];

/** Filter cheatsheet, shown before the first query. */
function SearchHelp() {
  return (
    <div className="px-4 py-4 text-xs text-[var(--discord-muted)] leading-relaxed">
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
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [selected, setSelected] = useState(0);
  const [selectedFor, setSelectedFor] = useState<unknown>(null);

  const open = panel?.open ?? false;
  const results = panel?.results;

  // A new result list starts the keyboard selection at the top.
  if (selectedFor !== results) {
    setSelectedFor(results);
    setSelected(0);
  }

  const closePanel = panel?.closePanel;

  // Focus the box on open, hand focus back to whatever opened it on close.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  const openResult = useCallback(
    (item: SearchResultItem) => {
      closePanel?.();
      router.push(`/section/${item.sectionId}#msg-${item.message.id}`);
    },
    [router, closePanel]
  );

  const insertFilter = (token: string) => {
    if (!panel) return;
    const q = panel.query;
    const sep = q && !/\s$/.test(q) ? " " : "";
    const next = `${q}${sep}${token}${token.endsWith(":") ? "" : " "}`;
    panel.setQuery(next);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
    });
  };

  if (!panel || !open) return null;

  const {
    query,
    submitted,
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
  const items = results ?? [];

  const moveSelection = (delta: number) => {
    if (items.length === 0) return;
    const next = Math.max(0, Math.min(items.length - 1, selected + delta));
    setSelected(next);
    listRef.current
      ?.querySelector<HTMLElement>(`[data-hit-index="${next}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter" && items[selected] && !loading) {
      e.preventDefault();
      openResult(items[selected]);
    }
  };

  // Keep Tab inside the dialog.
  const onDialogKey = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const focusable = [
      ...dialogRef.current.querySelectorAll<HTMLElement>(
        'input, button:not([disabled]), [tabindex="0"], a[href]'
      ),
    ];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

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

  // Group consecutive hits from the same section under one heading.
  const groupCounts = new Map<string, number>();
  for (const item of items) {
    groupCounts.set(item.sectionId, (groupCounts.get(item.sectionId) ?? 0) + 1);
  }

  const chip = (active: boolean) =>
    cn(
      "inline-flex items-center rounded-full px-2.5 py-1 text-xs border transition-colors chrome-focus",
      active
        ? "bg-[var(--discord-accent-soft)] text-accent border-transparent"
        : "border-[var(--discord-line)] text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)]"
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center sm:px-4 sm:pt-[10vh] sm:pb-4 bg-black/45"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) panel.closePanel();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search the archive"
        aria-busy={loading || paging}
        onKeyDown={onDialogKey}
        className="search-palette flex flex-col w-full h-full sm:h-auto sm:max-h-[80vh] sm:w-[min(46rem,100%)] bg-[var(--discord-raise)] sm:border border-[var(--discord-line)] sm:rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.4)] overflow-hidden safe-pt safe-pb"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--discord-line)] flex-shrink-0">
          <Search className="w-5 h-5 text-[var(--discord-muted)] flex-shrink-0" aria-hidden />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => panel.setQuery(e.target.value)}
            onKeyDown={onInputKey}
            placeholder="Search messages, or add a filter like from:"
            autoComplete="off"
            spellCheck={false}
            className="flex-1 min-w-0 bg-transparent text-base sm:text-[17px] text-heading placeholder:text-[var(--discord-muted)] outline-none"
            aria-label="Search archive with Discord-style filters"
            aria-controls="search-palette-results"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                panel.setQuery("");
                inputRef.current?.focus();
              }}
              className="text-xs text-[var(--discord-muted)] hover:text-heading px-1.5 py-1 rounded chrome-focus"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={panel.closePanel}
            aria-label="Close search"
            title="Close (Esc)"
            className="inline-flex items-center justify-center w-8 h-8 -mr-1 rounded-md text-[var(--discord-muted)] hover:text-heading hover:bg-[var(--discord-hover)] chrome-focus"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2.5 pb-2 flex-shrink-0">
          {sectionId && (
            <>
              <button
                type="button"
                aria-pressed={!scopeSection}
                onClick={() => panel.setScopeSection(false)}
                className={chip(!scopeSection)}
              >
                Everywhere
              </button>
              <button
                type="button"
                aria-pressed={scopeSection}
                onClick={() => panel.setScopeSection(true)}
                className={chip(scopeSection)}
              >
                This section
              </button>
              <span className="w-px h-4 bg-[var(--discord-line)] mx-1" aria-hidden />
            </>
          )}
          {QUICK_FILTERS.map((f) => (
            <button
              key={f.token}
              type="button"
              onClick={() => insertFilter(f.token)}
              title={`Add ${f.token}`}
              className={chip(false)}
            >
              {f.label}
            </button>
          ))}
          <span className="ml-auto">
            <SortMenu sort={sort} onChange={panel.setSort} />
          </span>
        </div>

        <div
          ref={listRef}
          id="search-palette-results"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-2 border-t border-[var(--discord-line)]"
        >
          {!submitted && <SearchHelp />}

          {submitted && loading && (
            <p className="px-3 py-4 text-sm text-[var(--discord-muted)] inline-flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> Searching…
            </p>
          )}

          {!loading && error && (
            <div className="px-3 py-4 text-sm">
              <p className="text-[var(--discord-bad)]">{error}</p>
              <button
                type="button"
                onClick={panel.retry}
                className="mt-2 text-accent hover:underline chrome-focus rounded"
              >
                Try again
              </button>
            </div>
          )}

          {!loading &&
            !error &&
            notes.map((note) => (
              <p key={note} className="px-3 pt-3 text-xs text-[var(--discord-muted)]">
                {note}
              </p>
            ))}

          {!loading && !error && submitted && items.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-[var(--discord-muted)]">
              No messages match “{submitted}”.
            </p>
          )}

          {!loading && !error && items.length > 0 && (
            <p className="px-3 pt-3 pb-1 text-xs text-[var(--discord-muted)]" aria-live="polite">
              {total ?? items.length} result{(total ?? items.length) === 1 ? "" : "s"}
            </p>
          )}

          {!loading &&
            !error &&
            items.map((item, i) => {
              const newGroup = i === 0 || items[i - 1].sectionId !== item.sectionId;
              return (
                <div key={item.message.id}>
                  {newGroup && (
                    <h3 className="px-3 pt-3 pb-1 text-xs font-semibold text-[var(--discord-muted)] truncate">
                      {item.sectionName ?? "Untitled section"}
                      <span className="font-normal"> · {groupCounts.get(item.sectionId)}</span>
                    </h3>
                  )}
                  <div
                    data-hit-index={i}
                    onMouseMove={() => {
                      if (selected !== i) setSelected(i);
                    }}
                    className={cn(
                      "search-hit rounded-lg overflow-hidden",
                      i === selected && "bg-[var(--discord-hover)]"
                    )}
                  >
                    <SearchResultRow
                      item={item}
                      terms={terms}
                      onOpen={() => openResult(item)}
                    />
                  </div>
                </div>
              );
            })}
        </div>

        <footer className="min-h-10 px-3 flex items-center gap-2 border-t border-[var(--discord-line)] flex-shrink-0 text-xs text-[var(--discord-muted)]">
          {submitted && !loading && !error && (hasPrev || hasNext) ? (
            <>
              <button
                type="button"
                onClick={panel.prevPage}
                disabled={!hasPrev || paging}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded hover:bg-[var(--discord-hover)] hover:text-heading disabled:opacity-40 disabled:hover:bg-transparent chrome-focus"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden /> Prev
              </button>
              <span className="inline-flex items-center gap-1.5">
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
            </>
          ) : null}
          <span className="ml-auto hidden sm:inline">
            ↑↓ to move · Enter to open · Esc to close
          </span>
        </footer>
      </div>
    </div>
  );
}
