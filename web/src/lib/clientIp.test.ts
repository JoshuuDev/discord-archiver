import assert from "node:assert/strict";
import { clientIp } from "./clientIp";

const req = (xff?: string) =>
  ({ headers: new Headers(xff === undefined ? {} : { "x-forwarded-for": xff }) });

assert.equal(clientIp(req("203.0.113.7")), "203.0.113.7", "single hop");
assert.equal(
  clientIp(req("10.0.0.1, 203.0.113.7")),
  "203.0.113.7",
  "spoofed leftmost entry is ignored; Caddy's appended peer wins"
);
assert.equal(
  clientIp(req("10.0.0.1,10.0.0.2 ,  203.0.113.7 ")),
  "203.0.113.7",
  "whitespace trimmed"
);
assert.equal(clientIp(req("203.0.113.7, ")), "203.0.113.7", "empty trailing hop skipped");
assert.equal(clientIp(req()), "unknown", "no header → shared bucket");
assert.equal(clientIp(req("")), "unknown", "empty header → shared bucket");
assert.equal(
  clientIp(req("1.1.1.1, 203.0.113.7")),
  clientIp(req("2.2.2.2, 203.0.113.7")),
  "rotating the spoofed value does not change the bucket"
);

console.log("clientIp tests passed");
