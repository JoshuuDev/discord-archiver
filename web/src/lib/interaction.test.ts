/**
 * Unit tests for slash-command interaction name resolution.
 * Run: npx tsx src/lib/interaction.test.ts
 */
import {
  parseInteraction,
  resolveInteractionDisplayName,
} from "./interaction";

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function assertEq<T>(actual: T, expected: T, name: string) {
  assert(
    actual === expected,
    name,
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );
}

console.log("interaction name tests\n");

{
  const parsed = parseInteraction({
    interaction: {
      name: "roll",
      user: { id: "42", username: "alice", globalName: "Alice" },
    },
  });
  assert(parsed !== null, "parses interaction");
  assertEq(parsed?.userId, "42", "user id");
  assertEq(parsed?.command, "/roll", "command slash prefix");
  assertEq(parsed?.globalName, "Alice", "global name");
  assertEq(parsed?.username, "alice", "username");
}

{
  const parsed = parseInteraction({
    interactionMetadata: {
      name: "/cast",
      user: { id: "7", username: "bob", globalName: null },
    },
  });
  assertEq(parsed?.command, "/cast", "keeps existing slash");
  assertEq(parsed?.globalName, null, "null global name");
}

{
  assertEq(parseInteraction({}), null, "empty raw → null");
  assertEq(parseInteraction(null), null, "null raw → null");
}

{
  assertEq(
    resolveInteractionDisplayName({
      characterName: "Seraphine",
      historyDisplayName: "Ali",
      globalName: "Alice",
      username: "alice",
    }),
    "Seraphine",
    "character / override wins"
  );
  assertEq(
    resolveInteractionDisplayName({
      historyDisplayName: "Ali",
      globalName: "Alice",
      username: "alice",
    }),
    "Ali",
    "history display name next"
  );
  assertEq(
    resolveInteractionDisplayName({
      globalName: "Alice",
      username: "alice",
    }),
    "Alice",
    "global name before username"
  );
  assertEq(
    resolveInteractionDisplayName({ username: "alice" }),
    "alice",
    "username fallback"
  );
  assertEq(
    resolveInteractionDisplayName({}),
    "Someone",
    "empty → Someone"
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
