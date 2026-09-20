"use client";
import { withBasePath } from "@/lib/basePath";

import { useEffect, useMemo, useState } from "react";
import { COPY } from "@/lib/copy";
import type { MessageDto } from "@/lib/messages";
import { useToast } from "./Toast";
import { cn } from "@/lib/utils";
import { CharacterProfilePreview } from "./CharacterProfilePreview";
import {
  CharacterPresetSelector,
  type CharacterPresetOption,
} from "./CharacterPresetSelector";
import { runsForSelection, rangeIds } from "@/lib/characterSelection";

export type SelectMode = "select" | "hover";
export type SeparateStep = "mode" | "select" | "form";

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
  /** Current step, lifted so the parent can gate Shift range selection. */
  onStepChange: (step: SeparateStep) => void;
  /** Empties the selection (parent owns it). */
  onClearSelection: () => void;
  /** True while Shift is held on the Select step. */
  shiftRangeActive?: boolean;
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
  onStepChange,
  onClearSelection,
  shiftRangeActive,
}: Props) {
  const { toast } = useToast();
  const [step, setStep] = useState<SeparateStep>("mode");
  const [nickname, setNickname] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(
    null
  );
  const [presetAvatarKey, setPresetAvatarKey] = useState<string | null>(null);
  const [presetAvatarUrl, setPresetAvatarUrl] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [selectedPresetName, setSelectedPresetName] = useState<string | null>(
    null
  );
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);

  const targetAuthorId = originMessage?.authorId ?? null;

  useEffect(() => {
    onStepChange(step);
  }, [step, onStepChange]);

  useEffect(() => {
    if (!active) {
      setStep("mode");
      setNickname("");
      setFile(null);
      setExistingAvatarUrl(null);
      setPresetAvatarKey(null);
      setPresetAvatarUrl(null);
      setSelectedPresetId(null);
      setSelectedPresetName(null);
      return;
    }
    setStep(editSplitId ? "select" : "mode");
    if (originMessage) {
      setNickname(originMessage.authorName || "");
      setExistingAvatarUrl(originMessage.authorAvatar || null);
      onSelectedIdsChange(new Set([originMessage.id]));
      onRangeAnchorChange(null);
    }
    if (editSplitId) {
      void (async () => {
        try {
          const res = await fetch(withBasePath(`/api/editor/splits/${editSplitId}`));
          if (!res.ok) return;
          const data = await res.json();
          const s = data.split;
          if (!s) return;
          if (s.nickname) setNickname(s.nickname);
          if (s.avatarUrl) setExistingAvatarUrl(s.avatarUrl);
          if (s.characterPresetId) {
            setSelectedPresetId(s.characterPresetId);
            setSelectedPresetName(s.nickname || null);
            if (s.avatarKey) setPresetAvatarKey(s.avatarKey);
            if (s.avatarUrl) setPresetAvatarUrl(s.avatarUrl);
          }
          // Seed the selection with the character's stored ranges so an edit
          // keeps them (the PATCH replaces the whole range set).
          const stored = Array.isArray(s.ranges) ? s.ranges : [];
          if (stored.length && originMessage) {
            const union = new Set<string>();
            for (const r of stored) {
              rangeIds(
                messages,
                r.startMessageId,
                r.endMessageId,
                originMessage.authorId
              ).forEach((mid) => union.add(mid));
            }
            if (union.size) onSelectedIdsChange(union);
          }
        } catch {
          // ignore
        }
      })();
    }
  }, [active, originMessage, editSplitId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const orderedSelected = useMemo(() => {
    return messages.filter((m) => selectedIds.has(m.id));
  }, [messages, selectedIds]);

  /** Selected messages grouped into consecutive runs of this author. */
  const selectedRuns = useMemo(
    () =>
      targetAuthorId ? runsForSelection(messages, targetAuthorId, selectedIds) : [],
    [messages, targetAuthorId, selectedIds]
  );

  const previewAvatarUrl = useMemo(
    () =>
      filePreviewUrl ||
      presetAvatarUrl ||
      existingAvatarUrl ||
      originMessage?.authorAvatar ||
      null,
    [
      filePreviewUrl,
      presetAvatarUrl,
      existingAvatarUrl,
      originMessage?.authorAvatar,
    ]
  );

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

  function applyPreset(p: CharacterPresetOption) {
    setNickname(p.name);
    setSelectedPresetId(p.id);
    setSelectedPresetName(p.name);
    setPresetAvatarKey(p.avatarKey);
    setPresetAvatarUrl(p.avatarUrl);
    setFile(null);
  }

  function clearPreset() {
    setSelectedPresetId(null);
    setSelectedPresetName(null);
    setPresetAvatarKey(null);
    setPresetAvatarUrl(null);
  }

  function onNicknameChange(value: string) {
    setNickname(value);
    if (selectedPresetId) clearPreset();
  }

  function onFileChange(f: File | null) {
    setFile(f);
    if (f && selectedPresetId) {
      setSelectedPresetId(null);
      setSelectedPresetName(null);
      setPresetAvatarKey(null);
      setPresetAvatarUrl(null);
    }
  }

  async function createOrUpdate() {
    if (!targetAuthorId) return;
    const runs = runsForSelection(messages, targetAuthorId, selectedIds);
    if (runs.length === 0) {
      toast("Select at least one message", "error");
      return;
    }

    setSaving(true);
    try {
      let avatarKey: string | null | undefined;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("discordUserId", targetAuthorId);
        const up = await fetch(withBasePath("/api/editor/avatar"), {
          method: "POST",
          body: form,
        });
        const upData = await up.json();
        if (!up.ok) throw new Error(upData.error || "Avatar upload failed");
        avatarKey = upData.avatarKey;
      } else if (selectedPresetId) {
        // Use preset avatar (including null) so empty presets clear a prior custom picture
        avatarKey = presetAvatarKey;
      }

      const body = {
        sectionId,
        discordUserId: targetAuthorId,
        ranges: runs.map((r) => ({
          startMessageId: r.startMessageId,
          endMessageId: r.endMessageId,
        })),
        nickname: nickname.trim(),
        // avatarKey: undefined is dropped by JSON.stringify (absent field →
        // API keeps existing), matching the previous conditional spread.
        avatarKey,
        characterPresetId: selectedPresetId,
        baseSectionVersion: sectionVersion,
      };

      let res: Response;
      if (editSplitId) {
        res = await fetch(withBasePath(`/api/editor/splits/${editSplitId}`), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } else {
        res = await fetch(withBasePath("/api/editor/splits"), {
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
      toast(
        editSplitId
          ? "Character updated"
          : runs.length > 1
            ? `${runs.length} characters created`
            : "Character created",
        "success"
      );
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed bottom-0 inset-x-0 z-40 pointer-events-none safe-pb">
      <div className="max-w-2xl mx-auto mb-3 sm:mb-4 px-3 sm:px-4 pointer-events-auto">
        <div className="rounded-xl bg-[#111214] border border-[var(--discord-accent)]/50 shadow-2xl p-3 sm:p-4">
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
              <p
                className={cn(
                  "text-xs",
                  shiftRangeActive
                    ? "text-[var(--discord-accent)]"
                    : "text-[var(--discord-muted)]"
                )}
              >
                {shiftRangeActive
                  ? COPY.shiftRangeActive
                  : selectMode === "select"
                    ? COPY.selectMode
                    : COPY.hoverMode}{" "}
                Selected:{" "}
                <span className="text-white font-medium">{selectedIds.size}</span>
                {selectedRuns.length > 1 && (
                  <>
                    {" · "}
                    <span className="text-white font-medium">
                      {selectedRuns.length}
                    </span>{" "}
                    ranges
                  </>
                )}
              </p>
              <p className="text-xs text-[var(--discord-muted)]">
                {COPY.shiftRange}
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClearSelection}
                  disabled={selectedIds.size === 0}
                  className="mr-auto text-sm text-[var(--discord-muted)] hover:text-white px-3 py-1.5 disabled:opacity-40"
                >
                  {COPY.clearSelection}
                </button>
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

              <div>
                <label className="block text-xs text-[var(--discord-muted)] mb-1">
                  Character preset
                </label>
                <CharacterPresetSelector
                  selectedId={selectedPresetId}
                  selectedName={selectedPresetName}
                  onSelect={applyPreset}
                  onClear={clearPreset}
                  disabled={saving}
                />
              </div>

              <input
                type="text"
                value={nickname}
                onChange={(e) => onNicknameChange(e.target.value)}
                placeholder="Character nickname"
                className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
              />
              <input
                type="file"
                accept="image/*"
                onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
                className="text-sm"
              />

              <CharacterProfilePreview
                name={nickname || "Unnamed"}
                avatarUrl={previewAvatarUrl}
                subtitle={`${orderedSelected.length} message${orderedSelected.length === 1 ? "" : "s"} selected`}
              />

              <p className="text-xs text-[var(--discord-muted)]">
                Range: {orderedSelected[0]?.id} →{" "}
                {orderedSelected[orderedSelected.length - 1]?.id} (
                {orderedSelected.length}{" "}
                {orderedSelected.length === 1 ? "message" : "messages"} ·{" "}
                {selectedRuns.length}{" "}
                {selectedRuns.length === 1 ? "character" : "characters"})
              </p>
              {selectedRuns.length > 1 && (
                <p className="text-xs text-[var(--discord-muted)]">
                  {COPY.multiRangeNote(selectedRuns.length)}
                </p>
              )}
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

/** Selection helpers moved to `@/lib/characterSelection` (unit-tested there). */
