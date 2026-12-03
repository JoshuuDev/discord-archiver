"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CharacterProfilePreview } from "@/components/CharacterProfilePreview";
import { AvatarInspect, type AvatarInspectInfo } from "@/components/AvatarInspect";
import { PRESETS_PAGE_SIZE, paginatePresets } from "@/lib/presetPaging";
import { cn } from "@/lib/utils";

type Preset = {
  id: string;
  name: string;
  avatarKey: string | null;
  avatarUrl: string | null;
  note: string | null;
  usageCount?: number;
  pinned?: boolean;
};

interface Props {
  apiBase: string;
  avatarUploadUrl: string;
  emptyHint?: string;
  notePlaceholder?: string;
  catalogLabel?: string;
  /** Visual accent for user vs global catalogs */
  variant?: "global" | "user";
  className?: string;
}

/** Prev/next + page indicator, rendered above and below the catalog list. */
function PagingControls({
  page,
  pageCount,
  busy,
  onPrev,
  onNext,
  className,
}: {
  page: number;
  pageCount: number;
  busy?: boolean;
  onPrev: () => void;
  onNext: () => void;
  className?: string;
}) {
  if (pageCount <= 1) return null;
  const btnCls = (disabled: boolean) =>
    cn(
      "chrome-focus rounded-md border border-[#1e1f22] bg-[var(--discord-channel)] px-2 py-1 text-xs text-heading disabled:opacity-40 disabled:cursor-not-allowed",
      !disabled && "hover:bg-[var(--discord-hover)]"
    );
  const atStart = busy || page <= 1;
  const atEnd = busy || page >= pageCount;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <button
        type="button"
        onClick={onPrev}
        disabled={atStart}
        className={btnCls(atStart)}
        aria-label="Previous page of presets"
      >
        ← Prev
      </button>
      <span className="text-xs text-[var(--discord-muted)] tabular-nums">
        Page {page} of {pageCount}
      </span>
      <button
        type="button"
        onClick={onNext}
        disabled={atEnd}
        className={btnCls(atEnd)}
        aria-label="Next page of presets"
      >
        Next →
      </button>
    </div>
  );
}

