import assert from "node:assert/strict";
import { splitHighlight } from "./searchHighlight";

assert.deepEqual(
  splitHighlight("hello world", []),
  [{ text: "hello world", match: false }],
  "no terms → one plain segment"
);
assert.deepEqual(splitHighlight("", ["dragon"]), [], "empty text → no segments");
assert.deepEqual(
  splitHighlight("a dragon appears", ["dragon"]),
  [
    { text: "a ", match: false },
    { text: "dragon", match: true },
    { text: " appears", match: false },
  ],
  "match is isolated"
);
assert.deepEqual(
  splitHighlight("Dragon and DRAGON", ["dragon"]).filter((s) => s.match).length,
  2,
  "case-insensitive, all occurrences"
);
assert.deepEqual(
  splitHighlight("two terms here", ["two", "terms"]).filter((s) => s.match).map((s) => s.text),
  ["two", "terms"],
  "multiple terms"
);
assert.deepEqual(
  splitHighlight("see a.b now", ["a.b"]).filter((s) => s.match).map((s) => s.text),
  ["a.b"],
  "regex metacharacters are literal"
);
assert.deepEqual(
  splitHighlight("aaa", ["a"]),
  [{ text: "aaa", match: false }],
  "single-character terms are ignored"
);
assert.equal(
  splitHighlight("x".repeat(50), ["x"]).length,
  1,
  "no pathological splitting"
);

console.log("searchHighlight: ok");
