import { paginatePresets, PRESETS_PAGE_SIZE } from "./presetPaging";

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
    console.error(
      `    expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
  assert(ok, msg);
}

function ids(n: number): { id: string }[] {
  return Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }));
}

console.log("presetPaging");

{
  assertEqual(PRESETS_PAGE_SIZE, 25, "page size is 25");
}

// 82 presets — the live catalog size
{
  const p = paginatePresets(ids(82), 1);
  assertEqual(p.total, 82, "82 items total");
  assertEqual(p.pageCount, 4, "82 items → 4 pages");
  assertEqual(p.page, 1, "page 1 stays page 1");
  assertEqual(p.items.length, 25, "page 1 holds 25 items");
  assertEqual(p.items[0].id, "1", "page 1 starts at the first item");
  assertEqual(p.items[24].id, "25", "page 1 ends at the 25th item");
  assertEqual([p.start, p.end], [1, 25], "page 1 range is 1–25");
  assertEqual([p.hasPrev, p.hasNext], [false, true], "page 1 nav");
}

{
  const p = paginatePresets(ids(82), 4);
  assertEqual(p.page, 4, "page 4 stays page 4");
  assertEqual(p.items.length, 7, "last page holds the remainder (7)");
  assertEqual(p.items[0].id, "76", "page 4 starts at item 76");
  assertEqual(p.items[6].id, "82", "page 4 ends at item 82");
  assertEqual([p.start, p.end], [76, 82], "page 4 range is 76–82");
  assertEqual([p.hasPrev, p.hasNext], [true, false], "page 4 nav");
}

{
  const p = paginatePresets(ids(82), 2);
  assertEqual([p.start, p.end], [26, 50], "page 2 range is 26–50");
  assertEqual(p.items[0].id, "26", "page 2 starts at item 26");
}

// Out-of-range pages clamp instead of rendering empty
{
  assertEqual(paginatePresets(ids(82), 0).page, 1, "page 0 clamps to 1");
  assertEqual(paginatePresets(ids(82), -3).page, 1, "negative page clamps to 1");
  assertEqual(paginatePresets(ids(82), NaN).page, 1, "NaN page clamps to 1");
  const high = paginatePresets(ids(82), 99);
  assertEqual(high.page, 4, "page 99 clamps to the last page");
  assertEqual(high.items.length, 7, "clamped page has rows, not empty");
}

// Exact multiples and the first page boundary
{
  const exact = paginatePresets(ids(25), 1);
  assertEqual(exact.pageCount, 1, "25 items → one page");
  assertEqual([exact.hasPrev, exact.hasNext], [false, false], "no nav needed");
  assertEqual(paginatePresets(ids(26), 1).pageCount, 2, "26 items → two pages");
  assertEqual(paginatePresets(ids(50), 2).items.length, 25, "50 → page 2 is full");
  assertEqual(paginatePresets(ids(51), 3).start, 51, "51 → page 3 holds one row");
  assertEqual(paginatePresets(ids(51), 3).end, 51, "51 → page 3 ends at 51");
}

// Empty list still reports one (empty) page so controls stay hidden
{
  const p = paginatePresets([] as { id: string }[], 1);
  assertEqual([p.total, p.pageCount, p.page], [0, 1, 1], "empty list");
  assertEqual([p.start, p.end, p.items.length], [0, 0, 0], "empty range");
  assertEqual([p.hasPrev, p.hasNext], [false, false], "empty nav");
}

// Custom page size
{
  const p = paginatePresets(ids(82), 3, 10);
  assertEqual(p.pageCount, 9, "82 items at 10/page → 9 pages");
  assertEqual(p.items[0].id, "21", "page 3 at 10/page starts at 21");
  assertEqual(paginatePresets(ids(82), 1, 0).items.length, 25, "bad size falls back");
}

console.log(`\npresetPaging: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
