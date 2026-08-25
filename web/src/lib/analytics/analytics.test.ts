import assert from "node:assert/strict";
import {
  classifyDeviceType,
  classifyPath,
  dailySalt,
  hashIp,
  isBotUa,
  matchBotUa,
  parseCaddyLine,
} from "./logParse";
import { matchCrawlerIp } from "./botIps";
import { classifyNetwork } from "./networkType";
import { cidrToRange, ipv4ToInt, ipv6ToBigInt } from "./cidr";
import { normalizeQuery } from "./searchEvents";
import { computeHourly, dayKey, hourKey, isPublicPageView } from "./traffic";
import { hashFirstLine, ingestStartFor, lineToPageView, seenArchiveHashes } from "./ingest";

// --- parseCaddyLine: valid line ---
const VALID = `{"level":"info","ts":1786420816.2706532,"logger":"http.log.access.log0","msg":"handled request","request":{"remote_ip":"203.0.113.10","remote_port":"43154","client_ip":"203.0.113.10","proto":"HTTP/2.0","method":"GET","host":"archive.example.com","uri":"/archive/section/abc123?x=1","headers":{"Referer":["https://discord.com/channels/1"],"User-Agent":["Mozilla/5.0 Firefox/152.0"]}},"bytes_read":0,"user_id":"","duration":0.010702548,"size":6955,"status":200}`;

{
  const p = parseCaddyLine(VALID);
  assert.ok(p, "parses valid line");
  assert.equal(p!.path, "/archive/section/abc123", "query stripped from path");
  assert.equal(p!.query, "x=1", "query kept");
  assert.equal(p!.remoteIp, "203.0.113.10");
  assert.equal(p!.referer, "https://discord.com/channels/1");
  assert.equal(p!.userAgent, "Mozilla/5.0 Firefox/152.0");
  assert.equal(p!.status, 200);
  assert.equal(p!.size, 6955);
  assert.ok(Math.abs(p!.durationMs! - 10.7) < 0.01, "duration converted to ms");
  assert.equal(p!.ts.toISOString().slice(0, 10), "2026-08-11", "ts decoded");
}

// --- parseCaddyLine: garbage / partial lines never throw, return null ---
assert.equal(parseCaddyLine(""), null);
assert.equal(parseCaddyLine("   \n"), null);
assert.equal(parseCaddyLine("not json"), null);
assert.equal(parseCaddyLine('{"level":"info"}'), null, "missing request");
assert.equal(parseCaddyLine('{"ts":"bad","request":{"uri":"/x"}}'), null, "bad ts");
assert.equal(parseCaddyLine(VALID.slice(0, 60)), null, "truncated mid-line");
{
  const p = parseCaddyLine('{"ts":1786420816.2,"msg":"handled request","request":{"uri":"/archive"}}');
  assert.ok(p, "tolerates missing optional fields");
  assert.equal(p!.status, 0, "status defaults to 0");
  assert.equal(p!.path, "/archive");
}
assert.equal(
  parseCaddyLine('{"ts":1786420816.2,"msg":"NOP","request":{"uri":"/robots.txt"}}'),
  null,
  "NOP (no response) entries are not pageviews"
);

// --- classifyPath ---
assert.deepEqual(classifyPath("/archive"), { routeType: "home", sectionId: null, messageId: null });
assert.deepEqual(classifyPath("/archive/"), { routeType: "home", sectionId: null, messageId: null });
assert.deepEqual(classifyPath("/archive/section/sec123"), {
  routeType: "section",
  sectionId: "sec123",
  messageId: null,
});
assert.equal(classifyPath("/archive/terms").routeType, "legal");
assert.equal(classifyPath("/archive/privacy").routeType, "legal");
assert.equal(classifyPath("/archive/contact").routeType, "legal");
assert.equal(classifyPath("/archive/admin/analytics").routeType, "admin");
assert.equal(classifyPath("/archive/editor").routeType, "editor");
assert.equal(classifyPath("/archive/api/search?q=x").routeType, "api");
assert.equal(classifyPath("/archive/_next/static/chunks/abc.js").routeType, "skip");
assert.deepEqual(classifyPath("/files/messages/123456789012345678/abc.png"), {
  routeType: "file",
  sectionId: null,
  messageId: "123456789012345678",
});
assert.equal(classifyPath("/files/avatars/xyz.png").routeType, "file");
assert.equal(classifyPath("/favicon.ico").routeType, "other");
assert.equal(
  classifyPath("/").routeType,
  "home",
  "Caddy rewrites / to /archive — the public homepage is logged as /"
);

