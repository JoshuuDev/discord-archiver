"use client";
import { withBasePath } from "@/lib/basePath";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "./Toast";
import { COPY } from "@/lib/copy";
import { formatDiscordTimestamp } from "@/lib/utils";

interface EditRow {
  id: string;
  sectionId: string | null;
  type: string;
  entityType: string;
  entityId: string;
  authorId: string;
  authorName?: string | null;
  summary: string;
  createdAt: string;
}

interface Props {
  open: boolean;
  sectionId?: string | null;
  onClose: () => void;
  onReverted: () => void;
}

export function RecentEditsPanel({
  open,
  sectionId,
  onClose,
  onReverted,
}: Props) {
  const { toast } = useToast();
  const [rows, setRows] = useState<EditRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = sectionId
        ? `?sectionId=${encodeURIComponent(sectionId)}`
        : "";
      const res = await fetch(withBasePath(`/api/editor/edits${q}`));
      if (!res.ok) throw new Error("Failed to load edits");
      const data = await res.json();
      setRows(data.edits || []);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [sectionId, toast]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function revert(edit: EditRow) {
    if (!confirm(`Revert: ${edit.summary}?`)) return;
    try {
      const res = await fetch(withBasePath("/api/editor/edits/revert"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ editEventId: edit.id }),
      });
      const data = await res.json();
      if (res.status === 409) {
        toast(COPY.conflict, "error");
        onReverted();
        return;
      }
      if (!res.ok) throw new Error(data.error || "Revert failed");
      toast("Edit reverted", "success");
      onReverted();
      void load();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40">
      <div
        className="w-full max-w-full sm:max-w-md h-full bg-[var(--discord-sidebar)] border-l border-[var(--discord-line)] shadow-2xl flex flex-col safe-pt safe-pb"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recent-edits-title"
      >
        <div className="h-12 min-h-12 px-4 flex items-center justify-between border-b border-[var(--discord-line)]">
          <h2 id="recent-edits-title" className="font-semibold text-heading">
            Recent Edits
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="text-xs text-[var(--discord-muted)] hover:text-heading px-2 py-1"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-xs text-[var(--discord-muted)] hover:text-heading px-2 py-1"
            >
              Close
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {loading && (
            <p className="text-sm text-[var(--discord-muted)] px-2">Loading…</p>
          )}
          {!loading && rows.length === 0 && (
            <p className="text-sm text-[var(--discord-muted)] px-2">
              No edits yet. Use ⋯ on a message to Edit Character or Separate
              Character.
            </p>
          )}
          {rows.map((r) => (
            <div
              key={r.id}
              className="rounded-lg bg-black/20 px-3 py-2 text-sm"
            >
              <div className="text-heading">{r.summary}</div>
              <div className="text-xs text-[var(--discord-muted)] mt-1">
                {r.authorName || r.authorId} ·{" "}
                {formatDiscordTimestamp(r.createdAt)} · {r.type}
              </div>
              <button
                type="button"
                onClick={() => void revert(r)}
                className="mt-2 text-xs text-red-400 hover:text-red-300"
              >
                Revert
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
