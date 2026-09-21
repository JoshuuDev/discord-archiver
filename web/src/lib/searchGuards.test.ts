import assert from "node:assert/strict";
import { createTtlCache, createRateLimiter } from "./searchGuards";

let clock = 1_000;
const cache = createTtlCache<string>(60_000, 3, () => clock);

cache.set("a", "1");
assert.equal(cache.get("a"), "1", "fresh value returned");
clock += 59_999;
assert.equal(cache.get("a"), "1", "still inside the TTL");
clock += 2;
assert.equal(cache.get("a"), null, "expired after the TTL");

// LRU: touching a key keeps it when the cache overflows.
cache.set("b", "2");
cache.set("c", "3");
cache.set("d", "4");
assert.equal(cache.get("b"), "2", "touch b");
cache.set("e", "5");
assert.equal(cache.size, 3, "entry cap respected");
assert.equal(cache.get("c"), null, "least recently used evicted");
assert.equal(cache.get("b"), "2", "recently used kept");

let t = 0;
const limiter = createRateLimiter({ capacity: 3, refillPerSecond: 1, now: () => t });
assert.equal(limiter.take("ip"), true, "first request allowed");
assert.equal(limiter.take("ip"), true, "second allowed");
assert.equal(limiter.take("ip"), true, "third allowed");
assert.equal(limiter.take("ip"), false, "burst limit reached");
t += 1_000;
assert.equal(limiter.take("ip"), true, "refills at the sustained rate");
assert.equal(limiter.take("other"), true, "each key has its own bucket");

t += 3_600_000;
assert.equal(limiter.take("ip"), true, "an hour later the bucket is full again");

const small = createRateLimiter({
  capacity: 1,
  refillPerSecond: 1,
  now: () => t,
  maxKeys: 2,
});
small.take("a");
small.take("b");
small.take("c");
assert.equal(small.size(), 2, "tracked keys are capped");

console.log("searchGuards: ok");
