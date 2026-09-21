/**
 * Unit tests for search paging (cursor encoding, keyset filters, and the
 * scan-and-fill page filler). Pure — no DB.
 */
import {
  cursorAfter,
  decodeCursor,
  encodeCursor,
  fillSearchPage,
  keysetFilter,
  orderByForSort,
  usesKeysetCursor,
  SEARCH_PAGE_SIZE,
  SCAN_BATCH,
  SCAN_BUDGET,
  type FillPageResult,
  type SearchCursor,
} from "./searchPaging";

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    console.error(`    expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  assert(ok, msg);
}

/** Row shape the filler works with. */
type Row = { id: string; createdAt: Date };

/** A fake archive, newest first, one second apart. */
function archive(count: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: String(1_000_000 + (count - i)),
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, count - i)),
    });
  }
  return rows;
}

/** Scan a fake archive positioned by the cursor, the way the route does. */
function makeScan(rows: Row[], sort: "newest" | "oldest" = "newest") {
  // `rows` is built newest-first; oldest-first paging walks it backwards.
  const ordered = sort === "oldest" ? [...rows].reverse() : rows;
  return async (position: SearchCursor | null, take: number): Promise<Row[]> => {
    let start = 0;
    if (position?.kind === "skip") {
      start = position.skip;
    } else if (position?.kind === "keyset") {
      // Rows are unique, so the cursor's row can be found directly and the scan
      // resumes right after it — exactly what the SQL keyset filter does.
      const at = ordered.findIndex((r) => r.id === position.id);
      if (at < 0) return [];
      start = at + 1;
    }
    return ordered.slice(start, start + take);
  };
}

console.log("cursor encoding");

{
  const at = new Date("2026-03-04T05:06:07.008Z");
  const keyset: SearchCursor = { kind: "keyset", createdAt: at, id: "42" };
  const decoded = decodeCursor(encodeCursor(keyset), "newest");
  assert(decoded?.kind === "keyset", "keyset cursor round-trips");
  assertEqual(
    decoded?.kind === "keyset" ? decoded.createdAt.toISOString() : null,
    at.toISOString(),
    "createdAt survives the round trip"
  );
  assertEqual(decoded?.kind === "keyset" ? decoded.id : null, "42", "id survives the round trip");

  assertEqual(
    decodeCursor(encodeCursor({ kind: "skip", skip: 50 }), "reactions"),
    { kind: "skip", skip: 50 },
    "skip cursor round-trips"
  );

  // Opaque and URL-safe: it rides in a query string.
  assert(!/[+/=]/.test(encodeCursor(keyset)), "cursor is URL-safe base64url");
}

{
  assert(decodeCursor(null, "newest") === null, "no cursor → null (first page)");
  assert(decodeCursor("not-a-cursor", "newest") === null, "garbage → null → 400");
  // A cursor from the other ordering must not be honoured: silently treating it
  // as page 1 would repeat results the caller already has.
  assert(
    decodeCursor(encodeCursor({ kind: "skip", skip: 25 }), "newest") === null,
    "skip cursor rejected by a keyset sort"
  );
  assert(
    decodeCursor(
      encodeCursor({ kind: "keyset", createdAt: new Date(), id: "1" }),
      "reactions"
    ) === null,
    "keyset cursor rejected by reactions sort"
  );
  assert(
    decodeCursor(Buffer.from("k|nonsense|99", "utf8").toString("base64url"), "newest") === null,
    "unparseable date → null"
  );
  assert(
    decodeCursor(
      Buffer.from("k|2026-01-01T00:00:00.000Z|", "utf8").toString("base64url"),
      "newest"
    ) === null,
    "missing id → null"
  );
  assert(
    decodeCursor(Buffer.from("s|-5", "utf8").toString("base64url"), "reactions") === null,
    "negative skip → null"
  );
  assert(
    decodeCursor(Buffer.from("s|1.5", "utf8").toString("base64url"), "reactions") === null,
    "non-integer skip → null"
  );
}

console.log("ordering + keyset filter");

{
  assertEqual(
    orderByForSort("newest"),
    [{ createdAt: "desc" }, { id: "desc" }],
    "newest sorts desc on (createdAt, id)"
  );
  assertEqual(
    orderByForSort("oldest"),
    [{ createdAt: "asc" }, { id: "asc" }],
    "oldest is the mirror image"
  );
  assertEqual(
    orderByForSort("reactions"),
    [{ reactions: { _count: "desc" } }, { createdAt: "desc" }, { id: "desc" }],
    "reactions puts the count first, newest as the tie-break"
  );
  assert(usesKeysetCursor("newest") && usesKeysetCursor("oldest"), "time sorts page by keyset");
  assert(!usesKeysetCursor("reactions"), "an aggregate sort cannot use a keyset");
}

{
  const at = new Date("2026-01-02T03:04:05.000Z");
  assertEqual(
    keysetFilter({ kind: "keyset", createdAt: at, id: "m500" }, "newest"),
    {
      OR: [
        { createdAt: { lt: at } },
        { createdAt: at, id: { lt: "m500" } },
      ],
    },
    "newest keyset walks backwards, strictly less"
  );
  assertEqual(
    keysetFilter({ kind: "keyset", createdAt: at, id: "m500" }, "oldest"),
    {
      OR: [
        { createdAt: { gt: at } },
        { createdAt: at, id: { gt: "m500" } },
      ],
    },
    "oldest keyset walks forwards, strictly greater"
  );
}

async function main() {
  console.log("fillSearchPage");

  {
    // Every third row is dropped by the JS refinement (the character: case).
    const rows = archive(300);
    const accept = (r: Row) => Number(r.id.slice(-1)) % 3 !== 0;
    const eligible = rows.filter(accept).map((r) => r.id);

    const scan = makeScan(rows);
    const hydrate = async (accepted: Row[]) => accepted.map((r) => r.id);

    const page1 = await fillSearchPage<Row, string>({
      sort: "newest",
      cursor: null,
      scan,
      accept,
      hydrate,
    });
    assertEqual(page1.results.length, SEARCH_PAGE_SIZE, "page 1 fills to the page size");
    assert(page1.nextCursor !== null, "a filled page reports more results");
    assert(page1.scanned > SEARCH_PAGE_SIZE, "the scan looked past the rows it dropped");

    const page2 = await fillSearchPage<Row, string>({
      sort: "newest",
      cursor: page1.nextCursor,
      scan,
      accept,
      hydrate,
    });
    assertEqual(page2.results.length, SEARCH_PAGE_SIZE, "page 2 fills too");

    const seen = [...page1.results, ...page2.results];
    assertEqual(new Set(seen).size, seen.length, "no row appears on two pages");
    assertEqual(seen, eligible.slice(0, 50), "paging walks accepted rows in order — no gaps");
  }

  {
    // Whole fake archive, both directions, 25 at a time.
    const rows = archive(60);
    const hydrate = async (a: Row[]) => a.map((r) => r.id);

    const newestFirst: string[] = [];
    let cursor: SearchCursor | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const page: FillPageResult<string> = await fillSearchPage<Row, string>({
        sort: "newest",
        cursor,
        pageSize: 25,
        scan: makeScan(rows),
        accept: () => true,
        hydrate,
      });
      newestFirst.push(...page.results);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    assertEqual(newestFirst.length, 60, "newest walk returns every row exactly once");
    assertEqual(newestFirst, rows.map((r) => r.id), "newest order matches the archive order");

    const oldestFirst: string[] = [];
    cursor = null;
    for (let guard = 0; guard < 10; guard++) {
      const page: FillPageResult<string> = await fillSearchPage<Row, string>({
        sort: "oldest",
        cursor,
        pageSize: 25,
        scan: makeScan(rows, "oldest"),
        accept: () => true,
        hydrate,
      });
      oldestFirst.push(...page.results);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    assertEqual(oldestFirst, [...rows].reverse().map((r) => r.id), "oldest walk is the mirror");
  }

  {
    // The acceptance pass drops EVERYTHING (character: matched the scopes but no
    // message): the page is empty, but rows remain — so the caller must get a
    // cursor, not a "no more results".
    const rows = archive(3000);
    const page = await fillSearchPage<Row, string>({
      sort: "newest",
      cursor: null,
      scan: makeScan(rows),
      accept: () => false,
      hydrate: async (a) => a.map((r) => r.id),
    });
    assertEqual(page.results, [], "nothing accepted → empty page");
    assertEqual(page.scanned, SCAN_BUDGET, "the scan stopped at the budget");
    assert(page.nextCursor !== null, "an empty page still reports more rows, not the end");
  }

  {
    // The archive runs out mid-page.
    const page = await fillSearchPage<Row, string>({
      sort: "newest",
      cursor: null,
      scan: makeScan(archive(10)),
      accept: () => true,
      hydrate: async (a) => a.map((r) => r.id),
    });
    assertEqual(page.results.length, 10, "short final page returns what exists");
    assertEqual(page.nextCursor, null, "a short batch means the end — no cursor");
  }

  {
    // Budget smaller than a full page: the caller still gets a resumable cursor.
    const page = await fillSearchPage<Row, string>({
      sort: "newest",
      cursor: null,
      budget: 30,
      batchSize: 10,
      scan: makeScan(archive(500)),
      accept: () => true,
      hydrate: async (a) => a.map((r) => r.id),
    });
    assertEqual(page.results.length, 25, "a batch-bounded page still fills");
    assert(page.nextCursor !== null, "and stays resumable");
  }

  {
    // Reactions sort: an aggregate ordering cannot use a keyset, so the cursor
    // carries the rows examined and the next scan skips forward by that much.
    // NOTE: the skip must be ABSOLUTE — page 3 re-rendering page 2 is exactly
    // what a per-request-only count produces, so the walk below covers it.
    const rows = archive(80);
    const seenKinds: string[] = [];
    const scan = async (position: SearchCursor | null, take: number): Promise<Row[]> => {
      seenKinds.push(position?.kind ?? "none");
      const start = position?.kind === "skip" ? position.skip : 0;
      return rows.slice(start, start + take);
    };
    const hydrate = async (a: Row[]) => a.map((r) => r.id);

    const page1 = await fillSearchPage<Row, string>({
      sort: "reactions",
      cursor: null,
      scan,
      accept: () => true,
      hydrate,
    });
    assertEqual(
      page1.nextCursor,
      { kind: "skip", skip: 25 },
      "reactions cursor counts examined rows"
    );
    assertEqual(seenKinds[0], "none", "first scan starts at the top");

    const page2 = await fillSearchPage<Row, string>({
      sort: "reactions",
      cursor: page1.nextCursor,
      scan,
      accept: () => true,
      hydrate,
    });
    assertEqual(seenKinds[1], "skip", "the second scan is positioned by skip");
    assertEqual(
      page2.results.filter((id) => page1.results.includes(id)),
      [],
      "reactions pages do not overlap"
    );

    // Walk the whole fake archive: buckets must advance (25, 50, ...) and every
    // row must appear exactly once, in order.
    const walked: string[] = [...page1.results, ...page2.results];
    const buckets: number[] = [];
    let cursor: SearchCursor | null = page2.nextCursor;
    while (cursor) {
      const next: SearchCursor = cursor;
      const isSkip = next.kind === "skip";
      assert(isSkip, "reactions paging keeps issuing skip cursors");
      if (!isSkip) break;
      buckets.push(next.skip);
      const page: FillPageResult<string> = await fillSearchPage<Row, string>({
        sort: "reactions",
        cursor,
        scan,
        accept: () => true,
        hydrate,
      });
      walked.push(...page.results);
      cursor = page.nextCursor;
    }
    assertEqual(buckets, [50, 75], "each page resumes after the rows already paged past");
    assertEqual(walked.length, 80, "the reactions walk returns every row once");
    assertEqual(new Set(walked).size, 80, "no row is returned twice");
    assertEqual(walked, rows.map((r) => r.id), "and in the archive's order");
  }

  {
    assertEqual(
      cursorAfter({ id: "m9", createdAt: new Date(0) }, "newest", 3),
      { kind: "keyset", createdAt: new Date(0), id: "m9" },
      "keyset cursor ignores the examined count"
    );
    assertEqual(
      cursorAfter({ id: "m9", createdAt: new Date(0) }, "reactions", 3),
      { kind: "skip", skip: 3 },
      "aggregate cursor is the examined count"
    );
  }

  {
    assertEqual(SEARCH_PAGE_SIZE, 25, "results page size is 25");
    assert(SCAN_BATCH < SCAN_BUDGET, "a page may examine several batches");
    assert(SCAN_BATCH % SEARCH_PAGE_SIZE === 0, "batches are whole pages");
  }

  console.log(`\nsearchPaging: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
