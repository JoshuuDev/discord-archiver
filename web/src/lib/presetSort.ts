/**
 * Character preset pin + sort resolution (pure).
 * "Recently used" / "most used" are per-user, never global totals.
 */

export type PresetSortMode = "alpha" | "most_used" | "recent";

export type SortablePreset = {
  id: string;
  name: string;
  pinned?: boolean;
  /** Per-user use count (not global) */
  userUseCount?: number;
  /** Per-user last used at (ms or Date) */
  userLastUsedAt?: number | Date | null;
  /** Scope for stable secondary sort */
  scope?: "global" | "user";
  createdAt?: number | Date | null;
};

function toMs(v: number | Date | null | undefined): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  return v.getTime();
}

/**
 * Sort presets: pinned first (stable among pins), then by mode.
 * User-scope presets still interleave by sort key unless groupByScope.
 */
export function sortPresets<T extends SortablePreset>(
  presets: T[],
  mode: PresetSortMode,
  opts?: { groupByScope?: boolean }
): T[] {
  const copy = [...presets];
  const groupByScope = opts?.groupByScope ?? false;

  copy.sort((a, b) => {
    if (groupByScope) {
      const aUser = a.scope === "user" ? 0 : 1;
      const bUser = b.scope === "user" ? 0 : 1;
      if (aUser !== bUser) return aUser - bUser;
    }

    const ap = a.pinned ? 0 : 1;
    const bp = b.pinned ? 0 : 1;
    if (ap !== bp) return ap - bp;

    if (mode === "most_used") {
      const cu = (b.userUseCount ?? 0) - (a.userUseCount ?? 0);
      if (cu !== 0) return cu;
    } else if (mode === "recent") {
      const ru = toMs(b.userLastUsedAt) - toMs(a.userLastUsedAt);
      if (ru !== 0) return ru;
    }

    // alpha (default fallback)
    const nameCmp = a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
    });
    if (nameCmp !== 0) return nameCmp;
    return a.id.localeCompare(b.id);
  });

  return copy;
}

/** Apply pin flag from a set of pinned ids (user pins) + preset.pinned (catalog). */
export function applyPinFlags<T extends { id: string; pinned?: boolean }>(
  presets: T[],
  userPinnedIds: Iterable<string>
): (T & { pinned: boolean })[] {
  const set = new Set(userPinnedIds);
  return presets.map((p) => ({
    ...p,
    pinned: Boolean(p.pinned) || set.has(p.id),
  }));
}
