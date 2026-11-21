import assert from "node:assert/strict";
import {
  buildSpeakerMap,
  compareMessageIds,
  messageInSplitRange,
  pickSpeakerOverride,
  rangesOverlap,
  speakerScopeColumns,
  speakerScopeOf,
  type SectionOverlay,
  type SpeakerOverrideView,
} from "./overlay";

assert.equal(compareMessageIds("100", "200"), -1);
assert.equal(compareMessageIds("200", "100"), 1);
assert.equal(compareMessageIds("100", "100"), 0);

assert.equal(messageInSplitRange("150", "100", "200"), true);
assert.equal(messageInSplitRange("50", "100", "200"), false);
assert.equal(messageInSplitRange("250", "100", "200"), false);

assert.equal(rangesOverlap("100", "200", "150", "300"), true);
assert.equal(rangesOverlap("100", "200", "200", "300"), true);
assert.equal(rangesOverlap("100", "200", "201", "300"), false);
assert.equal(rangesOverlap("100", "150", "160", "200"), false);

// ─── Scope encoding ─────────────────────────────────────────────────────────

assert.equal(speakerScopeOf({ sectionId: "sec1", chapterId: null }), "section");
assert.equal(speakerScopeOf({ sectionId: null, chapterId: "chapA" }), "campaign");
assert.equal(speakerScopeOf({ sectionId: null, chapterId: null }), "global");
// A row can never carry both ids (DB CHECK), but if it did the section wins.
assert.equal(speakerScopeOf({ sectionId: "sec1", chapterId: "chapA" }), "section");

const scopeIds = { sectionId: "sec1", chapterId: "chapA" };
assert.deepEqual(speakerScopeColumns("section", scopeIds), {
  sectionId: "sec1",
  chapterId: null,
});
assert.deepEqual(speakerScopeColumns("campaign", scopeIds), {
  sectionId: null,
  chapterId: "chapA",
});
assert.deepEqual(speakerScopeColumns("global", scopeIds), {
  sectionId: null,
  chapterId: null,
});

// ─── Precedence: section > campaign > global ────────────────────────────────

function override(
  discordUserId: string,
  scope: { sectionId: string | null; chapterId: string | null },
  nickname: string
): SpeakerOverrideView {
  return {
    id: `${discordUserId}:${nickname}`,
    discordUserId,
    sectionId: scope.sectionId,
    chapterId: scope.chapterId,
    scope: speakerScopeOf(scope),
    nickname,
    avatarKey: null,
    avatarUrl: null,
    characterPresetId: null,
    version: 1,
  };
}

function overlayFor(
  sectionId: string,
  chapterId: string | null,
  rows: SpeakerOverrideView[]
): SectionOverlay {
  return {
    sectionId,
    chapterId,
    sectionVersion: 1,
    globalVersion: 1,
    chapterVersion: 1,
    speakerOverrides: rows,
    characterSplits: [],
  };
}

const globalRow = override("u1", { sectionId: null, chapterId: null }, "GlobalNick");
const campaignRow = override(
  "u1",
  { sectionId: null, chapterId: "chapA" },
  "CampaignNick"
);
const otherCampaignRow = override(
  "u1",
  { sectionId: null, chapterId: "chapB" },
  "OtherCampaignNick"
);
const sectionRow = override(
  "u1",
  { sectionId: "sec1", chapterId: null },
  "SectionNick"
);

{
  const map = buildSpeakerMap(overlayFor("sec1", "chapA", [globalRow]));
  assert.equal(map.get("u1")?.nickname, "GlobalNick");
}

{
  const map = buildSpeakerMap(
    overlayFor("sec1", "chapA", [globalRow, campaignRow])
  );
  assert.equal(map.get("u1")?.nickname, "CampaignNick");
}

{
  const map = buildSpeakerMap(
    overlayFor("sec1", "chapA", [globalRow, campaignRow, sectionRow])
  );
  assert.equal(map.get("u1")?.nickname, "SectionNick");
}

{
  // A campaign row for another chapter must not leak into this section.
  const map = buildSpeakerMap(
    overlayFor("sec1", "chapA", [globalRow, otherCampaignRow])
  );
  assert.equal(map.get("u1")?.nickname, "GlobalNick");
}

{
  // Section without a campaign: campaign rows are simply not candidates.
  const map = buildSpeakerMap(overlayFor("sec1", null, [globalRow, campaignRow]));
  assert.equal(map.get("u1")?.nickname, "GlobalNick");
}

{
  const rows = [globalRow, campaignRow, sectionRow];
  assert.equal(
    pickSpeakerOverride(rows, "sec1", "chapA")?.nickname,
    "SectionNick"
  );
  assert.equal(
    pickSpeakerOverride(rows, "sec2", "chapA")?.nickname,
    "CampaignNick"
  );
  assert.equal(pickSpeakerOverride(rows, "sec2", "chapB")?.nickname, "GlobalNick");
  assert.equal(pickSpeakerOverride([campaignRow], "sec2", "chapB"), null);
  assert.equal(pickSpeakerOverride([], "sec2", "chapA"), null);
}

console.log("overlay.test.ts: all passed");
