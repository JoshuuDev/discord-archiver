"use client";
import Link from "next/link";
import { withBasePath } from "@/lib/basePath";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { COPY } from "@/lib/copy";
import { OPERATOR_NAME } from "@/lib/legal";
import {
  LAYOUT_OPTIONS,
  MESSAGE_TEXT_SIZE_OPTIONS,
  THEME_OPTIONS,
  mergeSettings,
  parseSettings,
  persistSettings,
  readLocalSettings,
  type UserSettings,
} from "@/lib/settings";
import { CharacterPresetsManager } from "./CharacterPresetsManager";
import { useToast } from "./Toast";
import { cn } from "@/lib/utils";

type Category = "general" | "appearance" | "user-presets" | "about";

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
        const res = await fetch(withBasePath("/api/settings"));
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
    { id: "appearance", label: "Theme & Layout" },
    { id: "user-presets", label: "User Character Presets" },
    { id: "about", label: "About the Archive" },
  ];

  const isMobileViewport =
    globalThis.window !== undefined &&
    window.matchMedia("(max-width: 767px)").matches;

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
          <h2 id="settings-title" className="text-lg font-semibold text-heading">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[var(--discord-muted)] hover:text-heading text-sm min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center chrome-focus rounded-md"
          >
            Close
          </button>
        </div>

        <div className="flex flex-col md:flex-row flex-1 min-h-0">
          {/* Categories: horizontal tabs on mobile, side nav on desktop */}
          <nav
            className="flex-shrink-0 border-b md:border-b-0 md:border-r border-black/20 bg-[var(--discord-channel)]/40 p-2 md:w-52 overflow-x-auto md:overflow-y-auto flex md:flex-col gap-1"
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
                    ? "bg-[var(--discord-accent)]/25 text-heading font-medium"
                    : "text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-heading"
                )}
              >
                {c.label}
              </button>
            ))}

            {/* Footer links: pinned below the categories on desktop, trailing
                the tab strip on mobile */}
            <div className="md:mt-auto flex md:flex-col gap-1 md:gap-0.5 border-l md:border-l-0 border-t-0 md:border-t border-black/20 pl-1 md:pl-0 md:pt-2">
              <Link
                href="/terms"
                data-track="setting-link:terms"
                className="text-left text-sm px-3 py-2.5 md:py-2 rounded-md transition-colors whitespace-nowrap flex-shrink-0 min-h-11 md:min-h-0 chrome-focus text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-heading"
              >
                Terms of Service
              </Link>
              <Link
                href="/privacy"
                data-track="setting-link:privacy"
                className="text-left text-sm px-3 py-2.5 md:py-2 rounded-md transition-colors whitespace-nowrap flex-shrink-0 min-h-11 md:min-h-0 chrome-focus text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-heading"
              >
                Privacy Policy
              </Link>
              <Link
                href="/contact"
                data-track="setting-link:contact"
                className="text-left text-sm px-3 py-2.5 md:py-2 rounded-md transition-colors whitespace-nowrap flex-shrink-0 min-h-11 md:min-h-0 chrome-focus text-[var(--discord-muted)] hover:bg-[var(--discord-hover)] hover:text-heading"
              >
                Contact
              </Link>
            </div>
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
                    <span className="text-sm text-heading block">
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
                    <span className="text-sm text-heading block">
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
                    <span className="text-sm text-heading block">
                      Hide section sidebar
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      On larger screens, collapse the left section list. You can
                      also use the hide button on the sidebar. On phones, use
                      the menu button to open the section list.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={Boolean(settings.showCodeLanguageLabels)}
                    disabled={saving}
                    onChange={(e) =>
                      void save({
                        ...settings,
                        showCodeLanguageLabels: e.target.checked,
                      })
                    }
                  />
                  <span>
                    <span className="text-sm text-heading block">
                      Show code block language labels
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      Display the language tag (e.g. js, python) above fenced
                      code blocks, as in the previous archive chrome.
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={Boolean(settings.developerOptions)}
                    disabled={saving}
                    onChange={(e) =>
                      void save({
                        ...settings,
                        developerOptions: e.target.checked,
                      })
                    }
                  />
                  <span>
                    <span className="text-sm text-heading block">
                      Developer options
                    </span>
                    <span className="text-xs text-[var(--discord-muted)]">
                      Show advanced message menu actions: go to message on
                      Discord, copy Discord link / message ID, and copy profile
                      image, image link, and user ID. Off by default.
                    </span>
                  </span>
                </label>
              </div>
            )}

            {category === "appearance" && (
              <div className="space-y-6 max-w-lg">
                <div>
                  <h3 className="text-sm font-semibold text-heading mb-2">
                    Color theme
                  </h3>
                  <div className="space-y-2">
                    {THEME_OPTIONS.map((t) => (
                      <label
                        key={t.id}
                        data-track={`setting-theme:${t.id}`}
                        className={cn(
                          "flex items-start gap-3 cursor-pointer rounded-lg border px-3 py-2.5",
                          (settings.theme || "default") === t.id
                            ? "border-[var(--discord-accent)] bg-[var(--discord-accent)]/10"
                            : "border-black/20 hover:bg-[var(--discord-hover)]"
                        )}
                      >
                        <input
                          type="radio"
                          name="theme"
                          className="mt-1"
                          checked={(settings.theme || "default") === t.id}
                          disabled={saving}
                          onChange={() =>
                            void save({
                              ...settings,
                              theme: t.id,
                            })
                          }
                        />
                        <span>
                          <span className="text-sm text-heading block">
                            {t.label}
                          </span>
                          <span className="text-xs text-[var(--discord-muted)]">
                            {t.description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-heading mb-2">
                    Archive layout
                  </h3>
                  <p className="text-xs text-[var(--discord-muted)] mb-2">
                    Wide and Journal stay desktop-only. Compact works on phones.
                  </p>
                  <div className="space-y-2">
                    {LAYOUT_OPTIONS.map((l) => {
                      const blocked = l.desktopOnly && isMobileViewport;
                      return (
                        <label
                          key={l.id}
                          className={cn(
                            "flex items-start gap-3 rounded-lg border px-3 py-2.5",
                            blocked
                              ? "opacity-50 cursor-not-allowed border-black/10"
                              : "cursor-pointer",
                            (settings.layout || "default") === l.id
                              ? "border-[var(--discord-accent)] bg-[var(--discord-accent)]/10"
                              : "border-black/20 hover:bg-[var(--discord-hover)]"
                          )}
                        >
                          <input
                            type="radio"
                            name="layout"
                            className="mt-1"
                            checked={(settings.layout || "default") === l.id}
                            disabled={saving || blocked}
                            onChange={() =>
                              void save({
                                ...settings,
                                layout: l.id,
                              })
                            }
                          />
                          <span>
                            <span className="text-sm text-heading block">
                              {l.label}
                              {l.desktopOnly && (
                                <span className="ml-2 text-[10px] uppercase text-[var(--discord-muted)]">
                                  Desktop
                                </span>
                              )}
                            </span>
                            <span className="text-xs text-[var(--discord-muted)]">
                              {l.description}
                              {blocked
                                ? " — unavailable on this mobile viewport."
                                : ""}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-heading mb-2">
                    Message text size
                  </h3>
                  <p className="text-xs text-[var(--discord-muted)] mb-2">
                    Scales message body only. Author names and chrome stay put.
                  </p>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-[var(--discord-channel)] p-1">
                    {MESSAGE_TEXT_SIZE_OPTIONS.map((opt) => {
                      const on =
                        (settings.messageTextSize || "default") === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={saving}
                          title={opt.description}
                          onClick={() =>
                            void save({
                              ...settings,
                              messageTextSize: opt.id,
                            })
                          }
                          className={cn(
                            "rounded-md px-2 py-2 text-sm min-h-11 md:min-h-0 chrome-focus",
                            on
                              ? "bg-[var(--discord-accent)] text-white"
                              : "text-[var(--discord-text)] hover:bg-[var(--discord-hover)]"
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {category === "user-presets" && (
              <div className="space-y-3">
                <div>
                  <h3 className="text-sm font-semibold text-heading">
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
                    apiBase={withBasePath("/api/user/character-presets")}
                    avatarUploadUrl={withBasePath("/api/user/character-presets/avatar")}
                    notePlaceholder="Private note (only you see this)"
                    emptyHint="No personal presets yet. Create one above — only you can use them in Editor Mode."
                    catalogLabel="Your presets"
                    variant="user"
                  />
                )}
              </div>
            )}

            {category === "about" && (
              <div className="space-y-5 max-w-lg">
                <div>
                  <h3 className="text-sm font-semibold text-heading mb-1">
                    About the project
                  </h3>
                  <p className="text-sm leading-relaxed">
                    Discord Archiver is a read-only archive of Discord server history.
                    Messages, attachments, and media are preserved as a
                    browsable, searchable record. The original messages are
                    never rewritten — display edits made in Editor Mode are
                    layered on top of the archive.
                  </p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-heading mb-1">
                    Authors
                  </h3>
                  <p className="text-sm">{OPERATOR_NAME}</p>
                </div>

                <div>
                  <h3 className="text-sm font-semibold text-heading mb-1">
                    Project started
                  </h3>
                  <p className="text-sm">July 20, 2026</p>
                </div>

                <footer className="pt-3 border-t border-black/20 text-xs text-[var(--discord-muted)]">
                  © {new Date().getFullYear()} Discord Archiver. All rights reserved.
                </footer>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
