import {
  beforeAnchorFilter,
  mergeOlderMessages,
  canLoadOlder,
  canLoadMore,
  mayReplaceMountedList,
  shouldLoadOlder,
  OLDER_PAGE_SIZE,
  OLDER_TRIGGER_PX,
  PRE_ANCHOR_MESSAGES,
} from "./messagePaging";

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

console.log("messagePaging");

{
  const f = beforeAnchorFilter({ id: "m500", createdAt: "2026-01-02T03:04:05.000Z" });
  assert(Array.isArray(f.OR) && f.OR.length === 2, "before-anchor filter has two tuple branches");
  assert(
    JSON.stringify(f.OR[0]) ===
      JSON.stringify({ createdAt: { lt: "2026-01-02T03:04:05.000Z" } }),
    "earlier timestamps come first"
  );
  assert(
    JSON.stringify(f.OR[1]) ===
      JSON.stringify({ createdAt: "2026-01-02T03:04:05.000Z", id: { lt: "m500" } }),
    "same-timestamp rows break the tie on id, strictly less"
  );

  // A Date anchor (what Prisma hands back) must survive unchanged.
  const d = new Date("2026-01-02T03:04:05.000Z");
  const g = beforeAnchorFilter({ id: "m1", createdAt: d });
  assert(
    JSON.stringify(g.OR[0]) === JSON.stringify({ createdAt: { lt: d } }),
    "Date anchor is passed through"
  );
}

{
  const current = [{ id: "c" }, { id: "d" }];
  assert(
    mergeOlderMessages([{ id: "a" }, { id: "b" }], current).map((m) => m.id).join(",") ===
      "a,b,c,d",
    "older page is prepended in order"
  );
  assert(
    mergeOlderMessages([{ id: "b" }], current).map((m) => m.id).join(",") === "b,c,d",
    "an already-loaded id is dropped"
  );
  assert(
    mergeOlderMessages([], current).map((m) => m.id).join(",") === "c,d",
    "empty page is a no-op"
  );
  assert(current.map((m) => m.id).join(",") === "c,d", "input list is not mutated");
}

{
  const base = {
    hasMoreBefore: true,
    loadingOlder: false,
    restorePending: false,
    scrollReady: true,
    previousId: "m500",
  };
  assert(canLoadOlder(base) === true, "loads when there is more and nothing is in flight");
  assert(canLoadOlder({ ...base, hasMoreBefore: false }) === false, "stops at the session start");
  assert(canLoadOlder({ ...base, loadingOlder: true }) === false, "one fetch at a time");
  assert(canLoadOlder({ ...base, restorePending: true }) === false, "a pending restore wins");
  assert(
    canLoadOlder({ ...base, scrollReady: false }) === false,
    "no load while the position is unsettled"
  );
  assert(canLoadOlder({ ...base, previousId: null }) === false, "no cursor to page from");
}

{
  // Level-triggered trigger: same answer however often it is asked, so a load
  // refused while a gate was shut fires as soon as the gate opens.
  assert(shouldLoadOlder({ scrollTop: 0 }) === true, "top of the window triggers");
  assert(shouldLoadOlder({ scrollTop: 599 }) === true, "just inside the band triggers");
  assert(shouldLoadOlder({ scrollTop: 600 }) === true, "the threshold itself triggers");
  assert(shouldLoadOlder({ scrollTop: 601 }) === false, "just outside the band does not");
  assert(shouldLoadOlder({ scrollTop: 12_000 }) === false, "mid-list does not");
  assert(
    shouldLoadOlder({ scrollTop: -8 }) === true,
    "negative scrollTop (overscroll) triggers"
  );
  assert(shouldLoadOlder({ scrollTop: 900, triggerPx: 1000 }) === true, "threshold is tunable");
  assert(shouldLoadOlder({ scrollTop: 900, triggerPx: 500 }) === false, "tunable both ways");
  assert(OLDER_TRIGGER_PX === 600, "the default distance matches the old 600px rootMargin");
  // Asking twice in a row must not change the answer (no edge state to lose).
  assert(
    shouldLoadOlder({ scrollTop: 300 }) === shouldLoadOlder({ scrollTop: 300 }),
    "repeating the check is stable"
  );
}

{
  // The route caps `limit` at 100, so the older page must stay within it.
  assert(OLDER_PAGE_SIZE === 100, "older page size fits the API's limit cap");
  assert(PRE_ANCHOR_MESSAGES === 10, "ten messages of context before a jump anchor");
  assert(
    PRE_ANCHOR_MESSAGES < OLDER_PAGE_SIZE,
    "context before a hit is smaller than a full older page"
  );
}

{
  const base = {
    hasMore: true,
    nextCursor: "m50",
    loading: false,
    restorePending: false,
    scrollReady: true,
  };
  assert(canLoadMore(base) === true, "loads forward when there is more and nothing is in flight");
  assert(canLoadMore({ ...base, hasMore: false }) === false, "stops at the end of the session");
  assert(canLoadMore({ ...base, nextCursor: null }) === false, "no cursor to page from");
  assert(canLoadMore({ ...base, loading: true }) === false, "one fetch at a time");
  assert(
    canLoadMore({ ...base, restorePending: true }) === false,
    "a pending restore wins (the editor-refresh reset case)"
  );
  assert(
    canLoadMore({ ...base, scrollReady: false }) === false,
    "no load while the position is unsettled"
  );
}

{
  const page = [{ id: "a" }, { id: "b" }];
  assert(
    mayReplaceMountedList(page, "a") === true,
    "a page holding the anchor may replace the list"
  );
  assert(
    mayReplaceMountedList(page, "z") === false,
    "a page without the anchor may not: it would move the reader to the session start"
  );
  assert(mayReplaceMountedList(page, null) === true, "a fresh arrival (no anchor) replaces");
  assert(mayReplaceMountedList(page, undefined) === true, "an absent anchor replaces");
  assert(
    mayReplaceMountedList([], "a") === false,
    "an empty page never replaces an anchored reader"
  );
  assert(mayReplaceMountedList([], null) === true, "an empty page with no anchor is a plain arrival");
}

console.log(`\nmessagePaging: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
