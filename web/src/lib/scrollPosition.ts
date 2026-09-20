import { z } from "zod";

/**
 * Snapshot / restore helpers for message-list scroll position across
 * editor enter/exit and edit completion reloads.
 */

export const MESSAGE_SCROLL_KEY_PREFIX = "archiver.messageScroll.";

export type ScrollSnapshot = {
  /** Absolute scrollTop of the list container */
  scrollTop: number;
  /** Optional anchor message id near the viewport top */
  anchorMessageId?: string | null;
  /** Offset of anchor from container top when snapshot was taken */
  anchorOffset?: number;
};

/** Validated shape of a snapshot persisted in sessionStorage. */
const scrollSnapshotSchema = z.object({
  scrollTop: z.number(),
  anchorMessageId: z.string().nullable().optional(),
  anchorOffset: z.number().optional(),
});

/** A child element the scroll helpers read (id + bounding rect only). */
export interface ScrollableElementChild {
  id?: string;
  getBoundingClientRect(): { top: number; bottom: number };
}

/** The minimal element surface the scroll helpers actually use. */
export interface ScrollableElement {
  scrollTop: number;
  /** false once React has detached the node; absent/unknown counts as connected. */
  isConnected?: boolean;
  getBoundingClientRect(): { top: number; bottom: number };
  querySelectorAll(selectors: string): Iterable<ScrollableElementChild>;
  querySelector(selectors: string): ScrollableElementChild | null;
}

export function scrollStorageKey(sectionId: string, mode: "read" | "edit"): string {
  return `${MESSAGE_SCROLL_KEY_PREFIX}${mode}.${sectionId}`;
}

export function saveScrollSnapshot(
  sectionId: string,
  mode: "read" | "edit",
  snapshot: ScrollSnapshot
): void {
  if (!("sessionStorage" in globalThis)) return;
  try {
    sessionStorage.setItem(
      scrollStorageKey(sectionId, mode),
      JSON.stringify(snapshot)
    );
  } catch {
    /* ignore */
  }
}

export function loadScrollSnapshot(
  sectionId: string,
  mode: "read" | "edit"
): ScrollSnapshot | null {
  if (!("sessionStorage" in globalThis)) return null;
  try {
    const raw = sessionStorage.getItem(scrollStorageKey(sectionId, mode));
    if (!raw) return null;
    const parsed = scrollSnapshotSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export function clearScrollSnapshot(
  sectionId: string,
  mode: "read" | "edit"
): void {
  if (!("sessionStorage" in globalThis)) return;
  try {
    sessionStorage.removeItem(scrollStorageKey(sectionId, mode));
  } catch {
    /* ignore */
  }
}

/**
 * Capture scroll state from a scrollable list element.
 * Prefers an anchor message currently near the top of the viewport.
 */
export function captureListScroll(
  listEl: ScrollableElement,
  messageIdFromEl?: (el: ScrollableElementChild) => string | null
): ScrollSnapshot {
  const scrollTop = listEl.scrollTop;
  const listRect = listEl.getBoundingClientRect();
  const nodes = listEl.querySelectorAll("[id^='msg-']");
  let anchorMessageId: string | null = null;
  let anchorOffset = 0;

  for (const node of Array.from(nodes)) {
    const rect = node.getBoundingClientRect();
    // first message whose bottom is below the list top
    if (rect.bottom >= listRect.top + 4) {
      anchorMessageId = messageIdFromEl
        ? messageIdFromEl(node)
        : (node.id || "").replace(/^msg-/, "") || null;
      anchorOffset = rect.top - listRect.top;
      break;
    }
  }

  return { scrollTop, anchorMessageId, anchorOffset };
}

/**
 * A detached element has no layout: its scrollTop reads 0 and its message rows
 * are already gone, so capturing it would persist "top of page" over the real
 * position. Unknown connectivity is treated as capturable so element mocks and
 * non-DOM callers keep working.
 */
export function isCapturableListScroll(
  el: ScrollableElement | null | undefined
): boolean {
  if (!el) return false;
  return el.isConnected !== false;
}

/**
 * Which path a restore took: the anchor message it scrolled to, the absolute
 * offset it applied, a position the list was too short to reach, or nothing at
 * all (no snapshot, or the anchor message is not in the loaded page).
 */
export type RestoreOutcome = "anchor" | "offset" | "clamped" | "none";

/**
 * Restore scroll. Prefer anchor message + offset; fall back to the absolute
 * scrollTop for snapshots without an anchor. A snapshot whose anchor is not in
 * the DOM returns "none" (there is nothing to scroll to yet), and one the list
 * cannot reach returns "clamped" — both let the caller load more instead of
 * silently landing the reader short of where they left off.
 */
export function restoreListScroll(
  listEl: ScrollableElement | null | undefined,
  snapshot: ScrollSnapshot | null | undefined
): RestoreOutcome {
  if (!listEl || !snapshot) return "none";

  if (snapshot.anchorMessageId) {
    const el = listEl.querySelector(
      `#msg-${CSS.escape(snapshot.anchorMessageId)}`
    );
    if (!el) return "none";
    const listRect = listEl.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const currentOffset = elRect.top - listRect.top;
    const delta = currentOffset - (snapshot.anchorOffset ?? 0);
    const target = listEl.scrollTop + delta;
    listEl.scrollTop = target;
    // The browser clamps scrollTop to the scrollable range: if it could not
    // honour the request, the list is shorter than this position needs.
    return Math.abs(listEl.scrollTop - target) <= 1 ? "anchor" : "clamped";
  }

  listEl.scrollTop = snapshot.scrollTop;
  return "offset";
}

/** Cross-mode key used when entering/exiting editor so position is shared. */
export function sharedSectionScrollKey(sectionId: string): string {
  return `${MESSAGE_SCROLL_KEY_PREFIX}shared.${sectionId}`;
}

export function saveSharedSectionScroll(
  sectionId: string,
  snapshot: ScrollSnapshot
): void {
  if (!("sessionStorage" in globalThis)) return;
  try {
    sessionStorage.setItem(
      sharedSectionScrollKey(sectionId),
      JSON.stringify(snapshot)
    );
  } catch {
    /* ignore */
  }
}

export function loadSharedSectionScroll(
  sectionId: string
): ScrollSnapshot | null {
  if (!("sessionStorage" in globalThis)) return null;
  try {
    const raw = sessionStorage.getItem(sharedSectionScrollKey(sectionId));
    if (!raw) return null;
    const parsed = scrollSnapshotSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * Forget a section's remembered position. Called when the reader picks a
 * section from the sidebar: that navigation means "start this session from the
 * beginning", so the arriving reader finds no snapshot to restore and lands at
 * the top instead of where this session was last read.
 */
export function clearSharedSectionScroll(sectionId: string): void {
  if (!("sessionStorage" in globalThis)) return;
  try {
    sessionStorage.removeItem(sharedSectionScrollKey(sectionId));
  } catch {
    /* ignore */
  }
}
