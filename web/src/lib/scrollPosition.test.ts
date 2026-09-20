import {
  scrollStorageKey,
  captureListScroll,
  isCapturableListScroll,
  restoreListScroll,
  sharedSectionScrollKey,
  saveSharedSectionScroll,
  loadSharedSectionScroll,
  clearSharedSectionScroll,
  type ScrollSnapshot,
  type ScrollableElement,
} from "./scrollPosition";

let passed = 0;
let failed = 0;

// Minimal CSS.escape shim: this test runs in plain Node, with no DOM globals.
// The ids used here are plain [a-z-] so no escaping is needed.
if (!("CSS" in globalThis)) {
  (globalThis as unknown as { CSS: { escape(s: string): string } }).CSS = {
    escape: (s: string) => s,
  };
}

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

console.log("scrollPosition");

{
  const key = scrollStorageKey("sec1", "edit");
  assert(key.includes("sec1"), "storage key includes section");
  assert(key.includes("edit"), "storage key includes mode");
}

// jsdom-free pure restore math via mock element
{
  const msgs: { id: string; top: number; height: number }[] = [
    { id: "a", top: 0, height: 40 },
    { id: "b", top: 40, height: 40 },
    { id: "c", top: 80, height: 40 },
  ];
  let scrollTop = 50;
  const listEl = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100, bottom: 500, left: 0, right: 0 }),
    querySelectorAll: (sel: string) => {
      if (sel === "[id^='msg-']") {
        return msgs.map((m) => ({
          id: `msg-${m.id}`,
          getBoundingClientRect: () => ({
            top: 100 + m.top - scrollTop,
            bottom: 100 + m.top - scrollTop + m.height,
          }),
        }));
      }
      return [];
    },
    querySelector: (sel: string) => {
      const id = sel.replace(/^#msg-/, "").replace(/\\/g, "");
      // CSS.escape may leave id as-is for simple ids
      const clean = sel.match(/msg-(.+)/)?.[1]?.replace(/\\/g, "") || "";
      const m = msgs.find((x) => x.id === clean || sel.includes(x.id));
      if (!m) return null;
      return {
        getBoundingClientRect: () => ({
          top: 100 + m.top - scrollTop,
          bottom: 100 + m.top - scrollTop + m.height,
        }),
      };
    },
  };

  // Patch scrollTop property (clamps like a real overflow container)
  const MAX_SCROLL_TOP = 200;
  Object.defineProperty(listEl, "scrollTop", {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = Math.max(0, Math.min(MAX_SCROLL_TOP, v));
    },
    configurable: true,
  });

  const snap = captureListScroll(listEl);
  assert(Number.isFinite(snap.scrollTop), "capture has scrollTop");
  assert(snap.scrollTop === 50, "captured scrollTop 50");

  // Restore with scrollTop only
  const snap2: ScrollSnapshot = { scrollTop: 75 };
  const ok = restoreListScroll(listEl, snap2);
  assert(ok === "offset", "restore without anchor uses the offset path");
  assert(scrollTop === 75, "scrollTop restored to 75");

  // Anchor present in the loaded page
  const snap3: ScrollSnapshot = {
    scrollTop: 0,
    anchorMessageId: "b",
    anchorOffset: 0,
  };
  assert(restoreListScroll(listEl, snap3) === "anchor", "restore with a loaded anchor");

  // Anchor NOT in the loaded page (a position deeper than the first page):
  // report it so the caller can fetch that window instead of clamping short.
  // ("zz-9999" avoids the mock's loose `sel.includes(id)` match for a/b/c.)
  const snap4: ScrollSnapshot = {
    scrollTop: 4000,
    anchorMessageId: "zz-9999",
    anchorOffset: 4,
  };
  const before = scrollTop;
  assert(restoreListScroll(listEl, snap4) === "none", "unloaded anchor reports none");
  assert(scrollTop === before, "unloaded anchor does not move the list");

  // Loaded anchor the list is too short to reach: a real container clamps
  // scrollTop, and reporting that lets the caller retry as pages arrive
  // instead of treating a short landing as success.
  listEl.scrollTop = 75;
  const snap5: ScrollSnapshot = {
    scrollTop: 0,
    anchorMessageId: "c",
    anchorOffset: -2000,
  };
  assert(restoreListScroll(listEl, snap5) === "clamped", "unreachable anchor reports clamped");
  assert(scrollTop === MAX_SCROLL_TOP, "clamped restore stops at the scroll limit");
}

{
  // SAFETY: the snapshot is null, so restoreListScroll returns "none" before it
  // ever dereferences the (empty) list element.
  assert(restoreListScroll({} as ScrollableElement, null) === "none", "null snapshot no-op");
  assert(restoreListScroll(null, { scrollTop: 10 }) === "none", "missing element no-op");
}

