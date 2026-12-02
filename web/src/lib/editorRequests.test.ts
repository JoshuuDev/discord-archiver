import assert from "node:assert/strict";
import {
  editRevertSchema,
  messageOverrideClearSchema,
  messageOverrideSchema,
  readJsonBody,
  speakerDeleteSchema,
  speakerUpsertSchema,
  splitCreateSchema,
  splitDeleteSchema,
  splitUpdateSchema,
  tocSubmitSchema,
  validateBody,
} from "./editorRequests";

const jsonReq = (body: string | undefined) =>
  new Request("http://localhost/api/editor/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

function ok<T>(r: { ok: true; data: T } | { ok: false; error: string }): T {
  if (!r.ok) assert.fail(`expected ok, got: ${r.error}`);
  return r.data;
}

function rejects(
  r: { ok: true } | { ok: false; status: number; error: string },
  field: string,
  msg: string
) {
  assert.equal(r.ok, false, msg);
  if (r.ok) return;
  assert.equal(r.status, 400, msg);
  assert.match(r.error, new RegExp(`^Invalid request body: ${field}:`), msg);
}

async function main() {
  // ── What the clients send today is accepted unchanged ──────────────────

  // EditSpeakerModal save (avatarKey dropped by JSON.stringify when undefined).
  const speaker = ok(
    validateBody(speakerUpsertSchema, {
      discordUserId: "123",
      scope: "section",
      sectionId: "sec1",
      nickname: null,
      characterPresetId: null,
      baseSectionVersion: 4,
      baseChapterVersion: null,
      baseGlobalVersion: 0,
    })
  );
  assert.equal(speaker.discordUserId, "123");
  assert.equal(speaker.avatarKey, undefined, "absent avatarKey stays undefined (keep existing)");
  assert.equal(speaker.nickname, null, "null nickname stays null (clear)");

  // EditSpeakerModal remove.
  ok(validateBody(speakerDeleteSchema, { id: "o1", baseSectionVersion: null }));

  // SeparateCharacterFlow create/patch body (same body for both).
  const splitBody = {
    sectionId: "sec1",
    discordUserId: "123",
    ranges: [
      { startMessageId: "10", endMessageId: "20" },
      { startMessageId: "30", endMessageId: "30" },
    ],
    nickname: "Alice",
    avatarKey: "users/123/a.png",
    characterPresetId: null,
    baseSectionVersion: 2,
  };
  assert.equal(ok(validateBody(splitCreateSchema, splitBody)).ranges?.length, 2);
  const patch = ok(validateBody(splitUpdateSchema, splitBody));
  assert.equal(
    (patch as Record<string, unknown>).sectionId,
    undefined,
    "unknown keys are stripped, not rejected"
  );
  // Legacy single-range create payload.
  ok(
    validateBody(splitCreateSchema, {
      sectionId: "sec1",
      discordUserId: "123",
      nickname: "Alice",
      startMessageId: "10",
      endMessageId: "20",
    })
  );

  // MessageList hide / edit content / clear.
  ok(validateBody(messageOverrideSchema, { messageId: "m1", sectionId: "s", hidden: true, baseSectionVersion: 1 }));
  ok(validateBody(messageOverrideSchema, { messageId: "m1", sectionId: "s", content: "hi", hidden: false }));
  ok(validateBody(messageOverrideClearSchema, { messageId: "m1" }));

  // RecentEditsPanel revert.
  ok(validateBody(editRevertSchema, { editEventId: "e1" }));

  // TocForm submit (ParsedSection[] from lib/toc.ts).
  const toc = ok(
    validateBody(tocSubmitSchema, {
      sections: [
        { name: "One", messageId: "1", channelId: "c", guildId: "g", rawLink: "https://x", order: 0 },
        { name: "Two", messageId: null, channelId: null, guildId: null, rawLink: null, order: 1, warning: "no link" },
        { name: "NaN order", messageId: "2", channelId: "c", guildId: "g", rawLink: null, order: null },
      ],
    })
  );
  assert.equal(toc.sections.length, 3);

  // ── Wrong types become a 400 that names the field ──────────────────────

  rejects(validateBody(speakerUpsertSchema, { discordUserId: 123 }), "discordUserId", "numeric discordUserId");
  rejects(validateBody(speakerUpsertSchema, { discordUserId: "1", nickname: {} }), "nickname", "object nickname");
  rejects(validateBody(speakerUpsertSchema, { discordUserId: "1", baseGlobalVersion: "3" }), "baseGlobalVersion", "string version");
  rejects(validateBody(speakerUpsertSchema, { discordUserId: "1", baseSectionVersion: 1.5 }), "baseSectionVersion", "fractional version");
  rejects(validateBody(speakerUpsertSchema, {}), "discordUserId", "missing discordUserId");
  rejects(validateBody(speakerDeleteSchema, { id: ["o1"] }), "id", "array id");
  rejects(
    validateBody(splitCreateSchema, { ...splitBody, ranges: [{ startMessageId: 10, endMessageId: "20" }] }),
    "ranges\\.0\\.startMessageId",
    "nested range path is reported"
  );
  rejects(validateBody(splitCreateSchema, { ...splitBody, ranges: "10-20" }), "ranges", "ranges not an array");
  rejects(validateBody(splitCreateSchema, { ...splitBody, nickname: null }), "nickname", "null nickname on create");
  rejects(validateBody(splitUpdateSchema, { avatarKey: 5 }), "avatarKey", "numeric avatarKey");
  rejects(validateBody(messageOverrideSchema, { messageId: "m1", hidden: "yes" }), "hidden", "string hidden");
  rejects(validateBody(messageOverrideSchema, { messageId: "m1", content: 42 }), "content", "numeric content");
  rejects(validateBody(editRevertSchema, { editEventId: 7 }), "editEventId", "numeric editEventId");
  rejects(validateBody(tocSubmitSchema, { sections: "nope" }), "sections", "sections not an array");
  rejects(validateBody(tocSubmitSchema, { sections: [{ name: 1, messageId: null, channelId: null }] }), "sections\\.0\\.name", "toc entry name");

  // A body that is JSON but not an object.
  const nullBody = validateBody(editRevertSchema, null);
  assert.equal(nullBody.ok, false, "null body");
  if (!nullBody.ok) assert.match(nullBody.error, /^Invalid request body: /);

  // ── readJsonBody: transport-level failures are 400s too ────────────────

  const good = await readJsonBody(jsonReq(JSON.stringify({ editEventId: "e1" })), editRevertSchema);
  assert.deepEqual(ok(good), { editEventId: "e1" });

  const malformed = await readJsonBody(jsonReq("{not json"), editRevertSchema);
  assert.deepEqual(malformed, { ok: false, status: 400, error: "Request body is not valid JSON" });

  const empty = await readJsonBody(jsonReq(undefined), editRevertSchema);
  assert.deepEqual(empty, { ok: false, status: 400, error: "Request body is required" });

  const wrongType = await readJsonBody(jsonReq(JSON.stringify({ editEventId: 1 })), editRevertSchema);
  rejects(wrongType, "editEventId", "readJsonBody passes schema errors through");

  // Split DELETE: body is optional.
  const noBody = await readJsonBody(jsonReq(undefined), splitDeleteSchema, { allowEmpty: true });
  assert.deepEqual(ok(noBody), {});
  const withVersion = await readJsonBody(jsonReq(JSON.stringify({ baseSectionVersion: 3 })), splitDeleteSchema, { allowEmpty: true });
  assert.equal(ok(withVersion).baseSectionVersion, 3);
  const badVersion = await readJsonBody(jsonReq(JSON.stringify({ baseSectionVersion: "3" })), splitDeleteSchema, { allowEmpty: true });
  rejects(badVersion, "baseSectionVersion", "split DELETE still checks a body that is present");

  console.log("editorRequests tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
