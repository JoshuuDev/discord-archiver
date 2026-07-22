/** Shared user preference shape (guest localStorage + signed-in DB). */

export const SETTINGS_STORAGE_KEY = "archiver.settings";
export const SETTINGS_CHANGED_EVENT = "archiver:settings-changed";

export interface UserSettings {
  /** Compact message timestamps */
  compactTimestamps?: boolean;
  /** Show coachmark completed */
  editorCoachmarkDone?: boolean;
  /** Show message counts next to section names in the left sidebar */
  showSectionMessageCounts?: boolean;
  /** Hide the left section list sidebar */
  sectionSidebarHidden?: boolean;
  /** Free-form future keys */
  [key: string]: unknown;
}

export const DEFAULT_SETTINGS: UserSettings = {
  compactTimestamps: false,
  editorCoachmarkDone: false,
  showSectionMessageCounts: true,
  sectionSidebarHidden: false,
};

export function parseSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  return { ...DEFAULT_SETTINGS, ...(raw as UserSettings) };
}

export function readLocalSettings(): UserSettings {
  if (typeof window === "undefined") return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return parseSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeLocalSettings(settings: UserSettings): void {
  if (typeof window === "undefined") return;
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
  if (typeof window === "undefined") return;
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
    const res = await fetch("/api/settings", {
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
