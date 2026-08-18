"use client";
import { withBasePath } from "@/lib/basePath";

import { useEffect, useMemo, useState } from "react";
import { COPY } from "@/lib/copy";
import type { MessageDto } from "@/lib/messages";
import { useToast } from "./Toast";
import { CharacterProfilePreview } from "./CharacterProfilePreview";
import {
  CharacterPresetSelector,
  type CharacterPresetOption,
} from "./CharacterPresetSelector";

interface Props {
  open: boolean;
  message: MessageDto | null;
  sectionId: string;
  sectionVersion: number;
  globalVersion: number;
  onClose: () => void;
  onSaved: () => void;
}

export function EditSpeakerModal({
  open,
  message,
  sectionId,
  sectionVersion,
  globalVersion,
  onClose,
  onSaved,
}: Props) {
  const { toast } = useToast();
  const [nickname, setNickname] = useState("");
  const [scope, setScope] = useState<"session" | "global">("session");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [existingId, setExistingId] = useState<string | null>(null);
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(
    null
  );
  /** Preset avatar key selected (no re-upload); cleared on custom file. */
  const [presetAvatarKey, setPresetAvatarKey] = useState<string | null>(null);
  const [presetAvatarUrl, setPresetAvatarUrl] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [selectedPresetName, setSelectedPresetName] = useState<string | null>(
    null
  );
  const [filePreviewUrl, setFilePreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !message) return;
    setNickname(message.authorName || "");
    setScope("session");
    setFile(null);
    setExistingId(null);
    setExistingAvatarUrl(message.authorAvatar || null);
    setPresetAvatarKey(null);
    setPresetAvatarUrl(null);
    setSelectedPresetId(null);
    setSelectedPresetName(null);

    void (async () => {
      try {
        const res = await fetch(withBasePath(`/api/editor/speaker?discordUserId=${encodeURIComponent(message.authorId)}&sectionId=${encodeURIComponent(sectionId)}`));
        if (!res.ok) return;
        const data = await res.json();
        if (data.override) {
          setExistingId(data.override.id);
          if (data.override.nickname) setNickname(data.override.nickname);
          if (data.override.sectionId == null) setScope("global");
          else setScope("session");
          if (data.override.avatarUrl) {
            setExistingAvatarUrl(data.override.avatarUrl);
          }
          if (data.override.characterPresetId) {
            setSelectedPresetId(data.override.characterPresetId);
            setSelectedPresetName(data.override.nickname || null);
            if (data.override.avatarKey) {
              setPresetAvatarKey(data.override.avatarKey);
            }
            if (data.override.avatarUrl) {
              setPresetAvatarUrl(data.override.avatarUrl);
            }
          }
        }
      } catch {
        // ignore
      }
    })();
  }, [open, message, sectionId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!file) {
      setFilePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const previewAvatarUrl = useMemo(
    () =>
      filePreviewUrl ||
      presetAvatarUrl ||
      existingAvatarUrl ||
      message?.authorAvatar ||
      null,
    [filePreviewUrl, presetAvatarUrl, existingAvatarUrl, message?.authorAvatar]
  );

  if (!open || !message) return null;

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
      // Detach from preset when customizing avatar
      setSelectedPresetId(null);
      setSelectedPresetName(null);
      setPresetAvatarKey(null);
      setPresetAvatarUrl(null);
    }
  }

  async function save() {
    if (!message) return;
    setSaving(true);
    try {
      let avatarKey: string | null | undefined;
      if (file) {
        const form = new FormData();
        form.append("file", file);
        form.append("discordUserId", message.authorId);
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

      const res = await fetch(withBasePath("/api/editor/speaker"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          discordUserId: message.authorId,
          sectionId: scope === "session" ? sectionId : null,
          nickname: nickname.trim() || null,
          // avatarKey: undefined is dropped by JSON.stringify (absent field →
          // API keeps existing), matching the previous conditional spread.
          avatarKey,
          characterPresetId: selectedPresetId,
          baseSectionVersion: sectionVersion,
          baseGlobalVersion: globalVersion,
        }),
      });
      const data = await res.json();
      if (res.status === 409) {
        toast(COPY.conflict, "error");
        onSaved();
        return;
      }
      if (!res.ok) throw new Error(data.error || "Save failed");
      toast("Character updated", "success");
      onSaved();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!message || !existingId) return;
    if (!confirm("Remove this character override?")) return;
    setSaving(true);
    try {
      const res = await fetch(withBasePath("/api/editor/speaker"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: existingId,
          baseSectionVersion: sectionVersion,
          baseGlobalVersion: globalVersion,
        }),
      });
      const data = await res.json();
      if (res.status === 409) {
        toast(COPY.conflict, "error");
        onSaved();
        return;
      }
      if (!res.ok) throw new Error(data.error || "Delete failed");
      toast("Override removed", "success");
      onSaved();
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-character-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-t-xl sm:rounded-xl bg-[var(--discord-sidebar)] border border-black/30 shadow-2xl max-h-[min(92dvh,90vh)] overflow-y-auto safe-pb">
        <div className="px-5 py-4 border-b border-black/20">
          <h2
            id="edit-character-title"
            className="text-lg font-semibold text-white"
          >
            Edit Character
          </h2>
          <p className="text-xs text-[var(--discord-muted)] mt-1">
            Discord user ID: {message.authorId}
          </p>
        </div>

        <div className="p-5 space-y-4">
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

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-1">
              Display name
            </label>
            <input
              type="text"
              value={nickname}
              onChange={(e) => onNicknameChange(e.target.value)}
              className="w-full bg-[var(--discord-channel)] border border-[#1e1f22] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[var(--discord-accent)]"
              placeholder="Nickname"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-2">
              Scope
            </label>
            <div className="space-y-2">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  checked={scope === "session"}
                  onChange={() => setScope("session")}
                  className="mt-1"
                />
                <span>
                  <span className="text-sm text-white">Session (this section)</span>
                  <span className="block text-xs text-[var(--discord-muted)]">
                    {COPY.sessionScope}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  checked={scope === "global"}
                  onChange={() => setScope("global")}
                  className="mt-1"
                />
                <span>
                  <span className="text-sm text-white">Global</span>
                  <span className="block text-xs text-[var(--discord-muted)]">
                    {COPY.globalScope}
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--discord-muted)] mb-1">
              Profile picture
            </label>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
              className="text-sm"
            />
          </div>

          <div>
            <div className="text-xs text-[var(--discord-muted)] mb-1">
              Profile preview
            </div>
            <CharacterProfilePreview
              name={nickname || message.authorName || "Unnamed"}
              avatarUrl={previewAvatarUrl}
              subtitle={
                scope === "global" ? "Global scope" : "This section only"
              }
            />
          </div>

          <div className="flex flex-wrap gap-2 justify-end pt-2">
            {existingId && (
              <button
                type="button"
                onClick={() => void remove()}
                disabled={saving}
                className="text-sm text-red-400 hover:text-red-300 px-3 py-2"
              >
                Remove override
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="text-sm text-[var(--discord-muted)] hover:text-white px-3 py-2"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="text-sm bg-[var(--discord-accent)] hover:bg-[#4752c4] disabled:opacity-50 text-white px-4 py-2 rounded"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
