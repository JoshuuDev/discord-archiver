import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Analytics v2 event handling (server side).
 *
 * The public beacon (`POST /api/events`) delivers client events — section
 * views, scroll depth, curated clicks. Views/scrolls update per-user read
 * progress (`UserSectionView`); clicks append to the raw activity stream
 * (`UserEvent`, userId null for anonymous visitors). Settings changes are
 * captured server-side in the settings PATCH route via `settingsDiff`.
 */

const eventBase = {
  sectionId: z.string().min(1).max(64).nullable().optional(),
  path: z.string().min(1).max(500).nullable().optional(),
};

export const eventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("view"),
    /** Scroll depth 0-100 (sent with scroll events; tolerated on views). */
    depth: z.number().int().min(0).max(100).nullable().optional(),
    durationMs: z.number().int().min(0).max(3_600_000).nullable().optional(),
    ...eventBase,
  }),
  z.object({
    type: z.literal("scroll"),
    /** Scroll depth 0-100. */
    depth: z.number().int().min(0).max(100).nullable().optional(),
    durationMs: z.number().int().min(0).max(3_600_000).nullable().optional(),
    ...eventBase,
  }),
  z.object({
    type: z.literal("click"),
    /** data-track key. */
    key: z.string().min(1).max(200),
    ...eventBase,
  }),
]);
export type TrackEvent = z.infer<typeof eventSchema>;

/** view | scroll variants (clicks excluded — they carry no progress data). */
export type SectionEvent = Extract<TrackEvent, { type: "view" | "scroll" }>;

export const eventBatchSchema = z.union([eventSchema, z.array(eventSchema).min(1).max(20)]);

/** 5-minute view dedupe: same user (or IP for anonymous) + section. */
const VIEW_DEDUPE_WINDOW_MS = 5 * 60_000;
const viewSeen = new Map<string, number>();

function dedupeView(key: string): boolean {
  const now = Date.now();
  const last = viewSeen.get(key);
  if (last !== undefined && now - last < VIEW_DEDUPE_WINDOW_MS) return false;
  viewSeen.set(key, now);
  if (viewSeen.size > 10_000) {
    for (const [k, t] of viewSeen) {
      if (now - t > VIEW_DEDUPE_WINDOW_MS) viewSeen.delete(k);
    }
  }
  return true;
}

async function recordSectionProgress(
  evt: SectionEvent,
  userId: string
): Promise<void> {
  const sectionId = evt.sectionId;
  if (!sectionId) return;

  const where = { userId_sectionId: { userId, sectionId } };
  const existing = await prisma.userSectionView.findUnique({ where });

  const depth = Math.max(existing?.maxScrollDepth ?? 0, evt.depth ?? 0);
  const seconds = evt.durationMs ? Math.round(evt.durationMs / 1000) : 0;

  const update: Prisma.UserSectionViewUpdateInput = {
    lastViewedAt: new Date(),
    maxScrollDepth: Math.max(existing?.maxScrollDepth ?? 0, evt.depth ?? 0),
    totalSeconds: { increment: seconds },
  };
  if (evt.type === "view") update.viewCount = { increment: 1 };

  await prisma.userSectionView.upsert({
    where,
    create: {
      userId,
      sectionId,
      viewCount: evt.type === "view" ? 1 : 0,
      maxScrollDepth: depth,
      totalSeconds: seconds,
    },
    update,
  });
}

/**
 * Apply one client event. Best-effort — never throws to the caller.
 * Anonymous views/scrolls are dropped (aggregate section popularity already
 * comes from Caddy PageView); anonymous clicks are kept (userId null).
 */
export async function handleTrackEvent(
  evt: TrackEvent,
  ctx: { userId: string | null; ip: string }
): Promise<void> {
  try {
    if (evt.type === "click") {
      await prisma.userEvent.create({
        data: {
          userId: ctx.userId,
          type: "click",
          key: evt.key ?? null,
          sectionId: evt.sectionId ?? null,
          detail: evt.path ? { path: evt.path } : undefined,
        },
      });
      return;
    }

    // view / scroll — signed-in users only
    if (!ctx.userId) return;
    if (evt.type === "view") {
      const dedupeKey = `${ctx.userId}|${evt.sectionId ?? ""}`;
      if (!dedupeView(dedupeKey)) return;
    }
    await recordSectionProgress(evt, ctx.userId);
  } catch {
    // Analytics is best-effort; never fail the page/request over a log write.
  }
}

export interface SettingsDiffEntry {
  key: string;
  before: unknown;
  after: unknown;
}

/** Recursive JSON value schema — settings values are stored in a DB Json column. */
const jsonValueSchema: z.ZodType<Prisma.InputJsonValue | null> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
);

/** Pure: list keys whose value changed between two settings objects. */
export function settingsDiff<T>(
  before: Record<string, T>,
  after: Record<string, T>
): SettingsDiffEntry[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: SettingsDiffEntry[] = [];
  for (const key of keys) {
    if (!Object.is(before[key], after[key])) {
      out.push({
        key,
        before: before[key] ?? null,
        after: after[key] ?? null,
      });
    }
  }
  return out;
}

/** Record settings changes for a signed-in user (best-effort). */
export async function recordSettingsChanges(
  userId: string,
  diffs: SettingsDiffEntry[]
): Promise<void> {
  if (diffs.length === 0) return;
  try {
    const rows: Prisma.UserEventCreateManyInput[] = [];
    for (const d of diffs) {
      const before = jsonValueSchema.safeParse(d.before);
      const after = jsonValueSchema.safeParse(d.after);
      if (!before.success || !after.success) continue;
      rows.push({
        userId,
        type: "settings_change",
        key: d.key,
        detail: { before: before.data, after: after.data },
      });
    }
    if (rows.length === 0) return;
    await prisma.userEvent.createMany({ data: rows });
  } catch {
    // best-effort
  }
}
