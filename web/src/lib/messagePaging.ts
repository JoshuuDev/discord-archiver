/**
 * Backward (older-message) paging for the reader: the mirror of the forward
 * cursor in /api/sections/[id]/messages. Pure helpers only — the route adds the
 * Prisma queries, MessageList adds the scroll wiring and the prepend correction.
 */

/** How many older messages one scroll-up page pulls in. */
export const OLDER_PAGE_SIZE = 100;

/**
 * How many messages before a jumped-to anchor are fetched with it, so a search
 * hit or a restored position is not the first row on screen.
 */
export const PRE_ANCHOR_MESSAGES = 10;

/**
 * How close to the top of the loaded window the reader must be for the next
 * older page to start loading. This replaces the old IntersectionObserver
 * `rootMargin: 600px`: the sentinel lives at the container's content top, so
 * `scrollTop <= 600` is the same distance, measured on every scroll instead of
 * only on the frame the sentinel crosses the band.
 */
export const OLDER_TRIGGER_PX = 600;

/**
 * Level-triggered "the reader is close enough to the top to page back" test.
 * Deliberately edge-free: it answers the same way whenever it is asked, so a
 * load refused while a gate was shut can be retried the moment that gate opens.
 */
export function shouldLoadOlder(args: {
  scrollTop: number;
  triggerPx?: number;
}): boolean {
  const triggerPx = args.triggerPx ?? OLDER_TRIGGER_PX;
  return args.scrollTop <= triggerPx;
}

export type MessageOrderKey = { id: string; createdAt: string | Date };

/**
 * Prisma filter for the rows strictly before `anchor` in the archive's
 * (createdAt, id) ordering. Both branches are required: the tuple comparison
 * has to break ties on id, or rows sharing a timestamp are skipped.
 */
export function beforeAnchorFilter(anchor: MessageOrderKey) {
  return {
    OR: [
      { createdAt: { lt: anchor.createdAt } },
      { createdAt: anchor.createdAt, id: { lt: anchor.id } },
    ],
  };
}

/** Prepend a page of older messages, dropping any id already in the list. */
export function mergeOlderMessages<T extends { id: string }>(
  older: T[],
  current: T[]
): T[] {
  if (older.length === 0) return current;
  const seen = new Set(current.map((m) => m.id));
  return [...older.filter((m) => !seen.has(m.id)), ...current];
}

export type LoadOlderState = {
  hasMoreBefore: boolean;
  loadingOlder: boolean;
  restorePending: boolean;
  scrollReady: boolean;
  previousId?: string | null;
};

export type LoadMoreState = {
  hasMore: boolean;
  nextCursor?: string | null;
  loading: boolean;
  restorePending: boolean;
  scrollReady: boolean;
};

/**
 * Whether a scroll-down may start a fetch. The mirror of `canLoadOlder`, and it
 * is needed for the same reason: a router.refresh() replaces the list with the
 * session's first page and re-seeds the forward cursor, so without this gate the
 * bottom sentinel fires off that page-1 cursor and pages the reader through the
 * START of the session while the position restore is still in flight.
 */
export function canLoadMore(s: LoadMoreState): boolean {
  return (
    s.hasMore &&
    Boolean(s.nextCursor) &&
    !s.loading &&
    !s.restorePending &&
    s.scrollReady
  );
}

/**
 * Whether the page a server re-render just handed us may replace the mounted
 * window. The rows and their cursors are one unit: swapping them for a page that
 * does not hold the reader's anchor moves them to the top of the session and
 * re-seeds `nextCursor` to "the next 50 messages after the session's first page".
 * A page without the anchor may only change the area around it, through the
 * `?around=` restore.
 */
export function mayReplaceMountedList<T extends { id: string }>(
  incoming: readonly T[],
  anchorId: string | null | undefined
): boolean {
  if (!anchorId) return true; // fresh arrival: nothing to keep
  return incoming.some((m) => m.id === anchorId);
}

/**
 * Whether a scroll-up may start a fetch. The restore gate matters: a
 * router.refresh() from an editor save replaces the list with the session's
 * first page, and a prepend landing in that window would splice older messages
 * onto a list that is about to be replaced.
 */
export function canLoadOlder(s: LoadOlderState): boolean {
  return (
    s.hasMoreBefore &&
    !s.loadingOlder &&
    !s.restorePending &&
    s.scrollReady &&
    Boolean(s.previousId)
  );
}
