import assert from "node:assert/strict";
import { resolveUserTokens, resolvePresetTokens } from "./searchIdentity";

/**
 * DB-backed: runs against the database in DATABASE_URL.
 * Source env first — see web/AGENTS.md.
 */
async function main() {
  // Snowflakes pass straight through and never hit the database.
  assert.deepEqual(
    await resolveUserTokens(["400000000000000001"]),
    { ids: ["400000000000000001"], unresolved: [] },
    "snowflake passthrough"
  );

  // Display name with underscores resolves (the requested "_" = space rule).
  const underscored = await resolveUserTokens(["Dice_Bot"]);
  assert.ok(underscored.ids.length > 0, "Dice_Bot resolves to an author id");
  assert.deepEqual(underscored.unresolved, [], "no unresolved token");

  // Case-insensitive substring: a shorter token may match more authors, but it
  // always includes everyone the longer, more specific token found.
  const partial = await resolveUserTokens(["dice"]);
  assert.ok(
    underscored.ids.every((id) => partial.ids.includes(id)),
    "partial name includes the exact-name author"
  );
  assert.ok(partial.ids.length >= underscored.ids.length, "substring never matches fewer");

  // Unknown names are reported so the UI can say so; nothing is silently dropped.
  const unknown = await resolveUserTokens(["zzzznobody"]);
  assert.deepEqual(unknown.ids, [], "unknown name resolves to nothing");
  assert.deepEqual(unknown.unresolved, ["zzzznobody"], "unknown name reported");

  // Preset names (with dots and trailing punctuation) resolve as names, not ids.
  const preset = await resolvePresetTokens(["Example Character"]);
  assert.ok(preset.ids.length > 0, "preset name resolves");
  assert.ok(
    preset.ids.every((id) => /^c[a-z0-9]{20,}$/i.test(id)),
    "resolved ids look like preset ids"
  );
  assert.deepEqual(
    (await resolvePresetTokens(["zzzznope"])).unresolved,
    ["zzzznope"],
    "unknown preset reported"
  );

  console.log("searchIdentity: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