// RSC noise: query is stripped before classification
{
  const p = parseCaddyLine(VALID.replace("?x=1", "?_rsc=pfWg1qw4uMxqj7N2"));
  assert.equal(p!.path, "/archive/section/abc123", "RSC query stripped");
}

// --- Prefetch detection: Next.js <Link> prefetches are NOT pageviews ---
const PREFETCH = VALID.replace(
  `"headers":{"Referer"`,
  `"headers":{"Next-Router-Prefetch":["1"],"Referer"`
);
{
  const p = parseCaddyLine(PREFETCH);
  assert.equal(p!.isPrefetch, true, "Next-Router-Prefetch: 1 detected");
  assert.equal(
    lineToPageView(PREFETCH, "test-secret"),
    null,
    "prefetch request never becomes a PageView row"
  );
  assert.equal(parseCaddyLine(VALID)!.isPrefetch, false, "no header -> not a prefetch");
}
{
  // Real client-side navigation (RSC request WITHOUT Next-Router-Prefetch)
  // must still count — the header is the precise prefetch signal.
  const nav = VALID.replace(
    `"headers":{"Referer"`,
    `"headers":{"Rsc":["1"],"Sec-Fetch-Dest":["empty"],"Referer"`
  );
  assert.equal(parseCaddyLine(nav)!.isPrefetch, false, "RSC navigation is not a prefetch");
  const row = lineToPageView(nav, "test-secret");
  assert.ok(row, "real RSC navigation still becomes a PageView row");
  assert.equal(row!.routeType, "section");
}
{
  // Plain document load stays a view.
  const row = lineToPageView(VALID, "test-secret");
  assert.ok(row, "plain navigation becomes a PageView row");
  assert.equal(row!.routeType, "section");
}

// --- ingestStartFor: live truncation-aware, archives by name+size ---
{
  const state = new Map<string, number>([
    ["access.log", 1234],
    ["access.log.1.gz", 99],
  ]);
  assert.equal(ingestStartFor("access.log", state, 5000), 1234, "live tails from its watermark");
  assert.equal(
    ingestStartFor("access.log", state, 100),
    0,
    "live file truncated by logrotate copytruncate → restart at 0"
  );
  assert.equal(ingestStartFor("access.log", new Map(), 5000), 0, "live first run starts at 0");
  assert.equal(
    ingestStartFor("access.log.1.gz", state, 99),
    -1,
    "same archive name+size → already ingested"
  );
  assert.equal(
    ingestStartFor("access.log.1.gz", state, 42),
    0,
    "archive name recycled with different bytes → re-read (hash dedup decides)"
  );
  assert.equal(ingestStartFor("access.log.2.gz", state, 10), 0, "unseen archive ingested from 0");
  assert.equal(
    ingestStartFor("access.log", state, 5000, true),
    0,
    "live first-line hash changed (copytruncate grew past old watermark) → restart at 0"
  );
  assert.equal(
    ingestStartFor("access.log", state, 5000, false),
    1234,
    "same first line → still tail from watermark"
  );
}

// --- seenArchiveHashes: dedup set from state rows, nulls ignored ---
{
  const hashes = seenArchiveHashes([
    { contentHash: "aaa" },
    { contentHash: "bbb" },
    { contentHash: null },
    { contentHash: "aaa" },
  ]);
  assert.equal(hashes.size, 2, "nulls skipped, duplicates collapsed");
  assert.ok(hashes.has("aaa") && hashes.has("bbb"), "hashes present");
}

