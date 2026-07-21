import assert from "node:assert/strict";
import {
  canAccessAdmin,
  canAccessEditor,
  hasMinRole,
  roleRank,
} from "./roles";

assert.equal(roleRank(null), 0);
assert.equal(roleRank("USER"), 1);
assert.equal(roleRank("TRUSTED"), 2);
assert.equal(roleRank("DUNGEON_MASTER"), 3);
assert.equal(roleRank("ADMINISTRATOR"), 4);

assert.equal(hasMinRole("TRUSTED", "TRUSTED"), true);
assert.equal(hasMinRole("USER", "TRUSTED"), false);
assert.equal(canAccessEditor("TRUSTED"), true);
assert.equal(canAccessEditor("USER"), false);
assert.equal(canAccessAdmin("DUNGEON_MASTER"), true);
assert.equal(canAccessAdmin("TRUSTED"), false);
assert.equal(canAccessAdmin(null), false);

console.log("roles.test.ts: all passed");
