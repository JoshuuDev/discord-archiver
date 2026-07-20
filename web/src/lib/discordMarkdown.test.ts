import { discordMarkdownToHtml, collectEmojiIds } from "./discordMarkdown";

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function assertIncludes(html: string, needle: string, name: string) {
  assert(html.includes(needle), name, `expected to include ${JSON.stringify(needle)}\ngot: ${html}`);
}

function assertNotIncludes(html: string, needle: string, name: string) {
  assert(!html.includes(needle), name, `expected NOT to include ${JSON.stringify(needle)}\ngot: ${html}`);
}

console.log("discordMarkdown tests\n");

// Bold
{
  const html = discordMarkdownToHtml("hello **world**!");
  assertIncludes(html, "<strong>world</strong>", "bold with **");
}

// Italic asterisk
{
  const html = discordMarkdownToHtml("hello *world*!");
  assertIncludes(html, "<em>world</em>", "italic with *");
}

// Italic underscore
{
  const html = discordMarkdownToHtml("hello _world_!");
  assertIncludes(html, "<em>world</em>", "italic with _");
}

// Underline
{
  const html = discordMarkdownToHtml("hello __world__!");
  assertIncludes(html, "<u>world</u>", "underline with __");
}

// Strike
{
  const html = discordMarkdownToHtml("hello ~~world~~!");
  assertIncludes(html, "<s>world</s>", "strikethrough");
}

// Lone underscore spacing → blank line (Discord hack, not visible "_")
{
  const html = discordMarkdownToHtml("line1\n_\nline2");
  assertNotIncludes(html, "<em>", "lone _ line is not italic");
  assertIncludes(html, "discord-blank-line", "lone _ becomes blank line");
  assertNotIncludes(html, ">_<", "lone _ not shown as text");
  // Visible underscore text should not appear as content between lines
  assert(
    !html.includes("line1<br/>_<br/>") && !html.includes("line1<br/>_\n"),
    "lone _ not rendered as character"
  );
}

// _ _ spacing line → empty space like Discord
{
  const html = discordMarkdownToHtml("a\n_ _\nb");
  assertNotIncludes(html, "<em>", "_ _ spacing line is not italic");
  assertIncludes(html, "discord-blank-line", "_ _ becomes blank line");
  assertNotIncludes(html, "_ _", "_ _ underscores not visible");
}

// Code protects bold
{
  const html = discordMarkdownToHtml("use `**not bold**` please");
  assertIncludes(html, "<code>", "inline code present");
  assertNotIncludes(html, "<strong>", "bold inside code not rendered");
}

// Code block
{
  const html = discordMarkdownToHtml("```js\nconst x = 1\n```");
  assertIncludes(html, "discord-codeblock", "code block class");
  assertIncludes(html, "const x = 1", "code content");
}

// Multiline code: first line "Connection" must stay in the body (not eaten as lang)
{
  const html = discordMarkdownToHtml("```\nConnection\nrefused\n```");
  assertIncludes(html, "Connection", "Connection preserved in fenced body");
  assertIncludes(html, "refused", "rest of fence preserved");
}

// Single-line fence ```Connection``` — whole thing is code, not language
{
  const html = discordMarkdownToHtml("```Connection```");
  assertIncludes(html, "Connection", "single-line fence keeps Connection");
}

// Language tag on its own line is ok; body still full
{
  const html = discordMarkdownToHtml("```text\nConnection\n```");
  assertIncludes(html, "Connection", "Connection after language line");
}

// Spoiler
{
  const html = discordMarkdownToHtml("secret ||hidden|| text");
  assertIncludes(html, "discord-spoiler", "spoiler class");
  assertIncludes(html, "hidden", "spoiler content");
}

// Custom emoji
{
  const html = discordMarkdownToHtml("hi <:wave:12345>");
  assertIncludes(html, "discord-emoji", "emoji img class");
  assertIncludes(html, "12345", "emoji id in url");
}

// Animated emoji
{
  const html = discordMarkdownToHtml("<a:spin:99>");
  assertIncludes(html, ".gif", "animated emoji uses gif");
}

// Mentions
{
  const html = discordMarkdownToHtml("hey <@42>", { userNames: { "42": "Alice" } });
  assertIncludes(html, "@Alice", "user mention name");
  assertIncludes(html, "discord-mention", "mention class");
}

// Channel mention with map
{
  const html = discordMarkdownToHtml("see <#99>", {
    channelNames: { "99": "general" },
  });
  assertIncludes(html, "#general", "channel mention name");
  assertIncludes(html, "discord-mention-channel", "channel mention class");
  assertNotIncludes(html, "#99", "channel mention does not show snowflake as label");
}

// Missing mention maps → generic labels, not snowflake or raw token
{
  const html = discordMarkdownToHtml("hey <@123456789012345678> in <#987654321098765432>");
  assertIncludes(html, "@user", "missing user map falls back to @user");
  assertIncludes(html, "#channel", "missing channel map falls back to #channel");
  assertNotIncludes(html, "<@123456789012345678>", "raw user token not left in output");
  assertNotIncludes(html, "<#987654321098765432>", "raw channel token not left in output");
  // Visible label should not be the snowflake itself
  assertNotIncludes(html, ">@123456789012345678<", "user snowflake not used as label");
  assertNotIncludes(html, ">#987654321098765432<", "channel snowflake not used as label");
}

// Masked link
{
  const html = discordMarkdownToHtml("[click](https://example.com)");
  assertIncludes(html, 'href="https://example.com"', "masked link href");
  assertIncludes(html, "click", "masked link label");
}

// Autolink
{
  const html = discordMarkdownToHtml("see https://example.com/path");
  assertIncludes(html, 'href="https://example.com/path"', "autolink");
}

// Blockquote
{
  const html = discordMarkdownToHtml("> quoted");
  assertIncludes(html, "discord-quote", "blockquote");
  assertIncludes(html, "quoted", "quote body");
}

// Escape HTML
{
  const html = discordMarkdownToHtml("<script>alert(1)</script>");
  assertNotIncludes(html, "<script>", "raw script escaped");
  assertIncludes(html, "&lt;script&gt;", "escaped entities");
}

// Bold + italic combo patterns
{
  const html = discordMarkdownToHtml("**bold** and _ital_");
  assertIncludes(html, "<strong>bold</strong>", "bold in combo");
  assertIncludes(html, "<em>ital</em>", "italic in combo");
}

// collectEmojiIds
{
  const ids = collectEmojiIds("a <:x:1> b <a:y:2> c <:x:1>");
  assert(ids.includes("1") && ids.includes("2"), "collectEmojiIds finds both");
}

// Nested: code fence with **
{
  const html = discordMarkdownToHtml("before\n```\n**nope**\n```\nafter **yes**");
  assertIncludes(html, "<strong>yes</strong>", "bold after fence");
  // inside fence should be escaped text not strong
  const codeIdx = html.indexOf("discord-codeblock");
  const afterCode = html.indexOf("after");
  const mid = html.slice(codeIdx, afterCode);
  assert(!mid.includes("<strong>"), "no strong inside fence");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
