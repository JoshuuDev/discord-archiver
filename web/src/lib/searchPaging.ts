/**
 * Paging for archive search results.
 *
 * Two cursor flavours, because two kinds of ordering exist:
 *
 * - `newest` / `oldest` walk the archive's `(createdAt, id)` order, so a page
 *   resumes from the last row EXAMINED (keyset paging — no offsets, so deep
 *   pages cost the same as the first).
 * - `reactions` orders by a computed aggregate (reaction count), which cannot
 *   be expressed as a keyset tuple; its cursor carries the number of rows
 *   examined so far and paging uses `skip`.
 *
 * Both go through `fillSearchPage`, so the JS refinement pass (character-preset
 * precedence can drop a SQL match) can never shift a page boundary: the cursor
 * always points at the last row examined, never the last row returned.
 */
import type { Prisma } from "@prisma/client";
import type { SearchSort } from "./searchQuery";

/** How many results one page shows. */
export const SEARCH_PAGE_SIZE = 25;
/** Rows one scan batch pulls (the natural cursor stride). */
export const SCAN_BATCH = 200;
/** Hard cap on rows one request may examine — bounds a pathological page. */
export const SCAN_BUDGET = 2000;

export type KeysetCursor = { kind: "keyset"; createdAt: Date; id: string };
export type SkipCursor = { kind: "skip"; skip: number };
export type SearchCursor = KeysetCursor | SkipCursor;

/** Rows a single page of results may look at when sorting by reactions. */
export function usesKeysetCursor(sort: SearchSort): boolean {
  return sort !== "reactions";
}

export function encodeCursor(cursor: SearchCursor): string {
  const text =
    cursor.kind === "keyset"
      ? `k|${cursor.createdAt.toISOString()}|${cursor.id}`
      : `s|${cursor.skip}`;
  return Buffer.from(text, "utf8").toString("base64url");
}

/**
 * Decode a cursor for a given sort. Total by design: anything malformed (or a
 * cursor from a different sort) returns null so the route can answer 400 — a
 * silent fallback to page 1 would silently repeat results.
 */
export function decodeCursor(
  raw: string | null | undefined,
  sort: SearchSort
): SearchCursor | null {
  if (!raw) return null;
  let text: string;
  try {
    text = Buffer.from(raw, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (usesKeysetCursor(sort)) {
    if (!text.startsWith("k|")) return null;
    const rest = text.slice(2);
    const at = rest.lastIndexOf("|");
    if (at <= 0) return null;
    const createdAt = new Date(rest.slice(0, at));
    const id = rest.slice(at + 1);
    if (Number.isNaN(createdAt.getTime()) || !id) return null;
    return { kind: "keyset", createdAt, id };
  }
  if (!text.startsWith("s|")) return null;
  const skip = Number(text.slice(2));
  if (!Number.isInteger(skip) || skip < 0) return null;
  return { kind: "skip", skip };
}

/** The cursor that resumes scanning after `row`. */
export function cursorAfter(
  row: { id: string; createdAt: Date },
  sort: SearchSort,
  rowsExamined: number
): SearchCursor {
  return usesKeysetCursor(sort)
    ? { kind: "keyset", createdAt: row.createdAt, id: row.id }
    : { kind: "skip", skip: rowsExamined };
}

/** SQL ordering for a sort. Ties break on id so the order is deterministic. */
export function orderByForSort(
  sort: SearchSort
): Prisma.MessageOrderByWithRelationInput[] {
  if (sort === "reactions") {
    return [
      { reactions: { _count: "desc" } },
      { createdAt: "desc" },
      { id: "desc" },
    ];
  }
  const dir: Prisma.SortOrder = sort === "oldest" ? "asc" : "desc";
  return [{ createdAt: dir }, { id: dir }];
}

/**
 * Rows strictly after `cursor` in `sort` order. The two branches are both
 * required: the tuple comparison must break ties on id or rows sharing a
 * timestamp are skipped (mirrors lib/messagePaging.ts:beforeAnchorFilter).
 */
export function keysetFilter(
  cursor: KeysetCursor,
  sort: SearchSort
): Prisma.MessageWhereInput {
  return sort === "oldest"
    ? {
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: cursor.id } },
        ],
      }
    : {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      };
}

export type FillPageResult<TOut> = {
  results: TOut[];
  /** Position to resume from; null = there is nothing after this page. */
  nextCursor: SearchCursor | null;
  /** Rows examined (not returned). */
  scanned: number;
};

export async function fillSearchPage<
  TRow extends { id: string; createdAt: Date },
  TOut,
>(opts: {
  sort: SearchSort;
  cursor: SearchCursor | null;
  /** Rows that belong on one page — always the requested `limit`. */
  pageSize?: number;
  batchSize?: number;
  budget?: number;
  /** One ordered batch, positioned where `position` points. */
  scan: (position: SearchCursor | null, take: number) => Promise<TRow[]>;
  /** JS refinement: true = this row belongs on the page. */
  accept: (row: TRow) => boolean;
  /** Turn the accepted rows into response rows, keeping their order. */
  hydrate: (rows: TRow[]) => Promise<TOut[]>;
}): Promise<FillPageResult<TOut>> {
  const pageSize = Math.max(1, opts.pageSize ?? SEARCH_PAGE_SIZE);
  const batchSize = Math.max(1, opts.batchSize ?? SCAN_BATCH);
  const budget = Math.max(1, opts.budget ?? SCAN_BUDGET);
  /**
   * A skip cursor is absolute: it counts every row of the whole result set that
   * has already been passed, so rows examined in THIS request are added to it.
   * (Counting only this request's rows makes page 3 repeat page 2.)
   */
  const baseSkip = opts.cursor?.kind === "skip" ? opts.cursor.skip : 0;

  const accepted: TRow[] = [];
  let position = opts.cursor;
  let scanned = 0;
  let lastExamined: TRow | null = null;
  let exhausted = false;

  while (accepted.length < pageSize && scanned < budget) {
    const take = Math.min(batchSize, budget - scanned);
    const rows = await opts.scan(position, take);
    if (rows.length === 0) {
      exhausted = true;
      break;
    }

    for (const row of rows) {
      scanned += 1;
      lastExamined = row;
      if (opts.accept(row)) {
        accepted.push(row);
        // The row that fills the page IS the last row examined: the next page
        // must start after it, not after the batch.
        if (accepted.length === pageSize) break;
      }
    }
    if (accepted.length === pageSize) break;

    position = cursorAfter(rows[rows.length - 1], opts.sort, baseSkip + scanned);
    // A short batch means the archive ran out, not that the budget did.
    if (rows.length < take) {
      exhausted = true;
      break;
    }
  }

  const nextCursor =
    exhausted || !lastExamined
      ? null
      : cursorAfter(lastExamined, opts.sort, baseSkip + scanned);

  return {
    results: await opts.hydrate(accepted),
    nextCursor,
    scanned,
  };
}
