"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { COPY } from "@/lib/copy";
import {
  mergeSettings,
  parseSettings,
  persistSettings,
  readLocalSettings,
  type UserSettings,
} from "@/lib/settings";
import { CharacterPresetsManager } from "./CharacterPresetsManager";
import { useToast } from "./Toast";
import { cn } from "@/lib/utils";

type Category = "general" | "user-presets";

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
  const [category, setCategory] = useState<Category>("general");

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
        const merged = mergeSettings(local, fromDb);
        if (!cancelled) {
          setSettings(merged);
          await persistSettings(merged, { syncRemote: false });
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
    if (!signedIn) {
      await persistSettings(next, { syncRemote: false });
      toast("Settings saved on this device", "success");
      return;
    }
    setSaving(true);
    try {
      const result = await persistSettings(next, { syncRemote: true });
      if (!result.remoteOk) {
        toast("Saved locally; cloud sync failed", "error");
      } else {
        toast("Settings saved", "success");
      }
    } catch {
      toast("Saved locally; cloud sync failed", "error");
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  const categories: { id: Category; label: string }[] = [
    { id: "general", label: "General" },
    { id: "user-presets", label: "User Character Presets" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl h-[min(100dvh,100%)] sm:h-auto max-h-[100dvh] sm:max-h-[min(90dvh,90vh)] rounded-t-xl sm:rounded-xl bg-[var(--discord-sidebar)] border border-black/30 shadow-2xl flex flex-col overflow-hidden safe-pb">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 sm:py-4 border-b border-black/20 flex-shrink-0 safe-pt">
          <h2 id="settings-title" className="text-lg font-semibold text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--discord-muted)] hover:text-white text-sm min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center chrome-focus rounded-md"
          >
            Close
          </button>
        </div>

        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Categories: horizontal tabs on mobile, side nav on desktop */}
          <nav
            className="flex-shrink-0 border-b md:border-b-0 md:border-r border-black/20 bg-[var(--discord-channel)]/40 p-2 md:w-52 md:space-y-0.5 overflow-x-auto md:overflow-y-auto flex md:flex-col gap-1"
            aria-label="Settings categories"
          >
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={cn(
                  "text-left text-sm px-3 py-2.5 md:py-2 rounded-md transition-colors whitespace-nowrap flex-shrink-0 min-h-11 md:min-h-0 chrome-focus",
                  category === c.id
                    ? "bg-[var(--discord-accent)]/25 text-white font-medium"
                    : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-white"
                )}
              >
                {c.label}
              </button>
            ))}
          </nav>

          {/* Content */}
          <div className="flex-1 min-w-0 overflow-y-auto p-4 sm:p-5">
            {category === "general" && (
              <div className="space-y-4 max-w-lg">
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
                    <span className="text-sm text-white block">
                      Compact timestamps
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      Prefer shorter time labels where supported.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={settings.showSectionMessageCounts !== false}
                    disabled={saving}
                    onChange={(e) =>
                      void save({
                        ...settings,
                        showSectionMessageCounts: e.target.checked,
                      })
                    }
                  />
                  <span>
                    <span className="text-sm text-white block">
                      Show section message counts
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      Display how many messages each section has in the left
                      sidebar.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={Boolean(settings.sectionSidebarHidden)}
                    disabled={saving}
                    onChange={(e) =>
                      void save({
                        ...settings,
                        sectionSidebarHidden: e.target.checked,
                      })
                    }
                  />
                  <span>
                    <span className="text-sm text-white block">
                      Hide section sidebar
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      On larger screens, collapse the left section list. You can
                      also use the hide button on the sidebar. On phones, use
                      the menu button to open the section list.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {category === "user-presets" && (
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Your character presets
                  </h3>
                  <p className="text-xs text-[var(--discord-muted)] mt-1">
                    {COPY.userPresetsHelp}
                  </p>
                </div>

                {!signedIn ? (
                  <div className="rounded-lg bg-black/20 px-3 py-4 text-sm text-[var(--discord-muted)]">
                    Sign in to create and manage personal character presets.
                  </div>
                ) : (
                  <CharacterPresetsManager
                    apiBase="/api/user/character-presets"
                    avatarUploadUrl="/api/user/character-presets/avatar"
                    notePlaceholder="Private note (only you see this)"
                    emptyHint="No personal presets yet. Create one above — only you can use them in Editor Mode."
                    catalogLabel="Your presets"
                    variant="user"
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
