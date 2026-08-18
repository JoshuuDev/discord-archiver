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
 * Restore scroll. Prefer anchor message + offset; fall back to scrollTop.
 * Returns true if restore was applied.
 */
export function restoreListScroll(
  listEl: ScrollableElement,
  snapshot: ScrollSnapshot | null | undefined
): boolean {
  if (!snapshot) return false;

  if (snapshot.anchorMessageId) {
    const el = listEl.querySelector(
      `#msg-${CSS.escape(snapshot.anchorMessageId)}`
    );
    if (el) {
      const listRect = listEl.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const currentOffset = elRect.top - listRect.top;
      const delta = currentOffset - (snapshot.anchorOffset ?? 0);
      listEl.scrollTop = listEl.scrollTop + delta;
      return true;
    }
  }

  listEl.scrollTop = snapshot.scrollTop;
  return true;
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