{
  // A detached node reads scrollTop 0 and holds no rows, so capturing it would
  // persist "top of page" over the section's real position (React detaches the
  // container before the unmount cleanup runs).
  assert(
    isCapturableListScroll({ isConnected: false } as ScrollableElement) === false,
    "detached container is not capturable"
  );
  assert(isCapturableListScroll(null) === false, "null element is not capturable");
  assert(isCapturableListScroll(undefined) === false, "undefined element is not capturable");
  assert(
    isCapturableListScroll({ isConnected: true } as ScrollableElement) === true,
    "connected container is capturable"
  );
  assert(
    isCapturableListScroll({} as ScrollableElement) === true,
    "unknown connectivity is capturable"
  );
}

{
  // A prepend inserts a page of older messages ABOVE the loaded window, so every
  // row below moves down by its height. Re-anchoring has to raise scrollTop by
  // exactly that much: that is what keeps the reader's row still on screen while
  // older messages arrive above them (the scroll-up paging feature).
  const ROWS = 60;
  const PAGE_HEIGHT = 2000; // height of the older page landing on top
  let inserted = 0; // 0 before the prepend, PAGE_HEIGHT after
  let scrollTop = 300;
  const MAX_SCROLL_TOP = 3000;
  const rowTop = (i: number) => i * 40 + inserted;
  const rectOf = (i: number) => ({
    top: 100 + rowTop(i) - scrollTop,
    bottom: 100 + rowTop(i) - scrollTop + 40,
  });
  const listEl: ScrollableElement = {
    get scrollTop() {
      return scrollTop;
    },
    set scrollTop(v: number) {
      scrollTop = Math.max(0, Math.min(MAX_SCROLL_TOP, v));
    },
    getBoundingClientRect: () => ({ top: 100, bottom: 700 }),
    querySelectorAll: (sel: string) =>
      sel === "[id^='msg-']"
        ? Array.from({ length: ROWS }, (_, i) => ({
            id: `msg-m${i}`,
            getBoundingClientRect: () => rectOf(i),
          }))
        : [],
    querySelector: (sel: string) => {
      const i = Number(sel.replace(/^#msg-m/, ""));
      if (!Number.isFinite(i) || i < 0 || i >= ROWS) return null;
      return { getBoundingClientRect: () => rectOf(i) };
    },
  };

  const snap = captureListScroll(listEl);
  assert(snap.anchorMessageId === "m7", "capture anchors on the first visible row");
  const offsetBefore = snap.anchorOffset ?? 0;

  inserted = PAGE_HEIGHT; // the prepend
  const outcome = restoreListScroll(listEl, snap);
  assert(outcome === "anchor", "prepend correction reports an anchor restore");
  assert(
    Math.abs(scrollTop - (300 + PAGE_HEIGHT)) <= 1,
    "scrollTop rises by the height of the prepended page"
  );
  const anchorRect = listEl.querySelector("#msg-m7")?.getBoundingClientRect();
  assert(
    Boolean(anchorRect) && Math.abs(anchorRect!.top - 100 - offsetBefore) <= 1,
    "the row the reader was on did not move on screen"
  );

  // A prepend the container cannot honour (a short list whose scrollTop cannot
  // rise) must report "clamped" rather than a silent, wrong landing.
  const clampedEl: ScrollableElement = {
    ...listEl,
    get scrollTop() {
      return 0;
    },
    set scrollTop(_v: number) {},
  };
  assert(
    restoreListScroll(clampedEl, { scrollTop: 0, anchorMessageId: "m7", anchorOffset: -5000 }) ===
      "clamped",
    "an unreachable correction reports clamped"
  );
}

{
  // sessionStorage is not a Node global, so the shared-position helpers are
  // exercised against a minimal Map-backed shim (they only use get/set/remove).
  const store = new Map<string, string>();
  const shim = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  (globalThis as unknown as { sessionStorage: typeof shim }).sessionStorage = shim;

  assert(
    sharedSectionScrollKey("secA") !== sharedSectionScrollKey("secB"),
    "each section has its own shared key"
  );

  saveSharedSectionScroll("secA", {
    scrollTop: 4200,
    anchorMessageId: "m900",
    anchorOffset: -12,
  });
  saveSharedSectionScroll("secB", { scrollTop: 80 });
  assert(loadSharedSectionScroll("secA")?.anchorMessageId === "m900", "saved position reads back");
  assert(loadSharedSectionScroll("secA")?.scrollTop === 4200, "saved offset reads back");

  // Picking a section from the sidebar opens it at the top, so its snapshot is
  // dropped — and only that section's.
  clearSharedSectionScroll("secA");
  assert(loadSharedSectionScroll("secA") === null, "cleared section has no position");
  assert(loadSharedSectionScroll("secB")?.scrollTop === 80, "other sections keep theirs");

  // Junk in the key must not throw a restore into the reader.
  shim.setItem(sharedSectionScrollKey("junk"), "{not json");
  assert(loadSharedSectionScroll("junk") === null, "unparseable snapshot is ignored");
  clearSharedSectionScroll("junk");
  assert(loadSharedSectionScroll("junk") === null, "clearing junk is harmless");
}

console.log(`\nscrollPosition: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
