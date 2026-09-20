/**
 * Unit tests for the Separate Character selection helpers.
 */
import {
  isSameCharacterDisplay,
  rangeIds,
  runsForSelection,
  toggleSelected,
  unionRangeSelection,
  type CharacterDisplayFields,
} from "./characterSelection";
import type { MessageDto } from "./messages";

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

const m = (id: string, authorId = "u1") => ({ id, authorId }) as MessageDto;
const setOf = (...ids: string[]) => new Set(ids);
const listOf = (s: Set<string>) => [...s].sort().join(",");

console.log("characterSelection");

// section order: a(u1) b(u2) c(u1) d(u1) e(u1)
const list = [m("a"), m("b", "u2"), m("c"), m("d"), m("e")];

// rangeIds
{
  assert(listOf(rangeIds(list, "a", "c", "u1")) === "a,c", "range skips other authors");
  assert(listOf(rangeIds(list, "c", "a", "u1")) === "a,c", "reversed endpoints give the same range");
  assert(rangeIds(list, "a", "zz", "u1").size === 0, "missing endpoint yields an empty range");
  assert(rangeIds(list, "b", "b", "u1").size === 0, "single endpoint from another author is empty");
}

// unionRangeSelection — the "add, don't replace" rule
{
  const first = unionRangeSelection(setOf("e"), list, "a", "c", "u1");
  assert(listOf(first) === "a,c,e", "range adds to the existing selection");

  const second = unionRangeSelection(first, list, "c", "e", "u1");
  assert(listOf(second) === "a,c,d,e", "second range adds again");

  const untouched = unionRangeSelection(setOf("e"), list, "c", "zz", "u1");
  assert(listOf(untouched) === "e", "unresolvable range never clobbers the selection");

  const disjoint = unionRangeSelection(setOf("a"), list, "d", "e", "u1");
  assert(listOf(disjoint) === "a,d,e", "disjoint ranges stay disjoint");
}

// toggleSelected
{
  const removed = toggleSelected(setOf("a", "c"), list[0], "u1", () => {});
  assert(listOf(removed) === "c", "toggle removes an already-selected message");

  const added = toggleSelected(setOf("a"), list[2], "u1", () => {});
  assert(listOf(added) === "a,c", "toggle adds an unselected message");

  let rejected = 0;
  const other = toggleSelected(setOf("a"), list[1], "u1", () => {
    rejected++;
  });
  assert(rejected === 1, "toggle rejects a message from another author");
  assert(listOf(other) === "a", "rejected toggle leaves the selection alone");
}

// runsForSelection
{
  const all = runsForSelection(list, "u1", setOf("a", "c", "d", "e"));
  assert(all.length === 1, "touching selection merges into one run");
  assert(all[0].startMessageId === "a" && all[0].endMessageId === "e", "run spans first to last id");

  const gapped = runsForSelection(list, "u1", setOf("a", "c", "e"));
  assert(gapped.length === 2, "unselected same-author message splits the runs");
  assert(
    gapped[0].startMessageId === "a" && gapped[0].endMessageId === "c",
    "first run covers a..c"
  );
  assert(
    gapped[1].startMessageId === "e" && gapped[1].endMessageId === "e",
    "second run is the single message e"
  );

  const singles = runsForSelection(list, "u1", setOf("a", "d"));
  assert(singles.length === 2, "scattered picks become separate runs");
  assert(singles[1].startMessageId === "d" && singles[1].endMessageId === "d", "second run is one message");

  const none = runsForSelection(list, "u1", setOf());
  assert(none.length === 0, "empty selection has no runs");

  // b (another author) sits between a and c and must not break the run
  const acrossSpeaker = runsForSelection(list, "u1", setOf("a", "c"));
  assert(acrossSpeaker.length === 1, "another speaker between two picks does not split a run");
  assert(
    acrossSpeaker[0].startMessageId === "a" && acrossSpeaker[0].endMessageId === "c",
    "run still spans a..c across the other speaker"
  );

  const whole = runsForSelection(list, "u1", setOf("a", "b", "c", "d", "e"));
  assert(whole.length === 1, "selecting everything yields one run");
}

// isSameCharacterDisplay
{
  const base: CharacterDisplayFields = {
    sectionId: "s1",
    discordUserId: "u1",
    nickname: "Guard",
    avatarKey: "users/u1/a.png",
    characterPresetId: null,
  };
  assert(isSameCharacterDisplay(base, { ...base }), "identical display fields match");
  assert(
    !isSameCharacterDisplay(base, { ...base, nickname: "Soldier" }),
    "different nickname is a different character"
  );
  assert(
    !isSameCharacterDisplay(base, { ...base, discordUserId: "u2" }),
    "different Discord user is a different character"
  );
  assert(
    !isSameCharacterDisplay(base, { ...base, avatarKey: null }),
    "different avatar is a different character"
  );
}

console.log(`\ncharacterSelection: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
