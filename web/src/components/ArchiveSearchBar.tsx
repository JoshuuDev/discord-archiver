"use client";
import { withBasePath } from "@/lib/basePath";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { splitHighlight } from "@/lib/searchHighlight";

export type SearchResult = {
  id: string;
  content: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  channelId: string;
  channelName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  guildId: string | null;
  attachmentFilenames?: string[];
};

type Unresolved = { from: string[]; mentions: string[]; character: string[] };

interface Props {
  /** Prefer scoping search when on a section page (still searches full archive by default; toggle) */
  sectionId?: string | null;
  className?: string;
}

/** Snippet with the searched words marked. */
function HighlightedSnippet({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {splitHighlight(text, terms).map((seg, i) =>
        seg.match ? (
          <mark
            key={i}
            className="bg-[var(--discord-hover)] text-heading rounded px-0.5"
          >
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  );
}

export function ArchiveSearchBar({ sectionId, className }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scopeSection, setScopeSection] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [terms, setTerms] = useState<string[]>([]);
  const [unresolved, setUnresolved] = useState<Unresolved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Id of the request whose response is still allowed to paint. */
  const seqRef = useRef(0);

  const runSearch = useCallback(
    async (q: string) => {
      const trimmed = q.trim();

      // A new search supersedes anything in flight — abort it so a late
      // response can never paint over this one.
      abortRef.current?.abort();
      abortRef.current = null;

      if (!trimmed) {
        seqRef.current += 1;
        setResults([]);
        setTotal(null);
        setTerms([]);
        setUnresolved(null);
        setError(null);
        setLoading(false);
        return;
      }

      const seq = ++seqRef.current;
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      setError(null);
      // Clear first: nothing belonging to another query may stay on screen.
      setResults([]);
      setTotal(null);
      setTerms([]);
      setUnresolved(null);

      try {
        const params = new URLSearchParams({ q: trimmed, limit: "40" });
        if (scopeSection && sectionId) params.set("sectionId", sectionId);
        const res = await fetch(withBasePath(`/api/search?${params}`), {
          signal: ctrl.signal,
        });
        const data = await res.json();
        if (seq !== seqRef.current) return; // superseded — drop it
        if (!res.ok) throw new Error(data.error || "Search failed");
        setResults(
          (data.results || []).filter((r: SearchResult) => Boolean(r.sectionId))
        );
        setTerms(Array.isArray(data.query?.keywords) ? data.query.keywords : []);
        setTotal(typeof data.total === "number" ? data.total : null);
        setUnresolved(data.unresolved ?? null);
      } catch (err) {
        if (seq !== seqRef.current) return; // aborted or superseded
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
        setResults([]);
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [scopeSection, sectionId]
  );

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();

    // Any change to the box invalidates everything on screen: a previous
    // query's results must never sit under text they do not match, not even for
    // the length of the debounce.
    setResults([]);
    setTotal(null);
    setTerms([]);
    setUnresolved(null);
    setError(null);
    setLoading(trimmed.length > 0);

    if (!trimmed) {
      seqRef.current += 1; // invalidate first: the aborted request must not touch state
      abortRef.current?.abort();
      abortRef.current = null;
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      return;
    }

    // Stop the in-flight request now rather than when the debounce fires.
    // Bump the sequence first so its abort handler cannot paint over the state
    // set above.
    seqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;

    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void runSearch(query);
    }, 280);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, open, runSearch]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !(e.target instanceof Node && rootRef.current.contains(e.target))) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  function goToResult(r: SearchResult) {
    if (!r.sectionId) return; // not in a session — nothing to open
    setOpen(false);
    router.push(`/section/${r.sectionId}#msg-${r.id}`);
  }

  const unresolvedNotes = unresolved
    ? [
        ...unresolved.from.map((t) => `No author named “${t}”`),
        ...unresolved.mentions.map((t) => `No person named “${t}”`),
        ...unresolved.character.map((t) => `No character preset named “${t}”`),
      ]
    : [];

  return (
    <div
      ref={rootRef}
      className={cn(
        "relative flex items-center flex-shrink-0",
        className
      )}
    >
      <div
        className={cn(
          "flex items-center rounded-md bg-[var(--discord-channel)] border border-black/30 transition-all",
          open
            ? "w-[min(20rem,calc(100vw-8rem))] sm:w-72"
            : "w-9 sm:w-48"
        )}
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center justify-center p-2 text-[var(--discord-muted)] hover:text-heading flex-shrink-0 chrome-focus rounded-l-md"
          aria-label="Search archive"
          title="Search archive"
        >
          <Search className="w-4 h-4" aria-hidden />
        </button>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search archive…"
          className={cn(
            "bg-transparent text-sm text-heading placeholder:text-[var(--discord-muted)] outline-none min-w-0 flex-1 py-1.5 pr-1",
            !open && "hidden sm:block"
          )}
          aria-label="Search archive with Discord-style filters"
        />
        {open && query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setResults([]);
              setTotal(null);
              setTerms([]);
              setUnresolved(null);
              inputRef.current?.focus();
            }}
            className="p-1.5 text-[var(--discord-muted)] hover:text-heading flex-shrink-0"
            aria-label="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="listbox"
          aria-label="Search results"
          aria-busy={loading}
          className="absolute right-0 top-full mt-1 z-50 w-[min(24rem,calc(100vw-1rem))] max-h-[min(70dvh,28rem)] overflow-y-auto rounded-lg bg-[#111214] border border-black/40 shadow-2xl max-md:fixed max-md:left-2 max-md:right-2 max-md:top-14 max-md:w-auto"
        >
          <div className="px-3 py-2 border-b border-black/20 text-[10px] text-[var(--discord-muted)] leading-relaxed">
            Filters:{" "}
            <code className="text-[var(--discord-text)]">from:</code>{" "}
            <code className="text-[var(--discord-text)]">mentions:</code>{" "}
            <code className="text-[var(--discord-text)]">has:</code>{" "}
            <code className="text-[var(--discord-text)]">before:</code>/
            <code className="text-[var(--discord-text)]">after:</code>/
            <code className="text-[var(--discord-text)]">during:</code>{" "}
            <code className="text-[var(--discord-text)]">in:</code>{" "}
            <code className="text-[var(--discord-text)]">character:</code>
            <div className="mt-0.5">
              Names work in <code>from:</code> and <code>character:</code> — use{" "}
              <code>_</code> for a space, e.g.{" "}
              <code className="text-[var(--discord-text)]">from:Alice_Angel</code>
            </div>
            {sectionId && (
              <label className="flex items-center gap-1.5 mt-1.5 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={scopeSection}
                  onChange={(e) => setScopeSection(e.target.checked)}
                />
                This section only
              </label>
            )}
          </div>

          {/* While a search runs, only its progress shows — an earlier query's
              results can never linger on screen. */}
          {loading && (
            <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">
              Searching…
            </p>
          )}
          {!loading && error && (
            <p className="px-3 py-3 text-xs text-red-400">{error}</p>
          )}
          {!loading &&
            unresolvedNotes.map((note) => (
              <p
                key={note}
                className="px-3 py-2 text-xs text-[var(--discord-muted)] border-b border-black/10"
              >
                {note}
              </p>
            ))}
          {!loading && !error && query.trim() && results.length === 0 && (
            <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">
              No messages matched.
            </p>
          )}
          {!loading &&
            results.map((r) => (
              <button
                key={r.id}
                type="button"
                role="option"
                aria-selected="false"
                data-track="search-result"
                data-message-id={r.id}
                data-section-id={r.sectionId ?? undefined}
                onClick={() => goToResult(r)}
                className="w-full text-left px-3 py-2.5 hover:bg-[var(--discord-hover)] border-b border-black/10 last:border-0"
              >
                <div className="flex items-baseline gap-2 min-w-0">
                  <span className="text-sm font-medium text-heading truncate">
                    {r.authorName}
                  </span>
                  <span className="text-[10px] text-[var(--discord-muted)] flex-shrink-0">
                    {r.sectionName
                      ? `#${r.sectionName}`
                      : r.channelName
                        ? `#${r.channelName}`
                        : ""}
                  </span>
                  <span className="text-[10px] text-[var(--discord-muted)] ml-auto flex-shrink-0">
                    {format(new Date(r.createdAt), "MMM d, yyyy")}
                  </span>
                </div>
                <p className="text-xs text-[var(--discord-text)] line-clamp-2 mt-0.5">
                  {r.content ? (
                    <HighlightedSnippet text={r.content} terms={terms} />
                  ) : r.attachmentFilenames?.length ? (
                    <HighlightedSnippet
                      text={r.attachmentFilenames.join(", ")}
                      terms={terms}
                    />
                  ) : (
                    "(attachment)"
                  )}
                </p>
              </button>
            ))}
          {!loading && !error && results.length > 0 && (
            <p className="px-3 py-2 text-[10px] text-[var(--discord-muted)] border-t border-black/20">
              Showing {results.length}
              {total != null && total > results.length ? ` of ${total}` : ""} result
              {results.length === 1 ? "" : "s"}
              {total != null && total > results.length
                ? " — refine your search to narrow it down"
                : ""}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
