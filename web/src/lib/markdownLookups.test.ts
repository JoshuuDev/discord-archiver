import { mergeMarkdownLookups } from "./markdownLookups";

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

console.log("markdownLookups");

{
  // Two pages loaded into one reader list: page 2 mentions someone page 1
  // never does. Before the fix the reader used only the first message's maps,
  // so page 2's mention rendered as "@user" and its emoji went missing.
  const page1 = {
    emojiUrls: { "111": "https://example/e111.png" },
    mentionNames: { users: { "1": "Noxx" }, roles: {}, channels: { "9": "general" } },
  };
  const page2 = {
    emojiUrls: { "222": "https://example/e222.png" },
    mentionNames: { users: { "2": "Klein Hertz" }, roles: { "5": "GM" }, channels: {} },
  };
  const merged = mergeMarkdownLookups([page1, page1, page2, page2]);
  assert(merged.userNames["1"] === "Noxx", "first page's mention still resolves");
  assert(merged.userNames["2"] === "Klein Hertz", "a later page's mention resolves");
  assert(merged.roleNames["5"] === "GM", "a later page's role resolves");
  assert(merged.channelNames["9"] === "general", "channels merge");
  assert(
    merged.emojiUrls["111"] !== undefined && merged.emojiUrls["222"] !== undefined,
    "emoji from every page resolve"
  );

  // Older pages are prepended: the first message is then from the older page.
  const prepended = mergeMarkdownLookups([page2, page1]);
  assert(prepended.userNames["1"] === "Noxx", "prepending older rows keeps the newer page's names");
}

{
  const merged = mergeMarkdownLookups([]);
  assert(Object.keys(merged.userNames).length === 0, "an empty list gives empty maps");
  const partial = mergeMarkdownLookups([{ emojiUrls: null, mentionNames: null }]);
  assert(Object.keys(partial.emojiUrls).length === 0, "missing maps are skipped");
}

{
  const a = { mentionNames: { users: { "1": "Old name" } } };
  const b = { mentionNames: { users: { "1": "New name" } } };
  assert(mergeMarkdownLookups([a, b]).userNames["1"] === "New name", "the later message wins a clash");
}

console.log(`\nmarkdownLookups: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
