import assert from "node:assert/strict";
import {
  canAccessAdmin,
  canAccessEditor,
  hasMinRole,
  parseAppRole,
  roleRank,
} from "./roles";

assert.equal(roleRank(null), 0);
assert.equal(roleRank("USER"), 1);
assert.equal(roleRank("TRUSTED"), 2);
assert.equal(roleRank("ADMINISTRATOR"), 3);

assert.equal(hasMinRole("TRUSTED", "TRUSTED"), true);
assert.equal(hasMinRole("USER", "TRUSTED"), false);
assert.equal(canAccessEditor("TRUSTED"), true);
assert.equal(canAccessEditor("USER"), false);
assert.equal(canAccessAdmin("ADMINISTRATOR"), true);
assert.equal(canAccessAdmin("TRUSTED"), false);
assert.equal(canAccessAdmin(null), false);
assert.equal(parseAppRole("DUNGEON_MASTER"), null);
assert.equal(parseAppRole("ADMINISTRATOR"), "ADMINISTRATOR");

console.log("roles.test.ts: all passed");
