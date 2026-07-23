import { sortPresets, applyPinFlags, type SortablePreset } from "./presetSort";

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

console.log("presetSort");

const presets: SortablePreset[] = [
  {
    id: "1",
    name: "Zebra",
    userUseCount: 1,
    userLastUsedAt: Date.parse("2024-01-01"),
  },
  {
    id: "2",
    name: "Alpha",
    userUseCount: 10,
    userLastUsedAt: Date.parse("2024-06-01"),
    pinned: true,
  },
  {
    id: "3",
    name: "Middle",
    userUseCount: 5,
    userLastUsedAt: Date.parse("2024-03-01"),
  },
];

{
  const sorted = sortPresets(presets, "alpha");
  assertEqual(
    sorted.map((p) => p.id),
    ["2", "3", "1"],
    "pinned first then alpha (Alpha, Middle, Zebra)"
  );
}

{
  const sorted = sortPresets(
    presets.map((p) => ({ ...p, pinned: false })),
    "most_used"
  );
  assertEqual(
    sorted.map((p) => p.id),
    ["2", "3", "1"],
    "most used by user counts"
  );
}

{
  const sorted = sortPresets(
    presets.map((p) => ({ ...p, pinned: false })),
    "recent"
  );
  assertEqual(
    sorted.map((p) => p.id),
    ["2", "3", "1"],
    "recently used by user"
  );
}

{
  const withPins = applyPinFlags(
    [
      { id: "a", name: "A", pinned: false },
      { id: "b", name: "B", pinned: true },
      { id: "c", name: "C" },
    ],
    ["a", "c"]
  );
  assert(withPins.find((p) => p.id === "a")!.pinned, "user pin a");
  assert(withPins.find((p) => p.id === "b")!.pinned, "catalog pin b");
  assert(withPins.find((p) => p.id === "c")!.pinned, "user pin c");
}

console.log(`\npresetSort: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
