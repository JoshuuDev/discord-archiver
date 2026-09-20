import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";
import {
  bumpChapterVersion,
  bumpGlobalVersion,
  bumpSectionVersion,
  invalidateOverlayCache,
} from "@/lib/overlay";

export type CharacterPresetScope = "global" | "user";

export type CharacterPresetDto = {
  id: string;
  name: string;
  avatarKey: string | null;
  avatarUrl: string | null;
  note: string | null;
  ownerId: string | null;
  scope: CharacterPresetScope;
  pinned: boolean;
  createdById: string;
  updatedById: string;
  createdAt: Date;
  updatedAt: Date;
  usageCount?: number;
  /** Per-user usage (most used / recently used sorts) */
  userUseCount?: number;
  userLastUsedAt?: Date | null;
};

export function presetScope(ownerId: string | null | undefined): CharacterPresetScope {
  return ownerId ? "user" : "global";
}

/** True if actor can list/attach this preset (global or own). */
export function canAccessPreset(
  ownerId: string | null | undefined,
  actorId: string
): boolean {
  return ownerId == null || ownerId === actorId;
}

export function toPresetDto(
  p: {
    id: string;
    name: string;
    avatarKey: string | null;
    note: string | null;
    ownerId?: string | null;
    pinned?: boolean;
    createdById: string;
    updatedById: string;
    createdAt: Date;
    updatedAt: Date;
  },
  usageCount?: number,
  userUsage?: { useCount: number; lastUsedAt: Date | null }
): CharacterPresetDto {
  const ownerId = p.ownerId ?? null;
  const dto: CharacterPresetDto = {
    id: p.id,
    name: p.name,
    avatarKey: p.avatarKey,
    avatarUrl: getMinioUrl(p.avatarKey, "avatars"),
    note: p.note,
    ownerId,
    scope: presetScope(ownerId),
    pinned: Boolean(p.pinned),
    createdById: p.createdById,
    updatedById: p.updatedById,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
  if (usageCount !== undefined) dto.usageCount = usageCount;
  if (userUsage) {
    dto.userUseCount = userUsage.useCount;
    dto.userLastUsedAt = userUsage.lastUsedAt;
  }
  return dto;
}

/** Record that a user used a preset (selector apply / speaker save). */
export async function recordPresetUsage(
  userId: string,
  presetId: string
): Promise<void> {
  if (!userId || !presetId) return;
  await prisma.characterPresetUsage.upsert({
    where: {
      userId_presetId: { userId, presetId },
    },
    create: {
      userId,
      presetId,
      useCount: 1,
      lastUsedAt: new Date(),
    },
    update: {
      useCount: { increment: 1 },
      lastUsedAt: new Date(),
    },
  });
}

/** Load per-user usage map for presets. */
export async function userUsageForPresets(
  userId: string,
  presetIds: string[]
): Promise<Map<string, { useCount: number; lastUsedAt: Date }>> {
  const map = new Map<string, { useCount: number; lastUsedAt: Date }>();
  if (!userId || presetIds.length === 0) return map;
  const rows = await prisma.characterPresetUsage.findMany({
    where: { userId, presetId: { in: presetIds } },
  });
  for (const r of rows) {
    map.set(r.presetId, { useCount: r.useCount, lastUsedAt: r.lastUsedAt });
  }
  return map;
}

/**
 * Resolve characterPresetId for an overlay save.
 * - Explicit null clears the link
 * - Explicit valid id attaches (must exist, not deleted, and accessible to actor)
 * - Omitted: keep existing unless nick/avatar diverged from linked preset (detach)
 */
export async function resolveCharacterPresetId(opts: {
  requestPresetId: string | null | undefined;
  existingPresetId: string | null;
  nickname: string | null | undefined;
  avatarKey: string | null | undefined;
  /** Final avatar key that will be stored (after merge with existing). */
  finalAvatarKey: string | null;
  finalNickname: string | null;
  /** Actor Discord id — required to attach private presets. */
  actorId: string;
}): Promise<
  | { ok: true; characterPresetId: string | null }
  | { ok: false; error: string; status: number }
> {
  const {
    requestPresetId,
    existingPresetId,
    finalAvatarKey,
    finalNickname,
    actorId,
  } = opts;

  if (requestPresetId === null) {
    return { ok: true, characterPresetId: null };
  }

  if (requestPresetId !== undefined) {
    const preset = await prisma.characterPreset.findFirst({
      where: { id: requestPresetId, deletedAt: null },
    });
    if (!preset) {
      return { ok: false, error: "Character preset not found", status: 400 };
    }
    // Allow keeping an already-linked private preset (e.g. another editor
    // re-saves nick scope) without granting browse/attach of new private ids.
    const keepingExistingLink = requestPresetId === existingPresetId;
    if (!keepingExistingLink && !canAccessPreset(preset.ownerId, actorId)) {
      return {
        ok: false,
        error: "Character preset not found",
        status: 400,
      };
    }
    return { ok: true, characterPresetId: preset.id };
  }

  // Omitted: keep existing unless denormalized fields diverge from preset
  if (!existingPresetId) {
    return { ok: true, characterPresetId: null };
  }

  const preset = await prisma.characterPreset.findFirst({
    where: { id: existingPresetId, deletedAt: null },
  });
  if (!preset) {
    return { ok: true, characterPresetId: null };
  }

  // Nickname on override can be null; preset name is always set — compare trimmed
  const nickOk = (finalNickname ?? "").trim() === preset.name.trim();
  const avatarOk = (finalAvatarKey ?? null) === (preset.avatarKey ?? null);

  if (!nickOk || !avatarOk) {
    return { ok: true, characterPresetId: null };
  }

  return { ok: true, characterPresetId: existingPresetId };
}

/**
 * Bump overlay versions for the scopes an edit touched, without concurrency
 * checks. Each scope has its own watermark: section, campaign (chapter) and global.
 */
export async function bumpAffectedOverlayVersions(opts: {
  sectionIds?: (string | null)[];
  chapterIds?: (string | null)[];
  global?: boolean;
}): Promise<void> {
  const sections = new Set<string>();
  const chapters = new Set<string>();
  for (const sid of opts.sectionIds ?? []) {
    if (sid) sections.add(sid);
  }
  for (const cid of opts.chapterIds ?? []) {
    if (cid) chapters.add(cid);
  }
  if (opts.global) {
    await bumpGlobalVersion(null);
  }
  for (const chapterId of chapters) {
    await bumpChapterVersion(chapterId, null);
  }
  for (const sectionId of sections) {
    await bumpSectionVersion(sectionId, null);
  }
}

/** Scope columns of a speaker override row, for watermark bumps. */
function speakerScopeBump(rows: { sectionId: string | null; chapterId: string | null }[]) {
  return {
    sectionIds: rows.map((r) => r.sectionId),
    chapterIds: rows.map((r) => r.chapterId),
    global: rows.some((r) => !r.sectionId && !r.chapterId),
  };
}

/**
 * Cascade preset name/avatar to all linked active overrides and splits.
 * Call after updating the CharacterPreset row itself.
 */
export async function cascadePresetToLinkedEdits(opts: {
  presetId: string;
  name: string;
  avatarKey: string | null;
  actorId: string;
}): Promise<{ speakerCount: number; splitCount: number }> {
  const { presetId, name, avatarKey, actorId } = opts;

  const speakers = await prisma.speakerOverride.findMany({
    where: { characterPresetId: presetId, deletedAt: null },
    select: { id: true, sectionId: true, chapterId: true },
  });
  const splits = await prisma.characterSplit.findMany({
    where: { characterPresetId: presetId, deletedAt: null },
    select: { id: true, sectionId: true },
  });

  if (speakers.length > 0) {
    await prisma.speakerOverride.updateMany({
      where: { characterPresetId: presetId, deletedAt: null },
      data: {
        nickname: name,
        avatarKey,
        updatedById: actorId,
        version: { increment: 1 },
      },
    });
  }

  if (splits.length > 0) {
    await prisma.characterSplit.updateMany({
      where: { characterPresetId: presetId, deletedAt: null },
      data: {
        nickname: name,
        avatarKey,
        updatedById: actorId,
        version: { increment: 1 },
      },
    });
  }

  // Section, campaign (chapter) and global rows each have their own watermark.
  if (speakers.length > 0 || splits.length > 0) {
    await bumpAffectedOverlayVersions({
      ...speakerScopeBump(speakers),
      sectionIds: [
        ...speakers.map((s) => s.sectionId),
        ...splits.map((s) => s.sectionId),
      ],
    });
  }

  invalidateOverlayCache();

  await prisma.editEvent.create({
    data: {
      sectionId: null,
      type: "PRESET_CASCADE",
      entityType: "CharacterPreset",
      entityId: presetId,
      authorId: actorId,
      summary: `Cascaded preset “${name}” to ${speakers.length} speaker override(s) and ${splits.length} character split(s)`,
      payloadAfter: {
        name,
        avatarKey,
        speakerCount: speakers.length,
        splitCount: splits.length,
      },
    },
  });

  return { speakerCount: speakers.length, splitCount: splits.length };
}

/**
 * Soft-delete a preset: always unlink linked rows; optionally soft-delete those edits.
 */
export async function deleteCharacterPreset(opts: {
  presetId: string;
  actorId: string;
  revertLinked: boolean;
}): Promise<{ speakerCount: number; splitCount: number }> {
  const { presetId, actorId, revertLinked } = opts;

  const preset = await prisma.characterPreset.findUnique({
    where: { id: presetId },
  });
  if (!preset || preset.deletedAt) {
    throw new Error("NOT_FOUND");
  }

  const speakers = await prisma.speakerOverride.findMany({
    where: { characterPresetId: presetId, deletedAt: null },
    select: { id: true, sectionId: true, chapterId: true },
  });
  const splits = await prisma.characterSplit.findMany({
    where: { characterPresetId: presetId, deletedAt: null },
    select: { id: true, sectionId: true },
  });

  await prisma.characterPreset.update({
    where: { id: presetId },
    data: {
      deletedAt: new Date(),
      updatedById: actorId,
    },
  });

  if (revertLinked) {
    if (speakers.length > 0) {
      await prisma.speakerOverride.updateMany({
        where: { characterPresetId: presetId, deletedAt: null },
        data: {
          deletedAt: new Date(),
          characterPresetId: null,
          updatedById: actorId,
          version: { increment: 1 },
        },
      });
    }
    if (splits.length > 0) {
      await prisma.characterSplit.updateMany({
        where: { characterPresetId: presetId, deletedAt: null },
        data: {
          deletedAt: new Date(),
          characterPresetId: null,
          updatedById: actorId,
          version: { increment: 1 },
        },
      });
    }
  } else {
    // Unlink only — keep nick/avatar on the overlay rows
    if (speakers.length > 0) {
      await prisma.speakerOverride.updateMany({
        where: { characterPresetId: presetId },
        data: { characterPresetId: null },
      });
    }
    if (splits.length > 0) {
      await prisma.characterSplit.updateMany({
        where: { characterPresetId: presetId },
        data: { characterPresetId: null },
      });
    }
  }

  if (revertLinked && (speakers.length > 0 || splits.length > 0)) {
    await bumpAffectedOverlayVersions({
      ...speakerScopeBump(speakers),
      sectionIds: [
        ...speakers.map((s) => s.sectionId),
        ...splits.map((s) => s.sectionId),
      ],
    });
  }

  invalidateOverlayCache();

  await prisma.editEvent.create({
    data: {
      sectionId: null,
      type: "PRESET_DELETE",
      entityType: "CharacterPreset",
      entityId: presetId,
      authorId: actorId,
      summary: revertLinked
        ? `Deleted preset “${preset.name}” and reverted ${speakers.length + splits.length} linked edit(s)`
        : `Deleted preset “${preset.name}” (unlinked ${speakers.length + splits.length} edit(s))`,
      payloadBefore: {
        name: preset.name,
        avatarKey: preset.avatarKey,
      },
      payloadAfter: {
        deleted: true,
        revertLinked,
        speakerCount: speakers.length,
        splitCount: splits.length,
      },
    },
  });

  return { speakerCount: speakers.length, splitCount: splits.length };
}

/** Aggregate usage counts for a set of preset ids. */
export async function usageCountsForPresets(
  ids: string[]
): Promise<Map<string, number>> {
  const usage = new Map<string, number>();
  if (ids.length === 0) return usage;

  const [speakerGroups, splitGroups] = await Promise.all([
    prisma.speakerOverride.groupBy({
      by: ["characterPresetId"],
      where: {
        characterPresetId: { in: ids },
        deletedAt: null,
      },
      _count: { _all: true },
    }),
    prisma.characterSplit.groupBy({
      by: ["characterPresetId"],
      where: {
        characterPresetId: { in: ids },
        deletedAt: null,
      },
      _count: { _all: true },
    }),
  ]);

  for (const g of speakerGroups) {
    if (g.characterPresetId) {
      usage.set(
        g.characterPresetId,
        (usage.get(g.characterPresetId) || 0) + g._count._all
      );
    }
  }
  for (const g of splitGroups) {
    if (g.characterPresetId) {
      usage.set(
        g.characterPresetId,
        (usage.get(g.characterPresetId) || 0) + g._count._all
      );
    }
  }
  return usage;
}
