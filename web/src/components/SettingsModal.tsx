"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { COPY } from "@/lib/copy";
import {
  mergeSettings,
  parseSettings,
  readLocalSettings,
  writeLocalSettings,
  type UserSettings,
} from "@/lib/settings";
import { useToast } from "./Toast";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: Props) {
  const { data: session, status } = useSession();
  const signedIn = status === "authenticated" && !!session?.user;
  const { toast } = useToast();
  const [settings, setSettings] = useState<UserSettings>(readLocalSettings);
  const [saving, setSaving] = useState(false);

  // Load DB settings when signed in
  useEffect(() => {
    if (!open) return;
    const local = readLocalSettings();
    setSettings(local);

    if (!signedIn) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings");
        if (!res.ok) return;
        const data = await res.json();
        const fromDb = parseSettings(data.settings);
        // DB wins for known keys; merge into local
        const merged = mergeSettings(local, fromDb);
        if (!cancelled) {
          setSettings(merged);
          writeLocalSettings(merged);
        }
      } catch {
        // keep local
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, signedIn]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function save(next: UserSettings) {
    setSettings(next);
    writeLocalSettings(next);
    if (!signedIn) {
      toast("Settings saved on this device", "success");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
      toast("Settings saved", "success");
    } catch {
      toast("Saved locally; cloud sync failed", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl bg-[var(--discord-sidebar)] border border-black/30 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/20">
          <h2 id="settings-title" className="text-lg font-semibold text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--discord-muted)] hover:text-white text-sm"
          >
            Close
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--discord-muted)]">
            {signedIn
              ? "Saved on this device and to your account."
              : "Saved on this device only. Sign in to sync across devices."}
          </p>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              className="mt-1"
              checked={Boolean(settings.compactTimestamps)}
              disabled={saving}
              onChange={(e) =>
                void save({
                  ...settings,
                  compactTimestamps: e.target.checked,
                })
              }
            />
            <span>
              <span className="text-sm text-white block">Compact timestamps</span>
              <span className="text-xs text-[var(--discord-muted)]">
                Prefer shorter time labels where supported.
              </span>
            </span>
          </label>

          <div className="rounded-lg bg-black/20 px-3 py-3 text-sm text-[var(--discord-muted)]">
            {COPY.settingsPlaceholder}
          </div>
        </div>
      </div>
    </div>
  );
}
