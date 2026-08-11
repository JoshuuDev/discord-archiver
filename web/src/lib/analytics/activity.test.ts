import assert from "node:assert/strict";
import { eventBatchSchema, eventSchema, settingsDiff } from "./events";

// --- eventSchema: valid events ---
assert.equal(eventSchema.safeParse({ type: "view", sectionId: "sec123" }).success, true);
assert.equal(
  eventSchema.safeParse({ type: "scroll", sectionId: "sec123", depth: 75, durationMs: 12_000 }).success,
  true
);
assert.equal(
  eventSchema.safeParse({ type: "click", key: "section-nav", sectionId: "sec123", path: "/archive/section/sec123" }).success,
  true
);
assert.equal(
  eventSchema.safeParse({ type: "click", key: "setting-theme:light" }).success,
  true,
  "click without section"
);

// --- eventSchema: invalid events rejected ---
assert.equal(eventSchema.safeParse({ type: "hover", key: "x" }).success, false, "unknown type");
assert.equal(eventSchema.safeParse({ type: "click" }).success, false, "click without key");
assert.equal(eventSchema.safeParse({ type: "view", depth: 150 }).success, false, "depth > 100");
assert.equal(eventSchema.safeParse({ type: "scroll", depth: -5 }).success, false, "negative depth");
assert.equal(eventSchema.safeParse({ type: "view", sectionId: "x".repeat(200) }).success, false, "oversized sectionId");
assert.equal(eventSchema.safeParse({ type: "view", durationMs: 99_999_999 }).success, false, "absurd duration");
assert.equal(eventSchema.safeParse(null).success, false);
assert.equal(eventSchema.safeParse("view").success, false);

// --- eventBatchSchema: single + array, capped ---
assert.equal(eventBatchSchema.safeParse({ type: "click", key: "k" }).success, true);
assert.equal(
  eventBatchSchema.safeParse([{ type: "click", key: "k" }, { type: "view", sectionId: "s" }]).success,
  true
);
assert.equal(
  eventBatchSchema.safeParse(Array.from({ length: 21 }, () => ({ type: "click", key: "k" }))).success,
  false,
  "batch > 20 rejected"
);
assert.equal(eventBatchSchema.safeParse([]).success, false, "empty batch rejected");

// --- settingsDiff ---
assert.deepEqual(
  settingsDiff({ theme: "default", layout: "default" }, { theme: "light", layout: "default" }),
  [{ key: "theme", before: "default", after: "light" }]
);
assert.deepEqual(settingsDiff({ a: 1 }, { a: 1, b: 2 }), [
  { key: "b", before: null, after: 2 },
]);
assert.deepEqual(settingsDiff({ a: 1, b: 2 }, { a: 1 }), [
  { key: "b", before: 2, after: null },
]);
assert.deepEqual(settingsDiff({ a: 1 }, { a: 1 }), [], "no changes");
assert.deepEqual(settingsDiff({}, {}), [], "empty");
assert.equal(
  settingsDiff({ compactTimestamps: false }, { compactTimestamps: true }).length,
  1,
  "boolean flips detected"
);

console.log("activity tests passed");
