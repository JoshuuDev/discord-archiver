/** Shared user preference shape (guest localStorage + signed-in DB). */

export const SETTINGS_STORAGE_KEY = "archiver.settings";

export interface UserSettings {
  /** Compact message timestamps */
  compactTimestamps?: boolean;
  /** Show coachmark completed */
  editorCoachmarkDone?: boolean;
  /** Free-form future keys */
  [key: string]: unknown;
}

export const DEFAULT_SETTINGS: UserSettings = {
  compactTimestamps: false,
  editorCoachmarkDone: false,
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
