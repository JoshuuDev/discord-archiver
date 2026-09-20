import {
  buildSectionRanges,
  assignMessageToSection,
  planCombineAssignments,
  planCombine,
  buildGapWindows,
  buildSourceMessageFilter,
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

{
  // Gap windows: the spans between consecutive session ranges.
  const gapRanges = buildSectionRanges(
    [{ id: "a" }, { id: "b" }, { id: "c" }],
    new Map([
      [
        "a",
        [
          { createdAt: new Date("2024-01-01T10:00:00Z") },
          { createdAt: new Date("2024-01-01T12:00:00Z") },
        ],
      ],
      [
        "b",
        [
          { createdAt: new Date("2024-01-03T10:00:00Z") },
          { createdAt: new Date("2024-01-03T12:00:00Z") },
        ],
      ],
      [
        "c",
        [
          { createdAt: new Date("2024-01-05T10:00:00Z") },
          { createdAt: new Date("2024-01-05T12:00:00Z") },
        ],
      ],
    ])
  );
  const gapWindows = buildGapWindows(gapRanges, new Map([["a", "S1"], ["b", "S2"]]));
  assertEqual(gapWindows.length, 2, "two gaps between three ranges");
  assertEqual(
    gapWindows[0].from.toISOString(),
    "2024-01-01T12:00:00.000Z",
    "first gap starts at previous session end"
  );
  assertEqual(
    gapWindows[0].to.toISOString(),
    "2024-01-03T10:00:00.000Z",
    "first gap ends at next session start"
  );
  assertEqual(gapWindows[0].previousSectionName, "S1", "gap carries section names");

  // Overlapping ranges leave no gap between them.
  const overlapping = buildSectionRanges(
    [{ id: "a" }, { id: "b" }],
    new Map([
      [
        "a",
        [
          { createdAt: new Date("2024-01-01T10:00:00Z") },
          { createdAt: new Date("2024-01-01T20:00:00Z") },
        ],
      ],
      [
        "b",
        [
          { createdAt: new Date("2024-01-01T18:00:00Z") },
          { createdAt: new Date("2024-01-01T22:00:00Z") },
        ],
      ],
    ])
  );
  assertEqual(
    buildGapWindows(overlapping).length,
    0,
    "overlapping ranges produce no gap"
  );
}

{
  // planCombine separates assignments from dropped (gap) messages.
  const planRanges = buildSectionRanges(
    [{ id: s1 }, { id: s2 }],
    new Map([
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
          { createdAt: new Date("2024-01-03T10:00:00Z") },
          { createdAt: new Date("2024-01-03T12:00:00Z") },
        ],
      ],
    ])
  );
  const plan = planCombine(
    [
      {
        id: "in-range",
        channelId: "src",
        sectionId: null,
        createdAt: new Date("2024-01-01T11:00:00Z"),
      },
      {
        id: "in-gap",
        channelId: "src",
        sectionId: null,
        createdAt: new Date("2024-01-02T11:00:00Z"),
      },
      {
        id: "already-in-origin",
        channelId: "src",
        sectionId: s1,
        createdAt: new Date("2024-01-01T11:30:00Z"),
      },
    ],
    planRanges,
    new Set([s1, s2])
  );
  assertEqual(
    plan.assignments.map((a) => a.messageId),
    ["in-range"],
    "only out-of-section messages are assigned"
  );
  assertEqual(
    plan.dropped.map((d) => d.messageId),
    ["in-gap"],
    "gap message reported as dropped, not assigned"
  );
  assertEqual(
    plan.dropped[0].gap?.previousSectionId,
    s1,
    "dropped message knows the session before it"
  );
  assertEqual(
    plan.dropped[0].gap?.nextSectionId,
    s2,
    "dropped message knows the session after it"
  );
}

{
  // Regression guard: the candidate filter must keep sectionId IS NULL rows.
  // A bare Prisma `NOT` compiles to NOT (sectionId IN (...)) which is NULL for
  // unassigned rows, so every freshly extracted message was filtered out and
  // combine reported "Moved 0 messages".
  const filter = buildSourceMessageFilter({
    channelIds: ["src-a", "src-b"],
    originSectionIds: [s1],
    windowStart: new Date("2024-01-01T00:00:00Z"),
    windowEnd: new Date("2024-02-01T00:00:00Z"),
  }) as {
    channelId: { in: string[] };
    OR: { sectionId: null }[] | unknown[];
    NOT?: unknown;
  };
  assertEqual(filter.channelId.in, ["src-a", "src-b"], "filter scopes sources");
  assert(Array.isArray(filter.OR), "filter keeps an OR branch");
  assert(
    filter.OR.some(
      (branch) => (branch as { sectionId?: unknown }).sectionId === null
    ),
    "OR branch includes sectionId: null (unassigned messages stay candidates)"
  );
  assert(
    !("NOT" in filter),
    "no top-level NOT: it would silently drop unassigned messages"
  );
}

console.log(`\ncombineRange: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);