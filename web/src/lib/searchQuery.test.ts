/**
 * Unit tests for shipped search query parse/filter/sort (no re-implementation).
 */
import {
  parseSearchQuery,
  messageMatchesQuery,
  filterAndSortMessages,
  sortSearchResults,
  discordMessageUrl,
  resolveMessageCharacterPreset,
  type SearchableMessage,
} from "./searchQuery";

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

console.log("parseSearchQuery");

{
  const q = parseSearchQuery('hello world from:alice has:image before:2024-06-01');
  assertEqual(q.keywords, ["hello", "world"], "keywords extracted");
  assertEqual(q.from, ["alice"], "from: filter");
  assertEqual(q.has, ["image"], "has:image");
  assert(q.before instanceof Date, "before is Date");
  assert(q.before!.getFullYear() === 2024, "before year 2024");
}

{
  const q = parseSearchQuery('from:"Display Name" mentions:123 has:link has:embed in:#general');
  assertEqual(q.from, ["Display Name"], "quoted from");
  assertEqual(q.mentions, ["123"], "mentions");
  assert(q.has.includes("link") && q.has.includes("embed"), "multiple has");
  assertEqual(q.in, ["general"], "in strips #");
}

{
  const q = parseSearchQuery("after:2024-01-15 during:2024-03-10 character:Wizard reactions:🔥");
  assert(q.after instanceof Date, "after date");
  assert(q.during instanceof Date, "during date");
  assertEqual(q.character, ["Wizard"], "character filter");
  assertEqual(q.sortReaction, "🔥", "reaction sort emoji");
}

{
  const q = parseSearchQuery("sort:reactions:👍 filename_match");
  assertEqual(q.sortReaction, "👍", "sort:reactions:emoji");
  assert(q.keywords.includes("filename_match"), "bare keyword kept");
}

console.log("messageMatchesQuery + filterAndSortMessages");

const base: SearchableMessage = {
  id: "1",
  content: "hello adventure map",
  createdAt: new Date(2024, 5, 15, 12, 0, 0), // Jun 15 2024
  authorId: "u1",
  authorUsername: "alice",
  authorDisplayName: "Alice",
  channelId: "c1",
  channelName: "general",
  hasAttachments: true,
  hasImage: true,
  hasEmbeds: false,
  hasLink: false,
  attachmentFilenames: ["quest-map.png", "notes.txt"],
  mentionUserIds: ["u2"],
  reactionCounts: { "🔥": 5, "👍": 2 },
  characterPresetId: "p1",
  characterPresetName: "Wizard",
};

const other: SearchableMessage = {
  id: "2",
  content: "bye",
  createdAt: new Date(2024, 0, 1),
  authorId: "u2",
  authorUsername: "bob",
  channelId: "c2",
  channelName: "offtopic",
  hasAttachments: false,
  reactionCounts: { "🔥": 1, "👍": 10 },
};

{
  const q = parseSearchQuery("adventure from:alice has:image");
  assert(messageMatchesQuery(base, q), "matches keywords+from+has");
  assert(!messageMatchesQuery(other, q), "other does not match");
}

{
  const q = parseSearchQuery("quest-map");
  assert(messageMatchesQuery(base, q), "filename keyword match");
  assert(!messageMatchesQuery(other, q), "filename only on base");
}

{
  const q = parseSearchQuery("before:2024-06-01");
  assert(!messageMatchesQuery(base, q), "before excludes later msg");
  assert(messageMatchesQuery(other, q), "before keeps earlier msg");
}

{
  const q = parseSearchQuery("character:Wizard");
  assert(messageMatchesQuery(base, q), "character preset name");
  assert(!messageMatchesQuery(other, q), "no preset on other");
}

{
  const q = parseSearchQuery("from:u1");
  assert(messageMatchesQuery(base, q), "from by user id");
}

{
  const q = parseSearchQuery("reactions:🔥");
  const sorted = filterAndSortMessages([other, base], q);
  assertEqual(
    sorted.map((m) => m.id),
    ["1", "2"],
    "sort by fire reactions (5 > 1)"
  );
}

