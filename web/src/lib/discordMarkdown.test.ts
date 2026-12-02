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
  // Content may be split by hljs spans; check pieces
  assertIncludes(html, "const", "code keyword present");
  assertIncludes(html, " x = ", "code body fragment");
  assertNotIncludes(html, "discord-codeblock-lang", "language label not shown by default");
  assertIncludes(html, "hljs", "hljs class present");
}

// JS highlight tokens
{
  const html = discordMarkdownToHtml("```js\nconst x = 1;\n```");
  assertIncludes(html, "hljs-keyword", "js keywords highlighted");
  assertNotIncludes(html, "discord-codeblock-lang", "no lang chrome on js");
}

// Language label when setting enabled
{
  const html = discordMarkdownToHtml("```js\nconst x = 1\n```", {
    showLanguageLabels: true,
  });
  assertIncludes(html, "discord-codeblock-lang", "language label shown when enabled");
  assertIncludes(html, ">js<", "lang token in label");
}

// ANSI colored code block
{
  const esc = "\u001b";
  const html = discordMarkdownToHtml(
    "```ansi\n" + esc + "[34;40mBlue on dark" + esc + "[0m\n```"
  );
  assertIncludes(html, "Blue on dark", "ansi text preserved");
  assertIncludes(html, "ansi-fg-34", "ansi fg blue class");
  assertIncludes(html, "ansi-bg-40", "ansi bg class");
  assertNotIncludes(html, "[34;40m", "raw escape params not shown");
  assertNotIncludes(html, "discord-codeblock-lang", "no ansi lang label");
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

// Links with & are escaped exactly once (was "&amp;amp;", which broke query strings)
{
  const html = discordMarkdownToHtml("https://example.com/?a=1&b=2");
  assertIncludes(html, 'href="https://example.com/?a=1&amp;b=2"', "autolink & escaped once in href");
  assertIncludes(html, ">https://example.com/?a=1&amp;b=2</a>", "autolink & escaped once in text");
  assertNotIncludes(html, "&amp;amp;", "autolink not double-escaped");
}
{
  const html = discordMarkdownToHtml("[watch](https://www.youtube.com/watch?v=abc&t=42&list=PL1)");
  assertIncludes(
    html,
    'href="https://www.youtube.com/watch?v=abc&amp;t=42&amp;list=PL1"',
    "masked link keeps &t= and &list="
  );
  assertNotIncludes(html, "&amp;amp;", "masked link not double-escaped");
}
{
  const html = discordMarkdownToHtml("<https://example.com/?a=1&b=2>");
  assertIncludes(html, 'href="https://example.com/?a=1&amp;b=2"', "angle-bracket link href");
  assertNotIncludes(html, "&amp;gt", "angle-bracket link does not swallow >");
  assertNotIncludes(html, "&lt;", "angle-bracket link drops the brackets");
}
{
  const html = discordMarkdownToHtml('https://example.com/a"onmouseover="x');
  assertNotIncludes(html, '"onmouseover', "quote in URL cannot break out of href");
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

// Headings
{
  const html = discordMarkdownToHtml("# Big\n## Medium\n### Small");
  assertIncludes(html, 'class="discord-h1"', "h1 class");
  assertIncludes(html, 'class="discord-h2"', "h2 class");
  assertIncludes(html, 'class="discord-h3"', "h3 class");
  assertIncludes(html, "Big", "h1 text");
  assertIncludes(html, "Medium", "h2 text");
  assertIncludes(html, "Small", "h3 text");
}

// Subtext
{
  const html = discordMarkdownToHtml("-# fine print");
  assertIncludes(html, "discord-subtext", "subtext class");
  assertIncludes(html, "fine print", "subtext body");
}

// Unordered list
{
  const html = discordMarkdownToHtml("- one\n- two\n* three");
  assertIncludes(html, "<ul", "unordered list tag");
  assertIncludes(html, "<li>one</li>", "ul item one");
  assertIncludes(html, "<li>two</li>", "ul item two");
  assertIncludes(html, "<li>three</li>", "ul item three");
}

// Ordered list
{
  const html = discordMarkdownToHtml("1. first\n2. second");
  assertIncludes(html, "<ol", "ordered list tag");
  assertIncludes(html, "<li>first</li>", "ol first");
  assertIncludes(html, "<li>second</li>", "ol second");
}

// Nested list by indent
{
  const html = discordMarkdownToHtml("- parent\n  - child");
  assertIncludes(html, "<ul", "nested list outer");
  assertIncludes(html, "parent", "parent item");
  assertIncludes(html, "child", "child item");
  assert(
    (html.match(/<ul/g) || []).length >= 2,
    "nested list has inner ul"
  );
}

// Heading must have space after #
{
  const html = discordMarkdownToHtml("#notheading");
  assertNotIncludes(html, "discord-h1", "no space after # is not heading");
}

// Mid-line # is not a heading
{
  const html = discordMarkdownToHtml("say # not heading");
  assertNotIncludes(html, "discord-h1", "mid-line hash not heading");
}

// Code with HTML is escaped (no raw script tags from body)
{
  const html = discordMarkdownToHtml("```\n<script>x</script>\n```");
  assertNotIncludes(html, "<script>", "script tag escaped in code");
  assertIncludes(html, "&lt;script&gt;", "script entities in code");
}

// Out-of-range timestamps render without throwing
for (const tag of ["<t:99999999999999>", "<t:-99999999999999:R>"]) {
  let html = "";
  let threw = false;
  try {
    html = discordMarkdownToHtml(tag);
  } catch {
    threw = true;
  }
  assert(!threw, `out-of-range timestamp ${tag} does not throw`);
  assertIncludes(html, 'class="discord-timestamp" title=""', `out-of-range timestamp ${tag} has empty title`);
}
{
  const html = discordMarkdownToHtml("<t:0>");
  assertIncludes(html, 'title="1970-01-01T00:00:00.000Z"', "valid timestamp keeps ISO title");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
