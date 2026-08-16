import {
  scrollStorageKey,
  captureListScroll,
  restoreListScroll,
  type ScrollSnapshot,
  type ScrollableElement,
} from "./scrollPosition";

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

  // Patch scrollTop property
  Object.defineProperty(listEl, "scrollTop", {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = v;
    },
    configurable: true,
  });

  const snap = captureListScroll(listEl);
  assert(Number.isFinite(snap.scrollTop), "capture has scrollTop");
  assert(snap.scrollTop === 50, "captured scrollTop 50");

  // Restore with scrollTop only
  const snap2: ScrollSnapshot = { scrollTop: 75 };
  const ok = restoreListScroll(listEl, snap2);
  assert(ok, "restore applied");
  assert(scrollTop === 75, "scrollTop restored to 75");
}

{
  // SAFETY: the snapshot is null, so restoreListScroll returns false before it
  // ever dereferences the (empty) list element.
  assert(restoreListScroll({} as ScrollableElement, null) === false, "null snapshot no-op");
}

console.log(`\nscrollPosition: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