{
  const q = parseSearchQuery("sort:reactions:👍");
  const sorted = sortSearchResults([base, other], q);
  assertEqual(
    sorted.map((m) => m.id),
    ["2", "1"],
    "sort by thumbs (10 > 2)"
  );
}

{
  const url = discordMessageUrl("g1", "c1", "m1");
  assertEqual(
    url,
    "https://discord.com/channels/g1/c1/m1",
    "discord message url"
  );
}

console.log("resolveMessageCharacterPreset (split wins over speaker)");

{
  const speakers = [
    {
      discordUserId: "u1",
      sectionId: "sec1",
      chapterId: null,
      characterPresetId: "speaker-preset",
      characterPresetName: "SpeakerNick",
    },
  ];
  const splits = [
    {
      sectionId: "sec1",
      discordUserId: "u1",
      startMessageId: "100",
      endMessageId: "200",
      characterPresetId: "split-preset",
      characterPresetName: "SplitWizard",
    },
  ];

  const inRange = resolveMessageCharacterPreset({
    messageId: "150",
    authorId: "u1",
    sectionId: "sec1",
    splits,
    speakers,
  });
  assertEqual(inRange?.characterPresetId, "split-preset", "split preset in range");
  assertEqual(inRange?.characterPresetName, "SplitWizard", "split preset name");

  const outOfRange = resolveMessageCharacterPreset({
    messageId: "50",
    authorId: "u1",
    sectionId: "sec1",
    splits,
    speakers,
  });
  assertEqual(
    outOfRange?.characterPresetId,
    "speaker-preset",
    "speaker fallback outside split"
  );

  const q = parseSearchQuery("character:SplitWizard");
  const msg: SearchableMessage = {
    id: "150",
    content: "hi",
    createdAt: new Date(),
    authorId: "u1",
    authorUsername: "alice",
    channelId: "c1",
    characterPresetId: inRange!.characterPresetId,
    characterPresetName: inRange!.characterPresetName,
  };
  assert(messageMatchesQuery(msg, q), "character: matches split-applied preset");
}

console.log("resolveMessageCharacterPreset (campaign scope)");

{
  const speakers = [
    {
      discordUserId: "u1",
      sectionId: null,
      chapterId: null,
      characterPresetId: "global-preset",
      characterPresetName: "GlobalNick",
    },
    {
      discordUserId: "u1",
      sectionId: null,
      chapterId: "chapA",
      characterPresetId: "campaign-preset",
      characterPresetName: "CampaignNick",
    },
    {
      discordUserId: "u1",
      sectionId: "sec1",
      chapterId: null,
      characterPresetId: "section-preset",
      characterPresetName: "SectionNick",
    },
  ];

  const campaignWins = resolveMessageCharacterPreset({
    messageId: "10",
    authorId: "u1",
    sectionId: "sec2",
    chapterId: "chapA",
    splits: [],
    speakers,
  });
  assertEqual(
    campaignWins?.characterPresetId,
    "campaign-preset",
    "campaign beats global inside its chapter"
  );

  const otherChapter = resolveMessageCharacterPreset({
    messageId: "10",
    authorId: "u1",
    sectionId: "sec9",
    chapterId: "chapB",
    splits: [],
    speakers,
  });
  assertEqual(
    otherChapter?.characterPresetId,
    "global-preset",
    "campaign from another chapter ignored"
  );

  const sectionWins = resolveMessageCharacterPreset({
    messageId: "10",
    authorId: "u1",
    sectionId: "sec1",
    chapterId: "chapA",
    splits: [],
    speakers,
  });
  assertEqual(
    sectionWins?.characterPresetId,
    "section-preset",
    "section beats campaign"
  );

  const unknownChapter = resolveMessageCharacterPreset({
    messageId: "10",
    authorId: "u1",
    sectionId: "sec2",
    splits: [],
    speakers,
  });
  assertEqual(
    unknownChapter?.characterPresetId,
    "global-preset",
    "unknown chapter falls back to global"
  );
}

console.log(`\nsearchQuery: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
