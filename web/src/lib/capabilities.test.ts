import assert from "node:assert/strict";
import {
  defaultAllows,
  mergeCapabilityMatrix,
  roleHasAdminPanel,
} from "./capabilities";

assert.equal(defaultAllows("TRUSTED", "editor"), true);
assert.equal(defaultAllows("TRUSTED", "analytics"), false);
assert.equal(defaultAllows("USER", "editor"), false);
assert.equal(defaultAllows("ADMINISTRATOR", "roles"), true);

const trusted = mergeCapabilityMatrix("TRUSTED", [
  { capability: "analytics", allowed: true },
]);
assert.equal(trusted.editor, true);
assert.equal(trusted.analytics, true);
assert.equal(trusted.toc, false);
assert.equal(roleHasAdminPanel("TRUSTED", trusted), true);
assert.equal(
  roleHasAdminPanel("TRUSTED", mergeCapabilityMatrix("TRUSTED", [])),
  false
);

const admin = mergeCapabilityMatrix("ADMINISTRATOR", [
  { capability: "analytics", allowed: false },
]);
assert.equal(admin.analytics, true, "administrator cannot be locked out");

console.log("capabilities.test.ts: all passed");
