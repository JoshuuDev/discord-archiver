/**
 * Request-body schemas for the editor/admin write routes.
 *
 * Each route used to cast `await req.json()` to a TypeScript type, so a body
 * like `{ discordUserId: 123 }` or `{ nickname: {} }` reached Prisma and came
 * back as a 500. These schemas check the *types* at the boundary and turn a
 * bad body into a 400 that names the field. The routes keep their own
 * semantic checks (required ids, range normalization, conflicts, …) — the
 * schemas only make sure those checks see the shapes they expect.
 *
 * Field names and optionality match what the clients send today
 * (EditSpeakerModal, SeparateCharacterFlow, MessageList, RecentEditsPanel,
 * TocForm). Unknown keys are stripped, not rejected, so an older or newer
 * client sending an extra field still works.
 *
 * Only zod APIs that behave the same in zod 3 and zod 4 are used here.
 */
import { z } from "zod";

/** Overlay watermark a client last saw; null/absent = "don't check". */
const baseVersion = z.number().int().nullable().optional();
/** A nullable optional string: absent = keep, null = clear. */
const optionalNullableString = z.string().nullable().optional();

const messageRange = z.object({
  startMessageId: z.string().optional(),
  endMessageId: z.string().optional(),
});

/** POST /api/editor/speaker */
export const speakerUpsertSchema = z.object({
  discordUserId: z.string(),
  scope: z.string().optional(),
  sectionId: optionalNullableString,
  nickname: optionalNullableString,
  avatarKey: optionalNullableString,
  characterPresetId: optionalNullableString,
  baseSectionVersion: baseVersion,
  baseChapterVersion: baseVersion,
  baseGlobalVersion: baseVersion,
});

/** DELETE /api/editor/speaker */
export const speakerDeleteSchema = z.object({
  id: z.string(),
  baseSectionVersion: baseVersion,
  baseChapterVersion: baseVersion,
  baseGlobalVersion: baseVersion,
});

/**
 * POST /api/editor/splits. `ranges` is the current shape; a single
 * startMessageId/endMessageId pair is still accepted.
 */
export const splitCreateSchema = z.object({
  sectionId: z.string(),
  discordUserId: z.string(),
  nickname: z.string(),
  avatarKey: optionalNullableString,
  characterPresetId: optionalNullableString,
  baseSectionVersion: baseVersion,
  ranges: z.array(messageRange).optional(),
  startMessageId: z.string().optional(),
  endMessageId: z.string().optional(),
});

/** PATCH /api/editor/splits/[id] — every field optional. */
export const splitUpdateSchema = z.object({
  ranges: z.array(messageRange).optional(),
  startMessageId: z.string().optional(),
  endMessageId: z.string().optional(),
  nickname: z.string().optional(),
  avatarKey: optionalNullableString,
  characterPresetId: optionalNullableString,
  baseSectionVersion: baseVersion,
});

/** DELETE /api/editor/splits/[id] — the body itself may be empty. */
export const splitDeleteSchema = z.object({
  baseSectionVersion: baseVersion,
});

/** POST /api/editor/messages */
export const messageOverrideSchema = z.object({
  messageId: z.string(),
  sectionId: optionalNullableString,
  hidden: z.boolean().optional(),
  content: optionalNullableString,
  baseSectionVersion: baseVersion,
});

/** DELETE /api/editor/messages */
export const messageOverrideClearSchema = z.object({
  messageId: z.string(),
  sectionId: optionalNullableString,
  baseSectionVersion: baseVersion,
});

/** POST /api/editor/edits/revert */
export const editRevertSchema = z.object({
  editEventId: z.string(),
});

/** POST /api/admin/toc — mirrors `ParsedSection` from lib/toc.ts. */
export const tocSubmitSchema = z.object({
  sections: z.array(
    z.object({
      name: z.string(),
      messageId: z.string().nullable(),
      channelId: z.string().nullable(),
      guildId: z.string().nullable().optional(),
      rawLink: z.string().nullable().optional(),
      // JSON turns NaN into null; the route falls back to parse position.
      order: z.number().nullable().optional(),
      warning: z.string().optional(),
    })
  ),
});

/** Minimal structural view of a zod schema that works for zod 3 and zod 4. */
type BodySchema<T> = {
  safeParse(
    data: unknown
  ):
    | { success: true; data: T }
    | {
        success: false;
        error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> };
      };
};

export type BodyParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400; error: string };

/** "field: message" for the first issue, e.g. `discordUserId: Expected string, received number`. */
export function describeFirstIssue(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): string {
  const issue = issues[0];
  if (!issue) return "Invalid request body";
  const path = issue.path.map((p) => String(p)).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

/** Validate an already-decoded JSON value against a body schema. */
export function validateBody<T>(schema: BodySchema<T>, value: unknown): BodyParseResult<T> {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    status: 400,
    error: `Invalid request body: ${describeFirstIssue(result.error.issues)}`,
  };
}

/**
 * Read and validate a JSON request body. Malformed JSON and schema failures
 * both come back as `{ ok: false, status: 400 }`. With `allowEmpty`, a missing
 * body is validated as `{}` (for DELETEs whose body is optional).
 */
export async function readJsonBody<T>(
  req: Request,
  schema: BodySchema<T>,
  opts: { allowEmpty?: boolean } = {}
): Promise<BodyParseResult<T>> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, status: 400, error: "Could not read request body" };
  }
  if (text.trim() === "") {
    if (opts.allowEmpty) return validateBody(schema, {});
    return { ok: false, status: 400, error: "Request body is required" };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: "Request body is not valid JSON" };
  }
  return validateBody(schema, value);
}
