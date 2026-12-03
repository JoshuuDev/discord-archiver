"use client";

/**
 * The header search trigger.
 *
 * A quiet button that opens the search palette (SearchResultsPanel). The query,
 * filters, sort and results live in SearchPanelProvider, so closing the palette
 * and opening it again — with the button or Ctrl/Cmd+K — brings the last search
 * back exactly as it was.
 */
import { useEffect } from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSearchPanel } from "./SearchPanelContext";

interface Props {
  className?: string;
}

export function ArchiveSearchBar({ className }: Props) {
  const panel = useSearchPanel();

  // Ctrl+K / Cmd+K opens search from anywhere in the reader.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      panel.openPanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  const query = panel?.query.trim() ?? "";

  return (
    <button
      type="button"
      onClick={() => panel?.openPanel()}
      aria-haspopup="dialog"
      aria-expanded={panel?.open ?? false}
      aria-label={query ? `Search archive, last search: ${query}` : "Search archive"}
      title="Search archive (Ctrl K)"
      className={cn(
        "flex-shrink-0 inline-flex items-center gap-2 rounded-lg text-sm text-[var(--discord-muted)]",
        "w-9 h-9 justify-center sm:w-56 sm:justify-start sm:px-2.5",
        "bg-[var(--discord-hover)] hover:text-heading hover:bg-[color-mix(in_srgb,var(--discord-hover)_70%,var(--discord-text)_8%)]",
        "transition-colors chrome-focus",
        className
      )}
    >
      <Search className="w-4 h-4 flex-shrink-0" aria-hidden />
      <span className="hidden sm:block truncate min-w-0 flex-1 text-left">
        {query ? (
          <span className="text-[var(--discord-text)]">{query}</span>
        ) : (
          "Search the archive"
        )}
      </span>
      <kbd className="hidden sm:inline-block flex-shrink-0 rounded border border-[var(--discord-line)] px-1.5 py-px text-[11px] font-sans text-[var(--discord-muted)]">
        Ctrl K
      </kbd>
    </button>
  );
}
