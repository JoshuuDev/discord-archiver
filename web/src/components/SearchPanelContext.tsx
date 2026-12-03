"use client";
/* eslint-disable react-hooks/exhaustive-deps -- the request runner is
   deliberately ref-held: it must not re-register on every keystroke. */

/**
 * Archive search state, shared by the header search box and the results panel.
 *
 * It lives in a provider mounted by ReaderShell (which wraps both the reader and
 * the editor layouts) so the results survive the client-side navigation that
 * clicking a result triggers — that is what makes the panel behave like
 * Discord's. Editor and reader pages render the same chrome, so they share it.
 *
 * Invariants carried over from the search overhaul, extended for paging:
 * - a superseded request can never paint (sequence id + abort);
 * - a new query or sort clears the results IMMEDIATELY, before the debounce;
 * - while the first page of a query is loading, only the loading line shows;
 * - a page turn keeps the current page on screen (the query did not change) but
 *   is still sequence-guarded;
 * - page 1 is `cursor: null`; every further page reuses the cursor the server
 *   returned for the page before it, so Prev is exact rather than re-derived.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { withBasePath } from "@/lib/basePath";
import type { MessageDto } from "@/lib/messages";
import { stripSortToken, type SearchSort } from "@/lib/searchQuery";
import { SEARCH_PAGE_SIZE } from "@/lib/searchPaging";

export type SearchResultItem = {
  message: MessageDto;
  sectionId: string;
  sectionName: string | null;
  reactionCount?: number;
};

export type SearchUnresolved = {
  from: string[];
  mentions: string[];
  character: string[];
};

export const EMPTY_UNRESOLVED: SearchUnresolved = {
  from: [],
  mentions: [],
  character: [],
};

/** How long typing settles before a request goes out. */
const DEBOUNCE_MS = 280;

/**
 * Width at which the results panel is docked beside the reader. Below it the
 * panel covers the reader instead: docking at 768px (the reader's own sidebar
 * breakpoint) left the messages ~140px wide on a tablet-width screen.
 * Keep this in step with the `lg:` classes in SearchResultsPanel.
 */
export const SEARCH_PANEL_DOCKED_QUERY = "(min-width: 1024px)";

type State = {
  open: boolean;
  /** What is in the box right now. */
  query: string;
  /** The text the current results belong to. */
  submitted: string;
  scopeSection: boolean;
  sort: SearchSort;
  results: SearchResultItem[];
  /** The cursor each fetched page was requested with; index 0 = page 1 (null). */
  cursors: (string | null)[];
  /** Cursor for the page after this one, straight from the server. */
  nextCursor: string | null;
  total: number | null;
  loading: boolean;
  /** A page turn: the current page stays on screen while it loads. */
  paging: boolean;
  error: string | null;
  terms: string[];
  unresolved: SearchUnresolved | null;
};

const initialState: State = {
  open: false,
  query: "",
  submitted: "",
  scopeSection: false,
  sort: "newest",
  results: [],
  cursors: [null],
  nextCursor: null,
  total: null,
  loading: false,
  paging: false,
  error: null,
  terms: [],
  unresolved: null,
};

export interface SearchPanelValue extends State {
  page: number;
  pageSize: number;
  hasNext: boolean;
  hasPrev: boolean;
  openPanel: () => void;
  closePanel: () => void;
  setQuery: (text: string) => void;
  setScopeSection: (scope: boolean) => void;
  setSort: (sort: SearchSort) => void;
  nextPage: () => void;
  prevPage: () => void;
  retry: () => void;
}

const SearchPanelContext = createContext<SearchPanelValue | null>(null);

export function useSearchPanel(): SearchPanelValue | null {
  return useContext(SearchPanelContext);
}

