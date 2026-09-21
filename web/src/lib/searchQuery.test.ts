/**
 * Unit tests for shipped search query parse/filter/sort (no re-implementation).
 */
import {
  parseSearchQuery,
  hasSortToken,
  sortFromParam,
  stripSortToken,
  messageMatchesQuery,
  filterAndSortMessages,
  sortSearchResults,
  discordMessageUrl,
  resolveMessageCharacterPreset,
  normalizeNameToken,
  nameTokenMatches,
  tokenVariants,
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
  const q = parseSearchQuery("after:2024-01-15 during:2024-03-10 character:Wizard");
  assert(q.after instanceof Date, "after date");
  assert(q.during instanceof Date, "during date");
  assertEqual(q.character, ["Wizard"], "character filter");
}

{
  const q = parseSearchQuery("hello_world from:Alice_Angel");
  assertEqual(q.keywords, ["hello_world"], "underscore keyword kept");
  assertEqual(q.from, ["Alice_Angel"], "underscore name keeps its shape at parse time");
}

{
  // Reactions were removed as a filter; they are ordinary keywords now.
  const q = parseSearchQuery("reactions:👍 sort:reactions:👍");
  assertEqual(q.keywords, ["reactions:👍", "sort:reactions:👍"], "reaction syntax is plain text");
}

console.log("name tokens");

{
  assertEqual(normalizeNameToken("  Alice_Angel "), "alice angel", "underscore becomes a space");
  assert(nameTokenMatches("Alice_Angel", "Alice Angel"), "underscore token matches spaced name");
  assert(nameTokenMatches("angel", "Alice Angel"), "partial name matches");
  assert(nameTokenMatches("alice", "alice_angel"), "spaced token matches underscored name");
  assert(!nameTokenMatches("bob", "Alice Angel"), "unrelated name does not match");
  assert(!nameTokenMatches("alice", null), "null name never matches");
  assertEqual(tokenVariants("Alice_Angel"), ["alice angel", "alice_angel"], "variants include both forms");
  assertEqual(tokenVariants("alice"), ["alice"], "single form when no space");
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
  // Keywords search message text; people are found with from: only.
  const q = parseSearchQuery("hello");
  assertEqual(
    filterAndSortMessages([other, base], q).map((m) => m.id),
    ["1"],
    "keyword matches message text"
  );
  assert(!messageMatchesQuery(base, parseSearchQuery("alice")), "keyword does not match the author name");
  assert(!messageMatchesQuery(base, parseSearchQuery("Alice")), "keyword match is case-insensitive text only");

  // from: resolves the author by username, display name, or with '_' for a space
  assert(messageMatchesQuery(base, parseSearchQuery("from:alice")), "from: matches username");
  const underscored: SearchableMessage = { ...base, authorDisplayName: "Alice Angel" };
  assert(messageMatchesQuery(underscored, parseSearchQuery("from:Alice_Angel")), "from: matches underscored display name");
  assert(messageMatchesQuery(underscored, parseSearchQuery("from:angel")), "from: matches a partial name");
}

{
  const sorted = sortSearchResults([other, base], parseSearchQuery(""));
  assertEqual(sorted.map((m) => m.id), ["1", "2"], "results sort newest first");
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

console.log("sort: parsing, ordering and the dropdown helper");

{
  const q = parseSearchQuery("dragon sort:oldest");
  assertEqual(q.keywords, ["dragon"], "a sort token is not a keyword");
  assertEqual(q.sort, "oldest", "sort:oldest wins");

  assertEqual(parseSearchQuery("x sort:new").sort, "newest", "sort:new is an alias");
  assertEqual(parseSearchQuery("x sort:top").sort, "reactions", "sort:top means most reactions");
  assertEqual(parseSearchQuery("x").sort, "newest", "newest is the default");

  // An unknown sort value stays free text rather than appearing to work.
  const unknown = parseSearchQuery("x sort:sideways");
  assertEqual(unknown.sort, "newest", "unknown sort value leaves the default");
  assertEqual(unknown.keywords, ["x", "sort:sideways"], "and is searched as text");

  assert(hasSortToken("dragon sort:oldest"), "hasSortToken sees a token");
  assert(hasSortToken("sort:oldest dragon"), "…at the start too");
  assert(!hasSortToken("dragon"), "and stays quiet without one");

  assertEqual(sortFromParam("OLD"), "oldest", "the query param accepts the same aliases");
  assertEqual(sortFromParam("reactions"), "reactions", "…including reactions");
  assertEqual(sortFromParam("sideways"), null, "an unknown param is not a sort");
  assertEqual(sortFromParam(null), null, "no param is not a sort");

  // The dropdown strips the token so box and button cannot disagree.
  assertEqual(stripSortToken("dragon sort:oldest"), "dragon", "the token is removed");
  assertEqual(stripSortToken("a sort:old b"), "a b", "…from the middle without leaving a gap");
  assertEqual(stripSortToken("a sortby:reactions"), "a", "…including the sortby alias");
  assertEqual(stripSortToken("dragon"), "dragon", "other text is untouched");
}

{
  const at = (d: string) => new Date(`2026-01-${d}T00:00:00.000Z`);
  const base = { authorId: "u", authorUsername: "u", channelId: "c" };
  const older = { ...base, id: "1", content: "a", createdAt: at("01"), reactionCount: 0 };
  const newer = { ...base, id: "2", content: "b", createdAt: at("02"), reactionCount: 0 };
  const reacted = { ...base, id: "3", content: "c", createdAt: at("03"), reactionCount: 5 };

  assertEqual(
    sortSearchResults([older, newer, reacted], parseSearchQuery("x")).map((m) => m.id),
    ["3", "2", "1"],
    "newest first by default"
  );
  assertEqual(
    sortSearchResults([older, newer, reacted], parseSearchQuery("x sort:oldest")).map((m) => m.id),
    ["1", "2", "3"],
    "oldest first reverses the order"
  );
  assertEqual(
    sortSearchResults(
      [older, newer, reacted],
      parseSearchQuery("x sort:reactions")
    ).map((m) => m.id),
    ["3", "2", "1"],
    "most reactions first, newest as the tie-break"
  );
  assertEqual(
    sortSearchResults([reacted, older], parseSearchQuery("x sort:reactions"))[0].id,
    "3",
    "a low-reaction newer message does not jump the queue"
  );
}

console.log(`\nsearchQuery: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
