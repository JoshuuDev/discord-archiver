import assert from "node:assert/strict";
import {
  compareMessageIds,
  messageInSplitRange,
  rangesOverlap,
} from "./overlay";

assert.equal(compareMessageIds("100", "200"), -1);
assert.equal(compareMessageIds("200", "100"), 1);
assert.equal(compareMessageIds("100", "100"), 0);

assert.equal(messageInSplitRange("150", "100", "200"), true);
assert.equal(messageInSplitRange("50", "100", "200"), false);
assert.equal(messageInSplitRange("250", "100", "200"), false);

assert.equal(rangesOverlap("100", "200", "150", "300"), true);
assert.equal(rangesOverlap("100", "200", "200", "300"), true);
assert.equal(rangesOverlap("100", "200", "201", "300"), false);
assert.equal(rangesOverlap("100", "150", "160", "200"), false);

console.log("overlay.test.ts: all passed");
