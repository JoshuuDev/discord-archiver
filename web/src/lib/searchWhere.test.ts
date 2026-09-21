import assert from "node:assert/strict";
import { buildSearchWhere, type ResolvedForWhere } from "./searchWhere";
import { parseSearchQuery } from "./searchQuery";

const empty: ResolvedForWhere = {
  authorIds: [],
  mentionIds: [],
  presetSplitScopes: [],
  presetSpeakerScopes: [],
  filenameMatchIds: [],
};
const json = (w: unknown) => JSON.stringify(w);
const whereFor = (
  q: string,
  resolved: ResolvedForWhere = empty,
  opts: { sectionId?: string | null; isAdmin: boolean } = { isAdmin: true }
) => json(buildSearchWhere(parseSearchQuery(q), resolved, opts));

// Messages outside sessions are unreachable; an explicit section scopes instead.
assert.ok(whereFor("dragon").includes('"sectionId":{"not":null}'), "orphans excluded by default");
assert.ok(whereFor("dragon", empty, { isAdmin: true, sectionId: "sec1" }).includes('"sectionId":"sec1"'), "section scoping");

// Free text matches message content and attachment filenames only — never names.
const keyword = whereFor("aurora");
assert.ok(keyword.includes('"content"'), "keyword matches content");
assert.ok(
  !keyword.includes("filename"),
  "with no filename matches the keyword clause stays a lone content filter (keeps the trigram index usable)"
);
const keywordFilename = whereFor("map", { ...empty, filenameMatchIds: ["m9"] });
assert.ok(
  keywordFilename.includes('"filename"') === false && keywordFilename.includes('"m9"'),
  "filename matches are injected as message ids instead of an EXISTS subplan"
);
assert.ok(!keyword.includes("authorUsername"), "free text must not search usernames");
assert.ok(!keyword.includes("authorDisplayName"), "free text must not search display names");

// Every has: filter is a SQL clause now (previously applied after a 2,500-row window).
assert.ok(whereFor("has:link").includes("https://") && whereFor("has:link").includes("http://"), "has:link");
assert.ok(whereFor("has:embed").includes('"hasEmbeds":true'), "has:embed");
assert.ok(whereFor("has:file").includes('"hasAttachments":true'), "has:file");
assert.ok(whereFor("has:image").includes('"isImage":true'), "has:image");
assert.ok(whereFor("has:video").includes('"startsWith":"video/"'), "has:video");
assert.ok(whereFor("has:sound").includes('"startsWith":"audio/"'), "has:sound");
assert.ok(whereFor("has:sticker").includes("stickers"), "has:sticker");
assert.ok(whereFor("has:poll").includes("poll"), "has:poll");

// from: / mentions: / character: use the ids the resolver produced.
assert.ok(whereFor("from:nobody").includes('"authorId":{"in":[]}'), "unresolved from: matches nothing");
assert.ok(
  whereFor("from:alice", { ...empty, authorIds: ["u1"] }).includes('"in":["u1"]'),
  "resolved from: author id"
);

const mentions = whereFor("mentions:alice", { ...empty, mentionIds: ["u2"] });
assert.ok(mentions.includes("<@u2>") && mentions.includes("<@!u2>"), "mentions become content tokens");
assert.ok(whereFor("mentions:nobody").includes('"id":{"in":[]}'), "unresolved mentions: matches nothing");

const character = whereFor("character:Wizard", {
  ...empty,
  presetSplitScopes: [{ sectionId: "s1", discordUserId: "u1" }],
  presetSpeakerScopes: [
    { sectionId: "s2", chapterId: null, discordUserId: "u2" },
    { sectionId: null, chapterId: "c1", discordUserId: "u3" },
    { sectionId: null, chapterId: null, discordUserId: "u4" },
  ],
});
assert.ok(character.includes('"sectionId":"s1"'), "split scope narrows by section");
assert.ok(character.includes('"sectionId":"s2"'), "section speaker scope");
assert.ok(character.includes('"chapterId":"c1"'), "campaign speaker scope");
assert.ok(character.includes('"authorId":"u4"'), "global speaker scope");
assert.ok(whereFor("character:Wizard").includes('"id":{"in":[]}'), "unresolved character: matches nothing");

// Hidden messages are filtered for everyone except admins.
const anonymous = whereFor("x", empty, { isAdmin: false });
assert.ok(anonymous.includes("contentOverride"), "hidden guard present for non-admins");
assert.ok(anonymous.includes('"hidden":false'), "visible override branch");
assert.ok(!whereFor("x").includes("contentOverride"), "no hidden guard for admins");

// Dates and channels.
const dated = whereFor("before:2024-06-01 in:#general");
assert.ok(dated.includes('"lt"'), "before: becomes a createdAt bound");
assert.ok(dated.includes('"name":{"contains":"general"'), "in: by channel name");
assert.ok(whereFor("in:1234567").includes('"channelId":"1234567"'), "in: by channel id");

console.log("searchWhere: ok");
