"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export type CharacterPresetOption = {
  id: string;
  name: string;
  avatarKey: string | null;
  avatarUrl: string | null;
  scope?: "global" | "user";
};

interface Props {
  /** API base: editor list for Trusted+, or admin list */
  fetchUrl?: string;
  selectedId?: string | null;
  selectedName?: string | null;
  onSelect: (preset: CharacterPresetOption) => void;
  onClear?: () => void;
  className?: string;
  disabled?: boolean;
}

/**
 * Searchable dropdown of character presets (global + personal).
 * Selecting a row fills parent form nick + avatar via onSelect.
 */
export function CharacterPresetSelector({
  fetchUrl = "/api/editor/character-presets",
  selectedId,
  selectedName,
  onSelect,
  onClear,
  className,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [presets, setPresets] = useState<CharacterPresetOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (q: string) => {
      setLoading(true);
      setError(null);
      try {
        const url = q
          ? `${fetchUrl}?q=${encodeURIComponent(q)}`
          : fetchUrl;
        const res = await fetch(url);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load presets");
        setPresets(
          (data.presets || []).map(
            (p: {
              id: string;
              name: string;
              avatarKey: string | null;
              avatarUrl: string | null;
              scope?: "global" | "user";
              ownerId?: string | null;
            }) => ({
              id: p.id,
              name: p.name,
              avatarKey: p.avatarKey,
              avatarUrl: p.avatarUrl,
              scope:
                p.scope ??
                (p.ownerId ? ("user" as const) : ("global" as const)),
            })
          )
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setPresets([]);
      } finally {
        setLoading(false);
      }
    },
    [fetchUrl]
  );

  useEffect(() => {
    if (!open) return;
    void load(query);
  }, [open, query, load]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => searchRef.current?.focus());
    } else {
      setQuery("");
    }
  }, [open]);

  const userPresets = useMemo(
    () => presets.filter((p) => p.scope === "user"),
    [presets]
  );
  const globalPresets = useMemo(
    () => presets.filter((p) => p.scope !== "user"),
    [presets]
  );
  const showGroups = userPresets.length > 0 && globalPresets.length > 0;

  function renderRow(p: CharacterPresetOption) {
    const isUser = p.scope === "user";
    return (
      <button
        key={p.id}
        type="button"
        onClick={() => {
          onSelect(p);
          setOpen(false);
        }}
        className={cn(
          "w-full flex items-center gap-2.5 px-3 py-2 text-left transition-colors",
          isUser
            ? "hover:bg-[var(--preset-user-accent)]/15 border-l-2 border-[var(--preset-user-accent)]"
            : "hover:bg-[var(--discord-hover)] border-l-2 border-transparent",
          selectedId === p.id &&
            (isUser
              ? "bg-[var(--preset-user-accent)]/20"
              : "bg-[var(--discord-accent)]/15")
        )}
      >
        {p.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={p.avatarUrl}
            alt=""
            className="w-8 h-8 rounded-full object-cover shrink-0"
          />
        ) : (
          <div
            className={cn(
              "w-8 h-8 rounded-full flex items-center justify-center text-xs text-white shrink-0",
              isUser
                ? "bg-[var(--preset-user-accent)]/35"
                : "bg-[var(--discord-channel)]"
            )}
          >
            {p.name.charAt(0).toUpperCase()}
          </div>
        )}
        <span className="text-sm text-white truncate flex-1 min-w-0">
          {p.name}
        </span>
        {isUser && (
          <span className="text-[10px] uppercase tracking-wide font-semibold text-[var(--preset-user-accent)] shrink-0">
            Yours
          </span>
        )}
      </button>
    );
  }

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "flex-1 text-left text-sm rounded-lg border border-[#1e1f22] bg-[var(--discord-channel)] px-3 py-2",
            "hover:border-[var(--discord-accent)]/60 focus:outline-none focus:border-[var(--discord-accent)]",
            "disabled:opacity-50"
          )}
        >
          {selectedId ? (
            <span className="text-white">
              Preset:{" "}
              <span className="font-medium">
                {selectedName || "Selected"}
              </span>
            </span>
          ) : (
            <span className="text-[var(--discord-muted)]">
              Choose character preset…
            </span>
          )}
        </button>
        {selectedId && onClear && (
          <button
            type="button"
            disabled={disabled}
            onClick={onClear}
            className="text-xs text-[var(--discord-muted)] hover:text-white shrink-0 px-1"
          >
            Clear
          </button>
        )}
      </div>

      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[16rem] rounded-lg border border-black/40 bg-[var(--discord-sidebar)] shadow-2xl overflow-hidden">
          <div className="p-2 border-b border-black/20">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name…"
              className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
            />
          </div>
          <div className="max-h-56 overflow-y-auto">
            {loading && (
              <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">
                Loading…
              </p>
            )}
            {error && (
              <p className="px-3 py-3 text-xs text-red-400">{error}</p>
            )}
            {!loading && !error && presets.length === 0 && (
              <p className="px-3 py-3 text-xs text-[var(--discord-muted)]">
                {query
                  ? "No presets match that name."
                  : "No presets yet. Create personal ones in Settings, or ask an admin for global presets."}
              </p>
            )}
            {!loading && !error && showGroups && (
              <>
                <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--preset-user-accent)]">
                  Your presets
                </div>
                {userPresets.map(renderRow)}
                <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--discord-muted)] border-t border-black/20 mt-1">
                  Global presets
                </div>
                {globalPresets.map(renderRow)}
              </>
            )}
            {!loading && !error && !showGroups && presets.map(renderRow)}
          </div>
        </div>
      )}
    </div>
  );
}