export function SearchPanelProvider({
  sectionId,
  children,
}: {
  /** Current session, used by the "this section only" scope. */
  sectionId: string | null;
  children: ReactNode;
}) {
  const [state, setState] = useState<State>(initialState);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  /** Mirrors of state the runner reads without re-registering. */
  const submittedRef = useRef("");
  const sortRef = useRef<SearchSort>("newest");
  const scopeRef = useRef(false);
  const sectionRef = useRef<string | null>(null);

  useEffect(() => {
    sectionRef.current = sectionId;
  }, [sectionId]);

  const run = useCallback(
    async (opts: { query: string; cursor: string | null; keepResults: boolean }) => {
      const trimmed = opts.query.trim();
      abortRef.current?.abort();
      abortRef.current = null;
      submittedRef.current = trimmed;

      if (!trimmed) {
        seqRef.current += 1;
        setState((s) => ({
          ...s,
          submitted: "",
          results: [],
          cursors: [null],
          nextCursor: null,
          total: null,
          terms: [],
          unresolved: null,
          error: null,
          loading: false,
          paging: false,
        }));
        return;
      }

      const seq = ++seqRef.current;
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      // Nothing belonging to another query may sit under the box while this one
      // runs; a page turn is different — the query did not change.
      setState((s) =>
        opts.keepResults
          ? { ...s, submitted: trimmed, paging: true, error: null }
          : {
              ...s,
              submitted: trimmed,
              paging: false,
              loading: true,
              error: null,
              results: [],
              total: null,
              terms: [],
              unresolved: null,
            }
      );

      try {
        const params = new URLSearchParams({
          q: trimmed,
          limit: String(SEARCH_PAGE_SIZE),
          sort: sortRef.current,
        });
        if (scopeRef.current && sectionRef.current) {
          params.set("sectionId", sectionRef.current);
        }
        if (opts.cursor) params.set("cursor", opts.cursor);
        const res = await fetch(withBasePath(`/api/search?${params}`), {
          signal: ctrl.signal,
        });
        const data = await res.json();
        if (seq !== seqRef.current) return; // superseded — drop it
        if (!res.ok) throw new Error(data.error || "Search failed");
        setState((s) => ({
          ...s,
          results: Array.isArray(data.results) ? data.results : [],
          total: typeof data.total === "number" ? data.total : null,
          terms: Array.isArray(data.query?.keywords) ? data.query.keywords : [],
          unresolved: data.unresolved ?? null,
          // The server owns the cursor: keep exactly what it returned, and a new
          // query starts a fresh page stack.
          cursors: opts.keepResults ? s.cursors : [null],
          nextCursor: typeof data.nextCursor === "string" ? data.nextCursor : null,
          loading: false,
          paging: false,
          error: null,
        }));
      } catch (err) {
        if (seq !== seqRef.current) return; // aborted or superseded
        if (err instanceof DOMException && err.name === "AbortError") return;
        setState((s) => ({
          ...s,
          loading: false,
          paging: false,
          error: err instanceof Error ? err.message : String(err),
          results: opts.keepResults ? s.results : [],
        }));
      }
    },
    []
  );

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  /** Typing: clear now, request when it settles. */
  useEffect(() => {
    if (!state.open) return;
    const trimmed = state.query.trim();
    // Reopening with the same query keeps its results. But if an edit was
    // typed and undone before its request went out (e.g. a filter chip added
    // then deleted), the results were already cleared and loading is set, so
    // the query has to run again rather than spin forever.
    if (
      trimmed === submittedRef.current &&
      state.submitted === trimmed &&
      !state.loading
    ) {
      return;
    }

    abortRef.current?.abort();
    abortRef.current = null;
    seqRef.current += 1;
    setState((s) => ({
      ...s,
      results: [],
      cursors: [null],
      nextCursor: null,
      total: null,
      terms: [],
      unresolved: null,
      error: null,
      loading: trimmed.length > 0,
      paging: false,
    }));

    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (!trimmed) {
      submittedRef.current = "";
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      void runRef.current({ query: trimmed, cursor: null, keepResults: false });
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [state.query, state.open]);

  const openPanel = useCallback(() => {
    setState((s) => (s.open ? s : { ...s, open: true }));
  }, []);

  const closePanel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    seqRef.current += 1;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setState((s) => ({ ...s, open: false, loading: false, paging: false }));
  }, []);

  const setQuery = useCallback((text: string) => {
    setState((s) => ({ ...s, query: text, open: true }));
  }, []);

  const setScopeSection = useCallback(
    (scope: boolean) => {
      scopeRef.current = scope;
      setState((s) => ({ ...s, scopeSection: scope }));
      void runRef.current({ query: submittedRef.current, cursor: null, keepResults: false });
    },
    []
  );

  const setSort = useCallback((sort: SearchSort) => {
    sortRef.current = sort;
    // Drop any sort: token from the box so the two can never disagree.
    setState((s) => ({ ...s, sort, query: stripSortToken(s.query) }));
    void runRef.current({ query: submittedRef.current, cursor: null, keepResults: false });
  }, []);

  const nextPage = useCallback(() => {
    setState((s) => {
      const cursor = s.nextCursor;
      if (!cursor) return s;
      // The stack records what each page was fetched with, so Prev is exact.
      const cursors = [...s.cursors, cursor];
      void runRef.current({ query: submittedRef.current, cursor, keepResults: true });
      return { ...s, cursors };
    });
  }, []);

  const prevPage = useCallback(() => {
    setState((s) => {
      if (s.cursors.length < 2) return s;
      const cursors = s.cursors.slice(0, -1);
      // The cursor the page we are returning to was fetched with.
      const cursor = cursors[cursors.length - 1] ?? null;
      void runRef.current({ query: submittedRef.current, cursor, keepResults: true });
      return { ...s, cursors };
    });
  }, []);

  const retry = useCallback(() => {
    const cursor = state.cursors[state.cursors.length - 1] ?? null;
    void runRef.current({
      query: submittedRef.current,
      cursor,
      keepResults: state.results.length > 0,
    });
  }, [state.cursors, state.results.length]);

  // Escape closes the panel (the box keeps its text so it can be reopened).
  useEffect(() => {
    if (!state.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.open, closePanel]);

  const value = useMemo<SearchPanelValue>(() => {
    const page = state.cursors.length;
    return {
      ...state,
      page,
      pageSize: SEARCH_PAGE_SIZE,
      hasPrev: page > 1,
      hasNext: state.nextCursor !== null,
      openPanel,
      closePanel,
      setQuery,
      setScopeSection,
      setSort,
      nextPage,
      prevPage,
      retry,
    };
  }, [
    state,
    openPanel,
    closePanel,
    setQuery,
    setScopeSection,
    setSort,
    nextPage,
    prevPage,
    retry,
  ]);

  return (
    <SearchPanelContext.Provider value={value}>
      {children}
    </SearchPanelContext.Provider>
  );
}
