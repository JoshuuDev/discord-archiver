import assert from "node:assert/strict";
import {
  canAccessAdmin,
  canAccessEditor,
  hasMinRole,
  parseAppRole,
  roleRank,
} from "./roles";
import { isHiddenFromViewer } from "./messageVisibility";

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

// A reply parent loaded by id follows the same hidden rule as the page query.
assert.equal(isHiddenFromViewer(null, { hidden: true }), true);
assert.equal(isHiddenFromViewer("TRUSTED", { hidden: true, deletedAt: null }), true);
assert.equal(isHiddenFromViewer("ADMINISTRATOR", { hidden: true }), false);
assert.equal(isHiddenFromViewer(null, { hidden: false }), false);
assert.equal(isHiddenFromViewer(null, { hidden: true, deletedAt: new Date() }), false);
assert.equal(isHiddenFromViewer(null, null), false);

console.log("roles.test.ts: all passed");
