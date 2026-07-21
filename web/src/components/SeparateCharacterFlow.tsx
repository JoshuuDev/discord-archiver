"use client";

import { useEffect, useMemo, useState } from "react";
import { COPY } from "@/lib/copy";
import type { MessageDto } from "@/lib/messages";
import { useToast } from "./Toast";
import { cn } from "@/lib/utils";

export type SelectMode = "select" | "hover";

interface Props {
  active: boolean;
  originMessage: MessageDto | null;
  messages: MessageDto[];
  sectionId: string;
  sectionVersion: number;
  /** Existing split being edited */
  editSplitId?: string | null;
  onCancel: () => void;
  onSaved: () => void;
  /** Controlled selection highlight (parent applies styles) */
  selectedIds: Set<string>;
  onSelectedIdsChange: (ids: Set<string>) => void;
  selectMode: SelectMode;
  onSelectModeChange: (mode: SelectMode) => void;
  rangeAnchorId: string | null;
  onRangeAnchorChange: (id: string | null) => void;
}

export function SeparateCharacterFlow({
  active,
  originMessage,
  messages,
  sectionId,
  sectionVersion,
  editSplitId,
  onCancel,
  onSaved,
  selectedIds,
  onSelectedIdsChange,
  selectMode,
  onSelectModeChange,
  rangeAnchorId,
  onRangeAnchorChange,
}: Props) {
  const { toast } = useToast();
  const [step, setStep] = useState<"mode" | "select" | "form">("mode");
  const [nickname, setNickname] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const targetAuthorId = originMessage?.authorId ?? null;

  useEffect(() => {
    if (!active) {
      setStep("mode");
      setNickname("");
      setFile(null);
      return;
    }
    setStep(editSplitId ? "select" : "mode");
    if (originMessage) {
      setNickname(originMessage.authorName || "");
      // Pre-select origin message
      onSelectedIdsChange(new Set([originMessage.id]));
      onRangeAnchorChange(null);
    }
  }, [active, originMessage, editSplitId]); // eslint-disable-line react-hooks/exhaustive-deps

  const orderedSelected = useMemo(() => {
    return messages.filter((m) => selectedIds.has(m.id));
  }, [messages, selectedIds]);

  if (!active || !originMessage || !targetAuthorId) return null;

  function continueFromMode() {
    setStep("select");
  }

  function continueToForm() {
    if (selectedIds.size === 0) {
      toast("Select at least one message", "error");
      return;
    }
    setStep("form");
  }

  async function createOrUpdate() {
    if (!targetAuthorId || orderedSelected.length === 0) return;
    const startMessageId = orderedSelected[0].id;
    const endMessageId = orderedSelected[orderedSelected.length - 1].id;

    setSaving(true);
    try {
      let avatarKey: string | undefined;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("discordUserId", targetAuthorId);
        const up = await fetch("/api/editor/avatar", {
          method: "POST",
          body: form,
        });
        const upData = await up.json();
        if (!up.ok) throw new Error(upData.error || "Avatar upload failed");
        avatarKey = upData.avatarKey;
      }

      const body = {
        sectionId,
        discordUserId: targetAuthorId,
        startMessageId,
        endMessageId,
        nickname: nickname.trim(),
        avatarKey,
        baseSectionVersion: sectionVersion,
      };

      let res: Response;
      if (editSplitId) {
        res = await fetch(`/api/editor/splits/${editSplitId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        res = await fetch("/api/editor/splits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }

      const data = await res.json();
      if (res.status === 409) {
        toast(COPY.conflict, "error");
        onSaved();
        return;
      }
      if (!res.ok) throw new Error(data.error || "Save failed");
      toast(editSplitId ? "Character updated" : "Character created", "success");
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed bottom-0 inset-x-0 z-40 pointer-events-none">
      <div className="max-w-2xl mx-auto mb-4 px-4 pointer-events-auto">
        <div className="rounded-xl bg-[#111214] border border-[var(--discord-accent)]/50 shadow-2xl p-4">
          {step === "mode" && (
            <div className="space-y-3">
              <div className="text-sm font-semibold text-white">
                Separate Character — choose selection mode
              </div>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  checked={selectMode === "select"}
                  onChange={() => onSelectModeChange("select")}
                  className="mt-1"
                />
                <span>
                  <span className="text-sm text-white">Select mode</span>
                  <span className="block text-xs text-[var(--discord-muted)]">
                    {COPY.selectMode}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  checked={selectMode === "hover"}
                  onChange={() => onSelectModeChange("hover")}
                  className="mt-1"
                />
                <span>
                  <span className="text-sm text-white">Hover / range mode</span>
                  <span className="block text-xs text-[var(--discord-muted)]">
                    {COPY.hoverMode}
                  </span>
                </span>
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="text-sm text-[var(--discord-muted)] hover:text-white px-3 py-1.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={continueFromMode}
                  className="text-sm bg-[var(--discord-accent)] text-white px-3 py-1.5 rounded"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === "select" && (
            <div className="space-y-3">
              <div className="text-sm font-semibold text-white">
                Select messages for this character
              </div>
              <p className="text-xs text-[var(--discord-muted)]">
                {selectMode === "select" ? COPY.selectMode : COPY.hoverMode}{" "}
                Selected:{" "}
                <span className="text-white font-medium">{selectedIds.size}</span>
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="text-sm text-[var(--discord-muted)] hover:text-white px-3 py-1.5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={continueToForm}
                  className={cn(
                    "text-sm bg-[var(--discord-accent)] text-white px-3 py-1.5 rounded",
                    selectedIds.size === 0 && "opacity-50"
                  )}
                >
                  Next
                </button>
              </div>
            </div>
          )}

          {step === "form" && (
            <div className="space-y-3">
              <div className="text-sm font-semibold text-white">
                Character details
              </div>
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Character nickname"
                className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
              />
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="text-sm"
              />
              <p className="text-xs text-[var(--discord-muted)]">
                Range: {orderedSelected[0]?.id} →{" "}
                {orderedSelected[orderedSelected.length - 1]?.id} (
                {orderedSelected.length} messages)
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStep("select")}
                  className="text-sm text-[var(--discord-muted)] hover:text-white px-3 py-1.5"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void createOrUpdate()}
                  disabled={saving || !nickname.trim()}
                  className="text-sm bg-[var(--discord-accent)] hover:bg-[#4752c4] disabled:opacity-50 text-white px-3 py-1.5 rounded"
                >
                  {saving
                    ? "Saving…"
                    : editSplitId
                      ? "Update character"
                      : "Create character"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Helpers used by MessageList for selection clicks / hover. */
export function toggleSelectMessage(
  selected: Set<string>,
  msg: MessageDto,
  targetAuthorId: string,
  toast: (m: string, t?: "error") => void
): Set<string> {
  if (msg.authorId !== targetAuthorId) {
    toast(COPY.sameUserOnly, "error");
    return selected;
  }
  const next = new Set(selected);
  if (next.has(msg.id)) next.delete(msg.id);
  else next.add(msg.id);
  return next;
}

export function rangeSelectMessages(
  messages: MessageDto[],
  startId: string,
  endId: string,
  targetAuthorId: string
): Set<string> {
  const startIdx = messages.findIndex((m) => m.id === startId);
  const endIdx = messages.findIndex((m) => m.id === endId);
  if (startIdx < 0 || endIdx < 0) return new Set();
  const lo = Math.min(startIdx, endIdx);
  const hi = Math.max(startIdx, endIdx);
  const next = new Set<string>();
  for (let i = lo; i <= hi; i++) {
    const m = messages[i];
    if (m.authorId === targetAuthorId) next.add(m.id);
  }
  return next;
}
