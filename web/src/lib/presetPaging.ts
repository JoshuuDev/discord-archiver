/**
 * Page math for character-preset catalogs (pure).
 *
 * Sorting/filtering/pinning stay with the caller (see presetSort.ts) — this only
 * windows an already-ordered list, so pinned-first ordering survives paging.
 */

export const PRESETS_PAGE_SIZE = 25;

export type PresetPage<T> = {
  items: T[];
  /** 1-based, clamped into [1, pageCount] */
  page: number;
  pageCount: number;
  total: number;
  /** 1-based index of the first item on this page (0 when empty) */
  start: number;
  /** 1-based index of the last item on this page (0 when empty) */
  end: number;
  hasPrev: boolean;
  hasNext: boolean;
};

export function paginatePresets<T>(
  items: T[],
  page: number,
  pageSize: number = PRESETS_PAGE_SIZE
): PresetPage<T> {
  const size = Math.max(1, Math.floor(pageSize) || PRESETS_PAGE_SIZE);
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const clamped = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const offset = (clamped - 1) * size;
  const slice = items.slice(offset, offset + size);
  return {
    items: slice,
    page: clamped,
    pageCount,
    total,
    start: slice.length > 0 ? offset + 1 : 0,
    end: offset + slice.length,
    hasPrev: clamped > 1,
    hasNext: clamped < pageCount,
  };
}
