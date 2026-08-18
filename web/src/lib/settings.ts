import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { withBasePath } from "@/lib/basePath";
/** Shared user preference shape (guest localStorage + signed-in DB). */

export const SETTINGS_STORAGE_KEY = "archiver.settings";
export const SETTINGS_CHANGED_EVENT = "archiver:settings-changed";

export type ThemeId = "default" | "light" | "oled";
export type LayoutId = "default" | "compact" | "wide" | "journal";
export type MessageTextSize = "small" | "default" | "large";
export type PresetSortModeSetting = "alpha" | "most_used" | "recent";

export interface UserSettings {
  /** Compact message timestamps */
  compactTimestamps?: boolean;
  /** Show coachmark completed */
  editorCoachmarkDone?: boolean;
  /** Show message counts next to section names in the left sidebar */
  showSectionMessageCounts?: boolean;
  /** Hide the left section list sidebar */
  sectionSidebarHidden?: boolean;
  /** Show language labels on fenced code blocks (prior Discord chrome behavior) */
  showCodeLanguageLabels?: boolean;
  /**
   * Developer options: Discord message/profile copy actions in context menus
   * (go to Discord, copy link/IDs, copy profile image). Off by default.
   */
  developerOptions?: boolean;
  /** Color theme */
  theme?: ThemeId;
  /**
   * Archive UI layout. Compact works on phones; wide and journal
   * stay desktop-only.
   */
  layout?: LayoutId;
  /** Message body size only (not chrome). */
  messageTextSize?: MessageTextSize;
  /** How to sort character presets in selectors */
  presetSort?: PresetSortModeSetting;
}

export const DEFAULT_SETTINGS: UserSettings = {
  compactTimestamps: false,
  editorCoachmarkDone: false,
  showSectionMessageCounts: true,
  sectionSidebarHidden: false,
  showCodeLanguageLabels: false,
  developerOptions: false,
  theme: "default",
  layout: "default",
  messageTextSize: "default",
  presetSort: "alpha",
};

export const THEME_OPTIONS: { id: ThemeId; label: string; description: string }[] = [
  { id: "default", label: "Default (Discord)", description: "Classic dark Discord-like chrome." },
  { id: "light", label: "Light", description: "Light backgrounds for bright environments." },
  { id: "oled", label: "OLED (Dark Contrast)", description: "True black backgrounds and high contrast." },
];

export const LAYOUT_OPTIONS: {
  id: LayoutId;
  label: string;
  description: string;
  desktopOnly: boolean;
}[] = [
  {
    id: "default",
    label: "Default",
    description: "Discord-style message stream with sidebar.",
    desktopOnly: false,
  },
  {
    id: "compact",
    label: "Compact",
    description: "Denser messages, tighter gaps, narrower avatars. Works on phones.",
    desktopOnly: false,
  },
  {
    id: "wide",
    label: "Wide reading",
    description: "Centered wider column with more horizontal padding.",
    desktopOnly: true,
  },
  {
    id: "journal",
    label: "Journal",
    description: "Card-like messages with clearer section breaks.",
    desktopOnly: true,
  },
];

export const MESSAGE_TEXT_SIZE_OPTIONS = [
  {
    id: "small" as const,
    label: "Small",
    description: "13px. Packs more of the scene on screen.",
  },
  {
    id: "default" as const,
    label: "Default",
    description: "15px. Matches Discord.",
  },
  {
    id: "large" as const,
    label: "Large",
    description: "18px. Easier on long sessions.",
  },
] as const;

const userSettingsSchema = z
  .object({
    compactTimestamps: z.boolean().optional(),
    editorCoachmarkDone: z.boolean().optional(),
    showSectionMessageCounts: z.boolean().optional(),
    sectionSidebarHidden: z.boolean().optional(),
    showCodeLanguageLabels: z.boolean().optional(),
    developerOptions: z.boolean().optional(),
    theme: z.enum(["default", "light", "oled"]).optional(),
    layout: z.enum(["default", "compact", "wide", "journal"]).optional(),
    messageTextSize: z.enum(["small", "default", "large"]).optional(),
    presetSort: z.enum(["alpha", "most_used", "recent"]).optional(),
  })
  .passthrough();

export function parseSettings(raw: Prisma.JsonValue | undefined): UserSettings {
  const parsed = userSettingsSchema.safeParse(raw);
  if (!parsed.success) return { ...DEFAULT_SETTINGS };
  return { ...DEFAULT_SETTINGS, ...parsed.data };
}

/** True in the browser (a `window` global exists); false during SSR. */
function isBrowser(): boolean {
  return globalThis.window !== undefined;
}

export function readLocalSettings(): UserSettings {
  if (!isBrowser()) return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return parseSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeLocalSettings(settings: UserSettings): void {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota / private mode
  }
}

/** Merge: `override` wins for defined keys. */
export function mergeSettings(
  base: UserSettings,
  override: UserSettings
): UserSettings {
  return { ...base, ...override };
}

/** Notify client listeners (ReaderShell, etc.) that prefs changed. */
export function broadcastSettingsChanged(settings: UserSettings): void {
  if (!isBrowser()) return;
  window.dispatchEvent(
    new CustomEvent(SETTINGS_CHANGED_EVENT, { detail: settings })
  );
}

/**
 * Persist settings locally, broadcast, and optionally sync to the server.
 * Returns whether cloud sync succeeded (true if not signed in / no sync attempted).
 */
export async function persistSettings(
  next: UserSettings,
  opts?: { syncRemote?: boolean }
): Promise<{ ok: boolean; remoteOk: boolean }> {
  writeLocalSettings(next);
  broadcastSettingsChanged(next);

  if (!opts?.syncRemote) {
    return { ok: true, remoteOk: true };
  }

  try {
    const res = await fetch(withBasePath("/api/settings"), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: next }),
    });
    if (!res.ok) return { ok: true, remoteOk: false };
    return { ok: true, remoteOk: true };
  } catch {
    return { ok: true, remoteOk: false };
  }
}
