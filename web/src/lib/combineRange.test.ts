import {
  buildSectionRanges,
  assignMessageToSection,
  planCombineAssignments,
  filterByGuild,
} from "./combineRange";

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

console.log("combineRange");

const s1 = "sec-early";
const s2 = "sec-late";

const bySection = new Map([
  [
    s1,
    [
      { createdAt: new Date("2024-01-01T10:00:00Z") },
      { createdAt: new Date("2024-01-01T12:00:00Z") },
    ],
  ],
  [
    s2,
    [
      { createdAt: new Date("2024-01-02T10:00:00Z") },
      { createdAt: new Date("2024-01-02T18:00:00Z") },
    ],
  ],
]);

const ranges = buildSectionRanges([{ id: s1 }, { id: s2 }], bySection);
assert(ranges.length === 2, "two ranges built");
assert(ranges[0].sectionId === s1, "earlier section first");

{
  const id = assignMessageToSection(
    new Date("2024-01-01T11:00:00Z"),
    ranges
  );
  assertEqual(id, s1, "mid-morning maps to early section");
}

{
  const id = assignMessageToSection(
    new Date("2024-01-02T15:00:00Z"),
    ranges
  );
  assertEqual(id, s2, "afternoon day2 maps to late section");
}

{
  const id = assignMessageToSection(
    new Date("2024-01-03T00:00:00Z"),
    ranges
  );
  assertEqual(id, null, "outside all ranges");
}

{
  const plan = planCombineAssignments(
    [
      {
        id: "m1",
        channelId: "src",
        sectionId: null,
        createdAt: new Date("2024-01-01T11:30:00Z"),
      },
      {
        id: "m2",
        channelId: "src",
        sectionId: s1,
        createdAt: new Date("2024-01-01T11:00:00Z"),
      },
      {
        id: "m3",
        channelId: "src",
        sectionId: null,
        createdAt: new Date("2024-01-02T12:00:00Z"),
      },
    ],
    ranges,
    new Set([s1, s2])
  );
  assertEqual(
    plan.map((p) => p.messageId),
    ["m1", "m3"],
    "skips already-in-origin m2"
  );
  assertEqual(plan[0].sectionId, s1, "m1 → early");
  assertEqual(plan[1].sectionId, s2, "m3 → late");
}

{
  const items = [
    { id: "a", guildId: "g1" },
    { id: "b", guildId: "g2" },
    { id: "c", guildId: "g1" },
  ];
  const filtered = filterByGuild(items, "g1", (i) => i.guildId);
  assertEqual(
    filtered.map((i) => i.id),
    ["a", "c"],
    "guild filter keeps g1"
  );
  assertEqual(
    filterByGuild(items, null, (i) => i.guildId).length,
    3,
    "null guild keeps all"
  );
}

console.log(`\ncombineRange: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