export function CharacterPresetsManager({
  apiBase,
  avatarUploadUrl,
  emptyHint = "No presets yet. Create one above.",
  notePlaceholder = "Optional note",
  catalogLabel = "Catalog",
  variant = "global",
  className,
}: Props) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState("");
  const [listSort, setListSort] = useState<"alpha" | "most_used" | "recent">(
    "alpha"
  );
  const [page, setPage] = useState(1);
  /**
   * Which preset's picture is being inspected. The row already carries the
   * name, usage count and note, so a profile card here would only repeat it —
   * clicking the avatar goes straight to the picture.
   */
  const [inspect, setInspect] = useState<AvatarInspectInfo | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(
    null
  );
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<Preset | null>(null);
  const [revertLinked, setRevertLinked] = useState(false);

  const isUser = variant === "user";
  const accentBorder = isUser
    ? "border-[var(--preset-user-accent)]/40"
    : "border-[var(--discord-line)]";
  const accentBadge = isUser
    ? "bg-[var(--preset-user-accent)]/15 text-[var(--preset-user-accent)]"
    : "bg-[var(--discord-accent)]/15 text-accent";

  /** Header row of the catalog card — the scroll anchor when paging. */
  const listTopRef = useRef<HTMLDivElement | null>(null);

  const paged = useMemo(() => paginatePresets(presets, page), [presets, page]);

  // A new filter/sort is a new list: always start at its first page.
  useEffect(() => {
    setPage(1);
  }, [listQuery, listSort]);

  // Deleting the last row of a page can leave the state past the end of the
  // list; fold it back onto the clamped page.
  useEffect(() => {
    if (page !== paged.page) setPage(paged.page);
  }, [page, paged.page]);

  const goToPage = useCallback((next: number) => {
    setPage(next);
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    listTopRef.current?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
  }, []);

  const load = useCallback(
    async (q = "", sort: typeof listSort = listSort) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ sort });
        if (q) params.set("q", q);
        const res = await fetch(`${apiBase}?${params}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Load failed");
        const list: Preset[] = data.presets || [];
        setPresets(list);
        return list;
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setLoading(false);
      }
    },
    [apiBase, listSort]
  );

  useEffect(() => {
    void load(listQuery, listSort);
  }, [load, listQuery, listSort]);

  async function togglePin(p: Preset) {
    setLoading(true);
    try {
      const res = await fetch(apiBase, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: p.id, pinned: !p.pinned }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pin failed");
      await load(listQuery, listSort);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const previewUrl = filePreviewUrl || existingAvatarUrl;

  function resetForm() {
    setEditingId(null);
    setName("");
    setNote("");
    setFile(null);
    setExistingAvatarUrl(null);
  }

  function startCreate() {
    resetForm();
  }

  function startEdit(p: Preset) {
    setEditingId(p.id);
    setName(p.name);
    setNote(p.note || "");
    setFile(null);
    setExistingAvatarUrl(p.avatarUrl);
  }

  async function save() {
    if (!name.trim()) {
      setStatus("Name is required.");
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      let avatarKey: string | undefined;
      let createdId: string | null = null;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        if (editingId) form.append("presetId", editingId);
        const up = await fetch(avatarUploadUrl, {
          method: "POST",
          body: form,
        });
        const upData = await up.json();
        if (!up.ok) throw new Error(upData.error || "Avatar upload failed");
        avatarKey = upData.avatarKey;
      }

      if (editingId) {
        const res = await fetch(apiBase, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          // avatarKey: undefined is dropped by JSON.stringify, matching the
          // previous conditional spread (absent field → API keeps existing).
          body: JSON.stringify({
            id: editingId,
            name: name.trim(),
            note: note.trim() || null,
            avatarKey,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Update failed");
        const c = data.cascade;
        setStatus(
          c && (c.speakerCount || c.splitCount)
            ? `Preset updated. Cascaded to ${c.speakerCount} speaker override(s) and ${c.splitCount} character split(s).`
            : "Preset updated."
        );
      } else {
        const res = await fetch(apiBase, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            note: note.trim() || null,
            avatarKey: avatarKey ?? null,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Create failed");
        createdId = data.preset?.id ?? null;
        setStatus("Preset created.");
      }
      resetForm();
      const list = await load(listQuery);
      // Under A–Z the new preset may land on a later page; follow it so the
      // create does not look like it did nothing. The usage sorts park a
      // brand-new preset with no usage, so leave those alone.
      if (createdId && listSort === "alpha" && list) {
        const idx = list.findIndex((p) => p.id === createdId);
        if (idx >= 0) {
          const targetPage = Math.floor(idx / PRESETS_PAGE_SIZE) + 1;
          if (targetPage !== paged.page) goToPage(targetPage);
        }
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setLoading(true);
    setStatus(null);
    try {
      const res = await fetch(apiBase, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: deleteTarget.id,
          revertLinked,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setStatus(
        revertLinked
          ? `Preset deleted and ${data.speakerCount + data.splitCount} linked edit(s) reverted.`
          : `Preset deleted. ${data.speakerCount + data.splitCount} linked edit(s) kept their current name and picture.`
      );
      setDeleteTarget(null);
      setRevertLinked(false);
      if (editingId === deleteTarget.id) resetForm();
      await load(listQuery);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const listHint = useMemo(() => {
    if (paged.total === 0) {
      return listQuery ? `No matches for “${listQuery}”` : "No presets yet";
    }
    const range = `${paged.start}–${paged.end} of ${paged.total}`;
    return listQuery
      ? `Showing ${range} matches for “${listQuery}”`
      : `Showing ${range} presets`;
  }, [listQuery, paged.start, paged.end, paged.total]);

  return (
    <div className={cn("space-y-6", className)}>
      {status && (
        <p className="text-sm bg-black/20 p-3 rounded text-[var(--discord-muted)]">
          {status}
        </p>
      )}

      <div
        className={cn(
          "bg-[var(--discord-sidebar)] rounded-lg p-4 space-y-4 border",
          accentBorder
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="font-medium text-heading">
              {editingId ? "Edit preset" : "Create preset"}
            </h2>
            {isUser && (
              <span
                className={cn(
                  "text-[10px] uppercase tracking-wide font-semibold px-1.5 py-0.5 rounded",
                  accentBadge
                )}
              >
                Personal
              </span>
            )}
          </div>
          {editingId && (
            <button
              type="button"
              onClick={startCreate}
              className="text-xs text-[var(--discord-muted)] hover:text-heading"
            >
              Cancel edit
            </button>
          )}
        </div>

        <div>
          <label className="block text-xs text-[var(--discord-muted)] mb-1">
            Nickname
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Character name"
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          />
        </div>

        <div>
          <label className="block text-xs text-[var(--discord-muted)] mb-1">
            Note (optional)
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={notePlaceholder}
            className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          />
        </div>

        <div>
          <label className="block text-xs text-[var(--discord-muted)] mb-1">
            Profile picture
          </label>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="text-sm"
          />
        </div>

        <div>
          <div className="text-xs text-[var(--discord-muted)] mb-1">
            Profile preview
          </div>
          <CharacterProfilePreview
            name={name || "Unnamed"}
            avatarUrl={previewUrl}
            subtitle={note || undefined}
            size="lg"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void save()}
            disabled={loading || !name.trim()}
            className={cn(
              "text-sm disabled:opacity-50 text-white px-4 py-2 rounded",
              isUser
                ? "bg-[var(--preset-user-accent)] hover:opacity-90"
                : "bg-[var(--discord-accent)] hover:bg-[color-mix(in_srgb,var(--discord-accent)_86%,#000)]"
            )}
          >
            {loading
              ? "Saving…"
              : editingId
                ? "Save changes"
                : "Create preset"}
          </button>
        </div>
      </div>

      <div
        className={cn(
          "bg-[var(--discord-sidebar)] rounded-lg overflow-hidden border",
          accentBorder
        )}
      >
        <div
          ref={listTopRef}
          className="px-4 py-3 border-b border-[var(--discord-line)] flex flex-wrap items-center gap-3"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)]">
            {catalogLabel}
          </div>
          <input
            type="search"
            value={listQuery}
            onChange={(e) => setListQuery(e.target.value)}
            placeholder="Filter by name…"
            className="flex-1 min-w-[10rem] bg-[var(--discord-channel)] border border-[#1e1f22] rounded-md px-2.5 py-1.5 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
          />
          <select
            value={listSort}
            onChange={(e) =>
              // SAFETY: the select renders exactly these three option values.
              setListSort(e.target.value as "alpha" | "most_used" | "recent")
            }
            className="bg-[var(--discord-channel)] border border-[#1e1f22] rounded-md px-2 py-1.5 text-xs text-heading"
            aria-label="Sort presets"
          >
            <option value="alpha">A–Z</option>
            <option value="most_used">Most used (you)</option>
            <option value="recent">Recently used (you)</option>
          </select>
          <span className="text-xs text-[var(--discord-muted)]">
            {listHint}
          </span>
          <PagingControls
            page={paged.page}
            pageCount={paged.pageCount}
            busy={loading}
            onPrev={() => goToPage(paged.page - 1)}
            onNext={() => goToPage(paged.page + 1)}
            className="ml-auto"
          />
        </div>

        {paged.total === 0 ? (
          <p className="px-4 py-6 text-sm text-[var(--discord-muted)]">
            {loading ? "Loading…" : emptyHint}
          </p>
        ) : (
          <ul className="divide-y divide-black/20">
            {paged.items.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                {p.avatarUrl ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      const img = e.currentTarget.querySelector("img");
                      setInspect({
                        src: p.avatarUrl as string,
                        name: p.name,
                        subtitle: isUser ? "Your preset" : "Shared preset",
                        width: img?.naturalWidth || null,
                        height: img?.naturalHeight || null,
                      });
                    }}
                    aria-label={`View ${p.name}'s picture`}
                    className="chrome-focus h-10 w-10 shrink-0 cursor-zoom-in overflow-hidden rounded-full"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.avatarUrl}
                      alt=""
                      className="block h-10 w-10 rounded-full object-cover"
                    />
                  </button>
                ) : (
                  <div
                    className={cn(
                      "w-10 h-10 rounded-full flex items-center justify-center text-sm text-white",
                      isUser
                        ? "bg-[var(--preset-user-accent)]/30"
                        : "bg-[var(--discord-channel)]"
                    )}
                  >
                    {p.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-heading truncate">
                    {p.pinned ? "📌 " : ""}
                    {p.name}
                  </div>
                  <div className="text-xs text-[var(--discord-muted)]">
                    {p.usageCount ?? 0} linked edit
                    {(p.usageCount ?? 0) === 1 ? "" : "s"}
                    {p.note ? ` · ${p.note}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void togglePin(p)}
                  className="text-xs text-amber-300/90 hover:text-amber-200"
                  title={p.pinned ? "Unpin" : "Pin"}
                >
                  {p.pinned ? "Unpin" : "Pin"}
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(p)}
                  className={cn(
                    "text-xs hover:underline",
                    isUser
                      ? "text-[var(--preset-user-accent)]"
                      : "text-[var(--discord-accent)]"
                  )}
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTarget(p);
                    setRevertLinked(false);
                  }}
                  className="text-xs text-red-400 hover:text-red-300"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}

        {paged.total > 0 && paged.pageCount > 1 && (
          <div className="px-4 py-3 border-t border-[var(--discord-line)] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[var(--discord-muted)]">
              {listHint}
            </span>
            <PagingControls
              page={paged.page}
              pageCount={paged.pageCount}
              busy={loading}
              onPrev={() => goToPage(paged.page - 1)}
              onNext={() => goToPage(paged.page + 1)}
            />
          </div>
        )}
      </div>

      {deleteTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteTarget(null);
          }}
        >
          <div className="w-full max-w-md rounded-t-xl sm:rounded-xl bg-[var(--discord-sidebar)] border border-[var(--discord-line)] shadow-2xl p-5 space-y-4 safe-pb">
            <h3 className="text-lg font-semibold text-heading">
              Delete “{deleteTarget.name}”?
            </h3>
            <p className="text-sm text-[var(--discord-muted)]">
              The preset will be removed from your catalog. By default, existing
              archive edits keep their current name and picture.
            </p>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={revertLinked}
                onChange={(e) => setRevertLinked(e.target.checked)}
                className="mt-1"
              />
              <span className="text-sm text-heading">
                Also revert linked archive edits
                <span className="block text-xs text-[var(--discord-muted)]">
                  Soft-deletes speaker overrides and character splits still
                  linked to this preset (more destructive).
                </span>
              </span>
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="text-sm text-[var(--discord-muted)] hover:text-heading px-3 py-2"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                disabled={loading}
                className="text-sm bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white px-4 py-2 rounded"
              >
                {loading ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      <AvatarInspect avatar={inspect} onClose={() => setInspect(null)} />
    </div>
  );
}
