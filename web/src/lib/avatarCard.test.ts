/**
 * Run: npm run test:avatarcard
 *
 * The profile card's copy for every shape of speaker, and the developer-options
 * gate on the Reader / Custom character tag.
 */
import { buildAvatarCard, type AvatarCardInput } from "./avatarCard";

let passed = 0;
let failed = 0;

function assert(cond: boolean, msg: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    console.error(`    expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
  assert(ok, msg);
}

/** Card copy for one speaker. */
function card(input: AvatarCardInput) {
  return buildAvatarCard(input);
}

// ─── A reader: the name alone ──────────────────────────────────────────────

{
  const c = card({ name: "player1", isCharacter: false });
  assertEqual(c.title, "player1", "reader card is titled with the name");
  assertEqual(c.subtitle, null, "a reader has no played-by line");
  assertEqual(c.note, null, "a reader has no note");
  assertEqual(c.tag, null, "no tag without developer options");
}

{
  const c = card({ name: "ArchiveBot", isCharacter: false, playedBy: "somebody" });
  assertEqual(c.subtitle, null, "readers are never 'played by' anyone");
}

// ─── A custom character ────────────────────────────────────────────────────

{
  const c = card({
    name: "Rowan Ash",
    isCharacter: true,
    playedBy: "player1",
    note: "A wandering mercenary.",
  });
  assertEqual(c.title, "Rowan Ash", "character card is titled with the character name");
  assertEqual(c.subtitle, "played by player1", "character card names the person behind it");
  assertEqual(c.note, "A wandering mercenary.", "the preset note is carried through");
}

{
  const c = card({ name: "the salt-widow", isCharacter: true });
  assertEqual(c.subtitle, null, "an unknown player drops the played-by line");
  assertEqual(c.note, null, "a preset with no note shows no note");
}

// ─── The developer-options gate ────────────────────────────────────────────

{
  assertEqual(
    card({ name: "player1", isCharacter: false, developerOptions: false }).tag,
    null,
    "reader tag hidden with developer options off"
  );
  assertEqual(
    card({ name: "Rowan Ash", isCharacter: true, developerOptions: false }).tag,
    null,
    "character tag hidden with developer options off"
  );
  assertEqual(
    card({ name: "player1", isCharacter: false }).tag,
    null,
    "reader tag hidden by default"
  );
}

{
  assertEqual(
    card({ name: "player1", isCharacter: false, developerOptions: true }).tag,
    "Reader",
    "reader tag shown with developer options on"
  );
  assertEqual(
    card({ name: "Rowan Ash", isCharacter: true, developerOptions: true }).tag,
    "Custom character",
    "character tag shown with developer options on"
  );
}

// ─── Blank input degrades instead of rendering empty chrome ────────────────

{
  const c = card({ name: "   ", isCharacter: true, playedBy: "  ", note: "" });
  assertEqual(c.title, "Unknown", "a blank name falls back to Unknown");
  assertEqual(c.subtitle, null, "a blank player is dropped");
  assertEqual(c.note, null, "a blank note is dropped");
}

{
  const c = card({
    name: "  Rowan Ash ",
    isCharacter: true,
    playedBy: " player1 ",
    note: "  A wandering mercenary.  ",
  });
  assertEqual(c.title, "Rowan Ash", "name is trimmed");
  assertEqual(c.subtitle, "played by player1", "player name is trimmed");
  assertEqual(c.note, "A wandering mercenary.", "note is trimmed");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
