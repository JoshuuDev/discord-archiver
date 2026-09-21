"use client";

/**
 * The header search box.
 *
 * It owns no results any more: typing writes into the shared search state
 * (SearchPanelProvider) and the results render in the sidebar, so clicking a
 * result — which navigates — no longer destroys the list. The old dropdown with
 * its result stubs, filter help and count line is gone with it.
 */
import { useEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSearchPanel } from "./SearchPanelContext";

interface Props {
  className?: string;
}

export function ArchiveSearchBar({ className }: Props) {
  const panel = useSearchPanel();
  const inputRef = useRef<HTMLInputElement>(null);
  const query = panel?.query ?? "";
  const open = panel?.open ?? false;

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  return (
    <div className={cn("relative flex items-center flex-shrink-0", className)}>
      <div
        className={cn(
          "flex items-center rounded-md bg-[var(--discord-channel)] border border-black/30 transition-all",
          open ? "w-[min(20rem,calc(100vw-8rem))] sm:w-72" : "w-9 sm:w-48"
        )}
      >
        <button
          type="button"
          onClick={() => panel?.openPanel()}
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
          onChange={(e) => panel?.setQuery(e.target.value)}
          onFocus={() => panel?.openPanel()}
          placeholder="Search archive…"
          className={cn(
            "bg-transparent text-sm text-heading placeholder:text-[var(--discord-muted)] outline-none min-w-0 flex-1 py-1.5 pr-1",
            !open && "hidden sm:block"
          )}
          aria-label="Search archive with Discord-style filters"
          aria-expanded={open}
        />
        {open && query && (
          <button
            type="button"
            onClick={() => {
              panel?.setQuery("");
              inputRef.current?.focus();
            }}
            className="p-1.5 text-[var(--discord-muted)] hover:text-heading flex-shrink-0"
            aria-label="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
