/**
 * Unit tests for mention name resolution (pure helpers).
 * Run: npx tsx src/lib/messages.mentions.test.ts
 */
import {
  buildMentionNameMaps,
  collectMentionIdsFromText,
  resolveChannelMentionName,
  resolveUserMentionName,
} from "./messages";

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

function assertEq(actual: unknown, expected: unknown, name: string) {
  assert(
    actual === expected,
    name,
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );
}

console.log("mention resolution tests\n");

// collectMentionIdsFromText
{
  const ids = collectMentionIdsFromText(
    "hi <@42> and <@!99> in <#111> with <@&222>"
  );
  assert(ids.userIds.includes("42") && ids.userIds.includes("99"), "collect user ids");
  assert(ids.channelIds.includes("111"), "collect channel id");
  assert(ids.roleIds.includes("222"), "collect role id");
}

// resolveUserMentionName priority
{
  assertEq(
    resolveUserMentionName({
      overrideNickname: "Override",
      rawNickname: "GuildNick",
      rawGlobalName: "Global",
      rawUsername: "user1",
      authorDisplayName: "Archive",
      authorUsername: "user1",
    }),
    "Override",
    "override nick wins"
  );
  assertEq(
    resolveUserMentionName({
      overrideNickname: null,
      rawNickname: "GuildNick",
      rawGlobalName: "Global",
      authorDisplayName: "Archive",
    }),
    "GuildNick",
    "raw guild nick next"
  );
  assertEq(
    resolveUserMentionName({
      rawGlobalName: "Global",
      authorDisplayName: "Archive",
      authorUsername: "user1",
    }),
    "Global",
    "globalName before archive author"
  );
  assertEq(
    resolveUserMentionName({
      authorDisplayName: "Archive",
      authorUsername: "user1",
      rawUsername: "user1",
    }),
    "Archive",
    "archive authorDisplayName"
  );
  assertEq(
    resolveUserMentionName({ authorUsername: "user1" }),
    "user1",
    "username fallback"
  );
  assertEq(resolveUserMentionName({}), "user", "final fallback is 'user' not snowflake");
}

// resolveChannelMentionName
{
  assertEq(
    resolveChannelMentionName({ dbName: "general", rawName: "old" }),
    "general",
    "db channel name wins"
  );
  assertEq(
    resolveChannelMentionName({ dbName: null, rawName: "random" }),
    "random",
    "raw channel name"
  );
  assertEq(
    resolveChannelMentionName({ dbName: null, rawName: null }),
    "channel",
    "fallback is 'channel' not snowflake"
  );
}

// buildMentionNameMaps — section override
{
  const overrideMap = new Map([
    ["u1", { nickname: "SectionNick" }],
  ]);
  const maps = buildMentionNameMaps({
    userIds: ["u1"],
    channelIds: [],
    overrideMap,
    authorCache: new Map([
      ["u1", { displayName: "OldName", username: "user1" }],
    ]),
    channelDbNames: new Map(),
    rawMentionsList: [
      {
        users: [{ id: "u1", username: "user1", globalName: "Global" }],
      },
    ],
  });
  assertEq(maps.users["u1"], "SectionNick", "section/global override applied to mention");
}

// buildMentionNameMaps — global override when no section (same map entry)
{
  const maps = buildMentionNameMaps({
    userIds: ["u2"],
    channelIds: [],
    overrideMap: new Map([["u2", { nickname: "GlobalNick" }]]),
    authorCache: new Map(),
    channelDbNames: new Map(),
    rawMentionsList: [
      { users: [{ id: "u2", username: "user2", globalName: null }] },
    ],
  });
  assertEq(maps.users["u2"], "GlobalNick", "global override nickname on mention");
}

// buildMentionNameMaps — author in archive, not in raw.mentions
{
  const maps = buildMentionNameMaps({
    userIds: ["u3"],
    channelIds: [],
    overrideMap: new Map(),
    authorCache: new Map([
      ["u3", { displayName: "FromArchive", username: "u3name" }],
    ]),
    channelDbNames: new Map(),
    rawMentionsList: [],
  });
  assertEq(maps.users["u3"], "FromArchive", "archive authorDisplayName when no raw mention");
}

// buildMentionNameMaps — channel from DB
{
  const maps = buildMentionNameMaps({
    userIds: [],
    channelIds: ["c1"],
    overrideMap: new Map(),
    authorCache: new Map(),
    channelDbNames: new Map([["c1", "announcements"]]),
    rawMentionsList: [{ channels: [{ id: "c1", name: null }] }],
  });
  assertEq(maps.channels["c1"], "announcements", "channel name from DB");
}

// buildMentionNameMaps — raw channel null, no DB → not snowflake
{
  const maps = buildMentionNameMaps({
    userIds: [],
    channelIds: ["c2"],
    overrideMap: new Map(),
    authorCache: new Map(),
    channelDbNames: new Map(),
    rawMentionsList: [{ channels: [{ id: "c2", name: null }] }],
  });
  assertEq(maps.channels["c2"], "channel", "null raw channel is not snowflake");
  assert(maps.channels["c2"] !== "c2", "channel map value is not the id");
}

// buildMentionNameMaps — legacy string-only user entry does not show id
{
  const maps = buildMentionNameMaps({
    userIds: ["legacy"],
    channelIds: [],
    overrideMap: new Map(),
    authorCache: new Map([
      ["legacy", { displayName: "LegacyUser", username: "legacy" }],
    ]),
    channelDbNames: new Map(),
    rawMentionsList: [{ users: ["legacy"] }],
  });
  assertEq(
    maps.users["legacy"],
    "LegacyUser",
    "legacy string mention uses author cache not id"
  );
}

// buildMentionNameMaps — no data at all
{
  const maps = buildMentionNameMaps({
    userIds: ["ghost"],
    channelIds: ["ghost-ch"],
    overrideMap: new Map(),
    authorCache: new Map(),
    channelDbNames: new Map(),
    rawMentionsList: [],
  });
  assertEq(maps.users["ghost"], "user", "unknown user → user");
  assertEq(maps.channels["ghost-ch"], "channel", "unknown channel → channel");
}

// buildMentionNameMaps — raw nickname field from new extracts
{
  const maps = buildMentionNameMaps({
    userIds: ["u4"],
    channelIds: [],
    overrideMap: new Map(),
    authorCache: new Map(),
    channelDbNames: new Map(),
    rawMentionsList: [
      {
        users: [
          {
            id: "u4",
            username: "user4",
            globalName: "Global4",
            nickname: "ServerNick",
          },
        ],
      },
    ],
  });
  assertEq(maps.users["u4"], "ServerNick", "raw guild nickname preferred over globalName");
}

// Override null nickname falls through
{
  const maps = buildMentionNameMaps({
    userIds: ["u5"],
    channelIds: [],
    overrideMap: new Map([["u5", { nickname: null }]]),
    authorCache: new Map(),
    channelDbNames: new Map(),
    rawMentionsList: [
      { users: [{ id: "u5", username: "user5", globalName: "G5" }] },
    ],
  });
  assertEq(maps.users["u5"], "G5", "null override nickname falls through to globalName");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