// --- isBotUa ---
assert.equal(isBotUa("Mozilla/5.0 (X11; Linux x86_64; rv:152.0) Gecko/20100101 Firefox/152.0"), false);
assert.equal(isBotUa("Discordbot/2.0 (+https://discord.com)"), true);
assert.equal(isBotUa("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
assert.equal(isBotUa("curl/8.5.0"), true);
assert.equal(isBotUa(null), true, "missing UA counts as a bot (scripts don't send one)");
assert.equal(isBotUa(""), true, "empty UA counts as a bot");

// --- matchBotUa (named rules, first match wins) ---
assert.equal(
  matchBotUa("Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"),
  "gptbot"
);
assert.equal(matchBotUa("Mozilla/5.0; ChatGPT-User/1.0"), "openai");
assert.equal(
  matchBotUa("Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)"),
  "claude"
);
assert.equal(
  matchBotUa("Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai)"),
  "perplexitybot"
);
assert.equal(
  matchBotUa("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36"),
  "headless",
  "headless Chrome UA"
);
assert.equal(matchBotUa("Discordbot/2.0 (+https://discord.com)"), "discordbot");
assert.equal(matchBotUa("curl/8.5.0"), "curl");
assert.equal(matchBotUa("python-requests/2.31.0"), "python-requests");
assert.equal(matchBotUa("node-fetch/3.3.2"), "node-fetch");
assert.equal(
  matchBotUa("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"),
  null,
  "real Chrome UA is not a bot"
);
assert.equal(
  matchBotUa("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"),
  null,
  "real iPhone Safari UA is not a bot"
);
assert.equal(matchBotUa(null), null);

// --- matchCrawlerIp (published crawler ranges) ---
assert.equal(matchCrawlerIp("66.249.66.1"), "googlebot", "Googlebot common range (v4)");
assert.equal(matchCrawlerIp("157.55.39.10"), "bingbot", "Bingbot range");
assert.equal(matchCrawlerIp("104.210.140.129"), "openai", "OpenAI searchbot range");
assert.equal(matchCrawlerIp("17.22.237.5"), "applebot", "Applebot range");
assert.equal(matchCrawlerIp("2001:4860:4801:10::1"), "googlebot", "Googlebot range (v6)");
assert.equal(matchCrawlerIp("8.8.8.8"), null, "resolver IP is not a crawler");
assert.equal(matchCrawlerIp("1.1.1.1"), null);
assert.equal(matchCrawlerIp("2001:db8::1"), null, "unpublished v6 range");
assert.equal(matchCrawlerIp(""), null);
assert.equal(matchCrawlerIp("not-an-ip"), null);
assert.equal(matchCrawlerIp("66.249.66.999"), null, "invalid octet");
assert.equal(matchCrawlerIp(null), null);

// --- cidr.ts primitives ---
assert.equal(ipv4ToInt("66.249.66.1"), 1123631617, "v4 to uint32 (0x42F94201)");
assert.equal(ipv4ToInt("256.1.1.1"), null, "octet overflow");
assert.equal(ipv6ToBigInt("::1"), BigInt(1), "v6 ::1");
assert.equal(ipv6ToBigInt("2001:db8::1") !== null, true, "v6 compressed parse");
assert.equal(ipv6ToBigInt("garbage"), null);
{
  const r = cidrToRange("10.0.0.0/8");
  assert.ok(r, "cidr parses");
  assert.equal(r!.start, BigInt(0x0a000000), "cidr start");
  assert.equal(r!.end, BigInt(0x0affffff), "cidr end (10.255.255.255)");
}
assert.equal(cidrToRange("no-slash"), null);
assert.equal(cidrToRange("1.2.3.4/33"), null, "bits > 32 rejected");

// --- classifyNetwork (snapshot lists; example IPs from the 2026-08-11 snapshot) ---
assert.equal(classifyNetwork("102.130.113.9"), "tor", "Tor exit example from snapshot");
assert.equal(classifyNetwork("102.128.164.5"), "proxy", "VPN range example (102.128.164.0/23)");
assert.equal(classifyNetwork("3.0.0.1"), "hosting", "ipcat datacenter range example (3.0.0.0-3.1.255.255)");
assert.equal(classifyNetwork("8.8.8.8"), "residential", "non-listed IP defaults to residential");
assert.equal(classifyNetwork("2001:db8::1"), "residential", "unlisted v6 defaults to residential");
assert.equal(classifyNetwork(""), null, "empty IP unclassified");
assert.equal(classifyNetwork(null), null);
assert.equal(classifyNetwork("not-an-ip"), null, "invalid IP unclassified");

// --- classifyDeviceType ---
assert.equal(
  classifyDeviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"),
  "mobile",
  "iPhone Safari"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36"),
  "mobile",
  "Android phone"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"),
  "mobile",
  "Android in-app browser (Discord) carries Mobile"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.116 Mobile Safari/537.36 Edge/15.15063"),
  "mobile",
  "Windows Phone"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"),
  "tablet",
  "iPad classic UA"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"),
  "tablet",
  "iPadOS 13+ default UA (Mac-signed with Mobile token, no iPad string)"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"),
  "tablet",
  "Android tablet (no Mobile token)"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (X11; Linux x86_64; rv:152.0) Gecko/20100101 Firefox/152.0"),
  "desktop",
  "desktop Firefox"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"),
  "desktop",
  "desktop Chrome"
);
assert.equal(
  classifyDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/604.1"),
  "desktop",
  "desktop Safari has no Mobile token"
);
assert.equal(classifyDeviceType("curl/8.5.0"), "desktop", "non-browser clients fall to desktop");
assert.equal(classifyDeviceType(null), "unknown", "missing UA");
assert.equal(classifyDeviceType(""), "unknown", "empty UA");

// --- dailySalt / hashIp: stable within a day, rotate across days, distinct per ip ---
{
  const secret = "test-secret";
  const d1 = new Date("2026-08-11T04:00:00Z");
  const d1b = new Date("2026-08-11T23:00:00Z");
  const d2 = new Date("2026-08-12T01:00:00Z");
  const s1 = dailySalt(secret, d1);
  assert.equal(s1, dailySalt(secret, d1b), "same UTC day → same salt");
  assert.notEqual(s1, dailySalt(secret, d2), "next UTC day → new salt");

  const ip = "203.0.113.10";
  assert.equal(hashIp(ip, s1), hashIp(ip, s1), "same ip+day → same hash");
  assert.notEqual(hashIp(ip, s1), hashIp(ip, dailySalt(secret, d2)), "hash rotates with day");
  assert.notEqual(hashIp(ip, s1), hashIp("8.8.8.8", s1), "different ips differ");
  assert.match(hashIp(ip, s1), /^[0-9a-f]{32}$/, "32-hex-char hash");
}

// --- normalizeQuery ---
assert.equal(normalizeQuery("  Hello   World  "), "hello world");
assert.equal(normalizeQuery("Hello"), "hello");
assert.equal(normalizeQuery(""), "");
assert.equal(normalizeQuery("   "), "");
assert.equal(normalizeQuery("a".repeat(500)).length, 200, "capped at 200");

// --- hourKey / computeHourly ---
assert.equal(hourKey(new Date("2026-08-12T14:33:00Z")), "2026-08-12T14");
assert.equal(hourKey(new Date("2026-08-12T00:00:00Z")), "2026-08-12T00");

{
  const now = new Date("2026-08-12T14:33:00Z"); // inside UTC hour 14
  const h = computeHourly([], now);
  assert.equal(h.hourOfDay.length, 24);
  assert.ok(h.hourOfDay.every((n) => n === 0), "empty rows -> all-zero hourOfDay");
  assert.equal(h.last24h.length, 24, "last24h zero-filled to 24 buckets");
  assert.equal(h.last24h[0].hour, "2026-08-11T15", "oldest bucket = now - 23h");
  assert.equal(h.last24h[23].hour, "2026-08-12T14", "newest bucket = current UTC hour");
  assert.ok(h.last24h.every((b) => b.views === 0));
}

{
  const now = new Date("2026-08-12T14:33:00Z");
  const mk = (iso: string) => ({ createdAt: new Date(iso) });
  const h = computeHourly(
    [
      mk("2026-08-12T14:10:00Z"), // current hour -> last24h bucket 23 + hourOfDay[14]
      mk("2026-08-12T09:45:00Z"), // 5h back -> last24h bucket 18 + hourOfDay[9]
      mk("2026-08-12T23:59:00Z"), // NEXT hour (future) -> hourOfDay[23] only, NOT last24h
      mk("2026-08-11T13:00:00Z"), // exactly 25h back -> hourOfDay[13] only, NOT last24h
      mk("2026-08-01T14:00:00Z"), // old window row -> hourOfDay[14] only
    ],
    now
  );
  assert.equal(h.hourOfDay[14], 2, "hourOfDay counts all rows in that UTC hour");
  assert.equal(h.hourOfDay[9], 1);
  assert.equal(h.hourOfDay[23], 1);
  assert.equal(h.hourOfDay[13], 1);
  assert.equal(h.last24h[23].views, 1, "current-hour row in last24h");
  assert.equal(h.last24h[18].views, 1, "5h-back row in last24h");
  assert.equal(
    h.last24h.reduce((s, b) => s + b.views, 0),
    2,
    "future + >24h-old rows excluded from last24h"
  );
}

// --- timezone-aware bucketing ---
assert.equal(
  hourKey(new Date("2026-08-12T14:33:00Z"), "America/New_York"),
  "2026-08-12T10",
  "EDT = UTC-4"
);
assert.equal(
  hourKey(new Date("2026-01-12T14:33:00Z"), "America/New_York"),
  "2026-01-12T09",
  "EST = UTC-5"
);
assert.equal(
  dayKey(new Date("2026-08-12T02:00:00Z"), "Pacific/Kiritimati"),
  "2026-08-12",
  "+14 offset flips to next day"
);
assert.equal(
  dayKey(new Date("2026-08-12T02:00:00Z"), "America/New_York"),
  "2026-08-11",
  "NY is still the previous day"
);
assert.equal(
  hourKey(new Date("2026-03-08T07:30:00Z"), "America/New_York"),
  "2026-03-08T03",
  "DST spring-forward: 07:30Z = 03:30 EDT, h23 must not emit 24"
);
assert.equal(
  hourKey(new Date("2026-11-01T06:30:00Z"), "America/New_York"),
  "2026-11-01T01",
  "DST fall-back: 06:30Z = 01:30 EST"
);

{
  const now = new Date("2026-08-12T14:33:00Z");
  const mk = (iso: string) => ({ createdAt: new Date(iso) });
  const h = computeHourly([mk("2026-08-12T14:10:00Z")], now, "America/New_York");
  assert.equal(h.hourOfDay[10], 1, "14:10Z = 10:10 EDT -> hourOfDay[10]");
  assert.equal(h.last24h[23].hour, "2026-08-12T10", "current local hour is the newest bucket");
}

// --- public pageview filter: pages only, successful responses only ---
assert.equal(isPublicPageView({ routeType: "home", status: 200 }), true);
assert.equal(isPublicPageView({ routeType: "section", status: 304 }), true);
assert.equal(isPublicPageView({ routeType: "legal", status: 200 }), true);
assert.equal(isPublicPageView({ routeType: "file", status: 200 }), false, "images are not page views");
assert.equal(isPublicPageView({ routeType: "home", status: 308 }), false, "redirects are not page views");
assert.equal(isPublicPageView({ routeType: "api", status: 200 }), false);
assert.equal(isPublicPageView({ routeType: "other", status: 200 }), false);

{
  assert.equal(hashFirstLine(""), null);
  assert.equal(hashFirstLine("no newline"), null);
  const a = hashFirstLine("{\"ts\":1}\nrest");
  const b = hashFirstLine("{\"ts\":1}\nDIFFERENT rest");
  const c = hashFirstLine("{\"ts\":2}\nrest");
  assert.ok(a && a === b, "same first line → same hash");
  assert.ok(c && a !== c, "different first line → different hash");
}

console.log("analytics tests passed");
