import assert from "node:assert/strict";
import {
  canAccessAdmin,
  canAccessEditor,
  decideLiveRole,
  hasMinRole,
  LOCAL_ADMIN_ID,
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

// Live role fails closed: no row or a failed read means guest, never the token role.
{
  const prev = process.env.ADMIN_USER_IDS;
  process.env.ADMIN_USER_IDS = "999";
  try {
    assert.equal(decideLiveRole("123", "TRUSTED", "USER"), "USER", "DB role wins over token (demotion)");
    assert.equal(decideLiveRole("123", "USER", "ADMINISTRATOR"), "ADMINISTRATOR", "DB role wins over token (promotion)");
    assert.equal(decideLiveRole("123", "ADMINISTRATOR", null), null, "missing AppUser row denies");
    assert.equal(decideLiveRole("123", "ADMINISTRATOR", "error"), null, "failed DB read denies");
    assert.equal(decideLiveRole("999", null, "error"), "ADMINISTRATOR", "env admin survives a failed read");
    assert.equal(decideLiveRole("999", "USER", "USER"), "ADMINISTRATOR", "env admin forced");
    assert.equal(decideLiveRole(LOCAL_ADMIN_ID, "ADMINISTRATOR", null), "ADMINISTRATOR", "local admin keeps token role");
    assert.equal(decideLiveRole(LOCAL_ADMIN_ID, null, null), null, "local id without a token role gets nothing");
  } finally {
    if (prev === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = prev;
  }
}
