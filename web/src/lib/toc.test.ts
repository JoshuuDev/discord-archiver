/**
 * Lightweight tests for parseToc — run with:
 *   npx tsx src/lib/toc.test.ts
 * (from the web/ directory)
 */
import { parseToc, snowflakeCompare } from "./toc";

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) {
    passed++;
    console.log(`  ✓ ${message}`);
  } else {
    failed++;
    console.error(`  ✗ ${message}`);
    console.error(`    expected: ${JSON.stringify(expected)}`);
    console.error(`    actual:   ${JSON.stringify(actual)}`);
  }
}

const link = (msg: string) =>
  `https://discord.com/channels/111/222/${msg}`;

console.log("parseToc titles");
{
  const text = `
Session 1 (Introduction)
${link("100")}

Private Session 1 (Side Story)
${link("200")}

INTERMISSION #1
${link("300")}

Session 118.5
${link("400")}

Session 118.5 (Halfway)
${link("500")}
`.trim();

  const sections = parseToc(text);
  assertEqual(sections.length, 5, "parses 5 sections");
  assertEqual(
    sections.map((s) => s.name),
    [
      "Session 1 (Introduction)",
      "Private Session 1 (Side Story)",
      "INTERMISSION #1",
      "Session 118.5",
      "Session 118.5 (Halfway)",
    ],
    "full titles including subtitles and variants"
  );
  assertEqual(
    sections.map((s) => s.order),
    [0, 1, 2, 3, 4],
    "dense 0-based order in parse sequence"
  );
  assertEqual(
    sections.map((s) => s.messageId),
    ["100", "200", "300", "400", "500"],
    "message ids in paste order"
  );
}

console.log("same-line title + link");
{
  const text = `Private Session 1 (Side Story): ${link("999")}`;
  const sections = parseToc(text);
  assertEqual(sections.length, 1, "one section");
  assertEqual(
    sections[0].name,
    "Private Session 1 (Side Story)",
    "text before URL is full title"
  );
  assertEqual(sections[0].messageId, "999", "message id extracted");
}

console.log("order independent of snowflake chronology");
{
  // Newer snowflake listed first in TOC
  // Paste order: Session 2 then Session 1, but Session 1's snowflake is older
  const text = `
Session 2 (first in TOC, newer snowflake)
${link("900")}

Session 1 (second in TOC, older snowflake)
${link("100")}
`.trim();
  const sections = parseToc(text);
  assertEqual(
    sections[0].name,
    "Session 2 (first in TOC, newer snowflake)",
    "first paste entry first"
  );
  assertEqual(sections[0].order, 0, "order 0 for first paste entry");
  assertEqual(sections[1].order, 1, "order 1 for second paste entry");
  assertEqual(sections[0].messageId, "900", "first entry keeps newer snowflake");
  assertEqual(sections[1].messageId, "100", "second entry keeps older snowflake");
  assert(
    snowflakeCompare(sections[0].messageId!, sections[1].messageId!) > 0,
    "first paste entry can have a newer snowflake than the second"
  );
}

console.log("warnings and pending flush");
{
  const text = `
Session 1 (Only title)

Session 2 (Has link)
${link("50")}

${link("60")}
`.trim();
  const sections = parseToc(text);
  assertEqual(sections.length, 3, "three rows including warnings");
  assertEqual(sections[0].name, "Session 1 (Only title)", "orphaned title kept");
  assert(!!sections[0].warning, "orphaned title has warning");
  assertEqual(sections[1].messageId, "50", "second has link");
  assert(!!sections[2].warning, "link without title warns");
  assert(sections[2].name.startsWith("Untitled"), "untitled fallback name");
}

console.log("chapter / part still work");
{
  const text = `
Chapter 3 (The End)
${link("1")}
Part 2
${link("2")}
`.trim();
  const sections = parseToc(text);
  assertEqual(sections[0].name, "Chapter 3 (The End)", "chapter with subtitle");
  assertEqual(sections[1].name, "Part 2", "part without subtitle");
}

console.log("Discord paste word-joiners before links");
{
  // Real Discord copies often prefix links with U+2060 WORD JOINER (one or two)
  const wj = "\u2060";
  const text = `
Session 1 (Introduction)
${wj}${wj}${link("946000000000000001")}
Session 2 (Second Steps)
${wj}${link("947000000000000001")}
Private Session 1 (Side Story)
${wj}${wj}${link("966000000000000001")}
INTERMISSION #1
${wj}${link("1306000000000000001")}
Session 87.5
${link("1284000000000000001")}
`.trim();
  const sections = parseToc(text);
  assertEqual(sections.length, 5, "parses all entries despite invisible chars");
  assertEqual(
    sections.map((s) => s.name),
    [
      "Session 1 (Introduction)",
      "Session 2 (Second Steps)",
      "Private Session 1 (Side Story)",
      "INTERMISSION #1",
      "Session 87.5",
    ],
    "titles survive Discord word-joiners before URLs"
  );
  assert(
    sections.every((s) => !s.warning),
    "no false missing-title warnings"
  );
  assert(
    sections.every((s) => !/[\u2060]/.test(s.name)),
    "names do not contain word joiners"
  );
}

console.log("multi-guild links");
{
  const text = `
Session 1 (Server A)
https://discord.com/channels/111111111111111111/222222222222222222/100

Session 2 (Server B)
https://discord.com/channels/999999999999999999/888888888888888888/200
`.trim();
  const sections = parseToc(text);
  assertEqual(sections.length, 2, "parses multi-guild TOC");
  assertEqual(sections[0].guildId, "111111111111111111", "first guild id");
  assertEqual(sections[0].channelId, "222222222222222222", "first channel id");
  assertEqual(sections[1].guildId, "999999999999999999", "second guild id");
  assertEqual(sections[1].channelId, "888888888888888888", "second channel id");
  assertEqual(sections[0].order, 0, "order preserved across guilds");
  assertEqual(sections[1].order, 1, "order 1 for second guild entry");
}

console.log("\n" + "=".repeat(40));
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
