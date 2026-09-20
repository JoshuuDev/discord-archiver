import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  recordPresetUsage,
  resolveCharacterPresetId,
} from "@/lib/characterPresets";
import {
  bumpChapterVersion,
  bumpGlobalVersion,
  bumpSectionVersion,
  invalidateOverlayCache,
  pickSpeakerOverride,
  speakerScopeColumns,
  speakerScopeOf,
  type SpeakerScope,
} from "@/lib/overlay";
import { getMinioUrl } from "@/lib/utils";

/** Scope from the request body; older clients sent only `sectionId` (null = global). */
function parseScope(value: unknown, sectionId: string | null): SpeakerScope {
  if (value === "section" || value === "campaign" || value === "global") {
    return value;
  }
  return sectionId ? "section" : "global";
}

/**
 * Campaign (chapter) of a section — always derived server-side, never trusted
 * from the client.
 */
async function chapterIdForSection(
  sectionId: string | null
): Promise<string | null> {
  if (!sectionId) return null;
  const section = await prisma.section.findUnique({
    where: { id: sectionId },
    select: { chapterId: true },
  });
  return section?.chapterId ?? null;
}

/**
 * GET ?discordUserId=&sectionId= — effective override (section > campaign > global)
 * plus which scopes already have an override for this user.
 */
export async function GET(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const discordUserId = req.nextUrl.searchParams.get("discordUserId");
  const sectionId = req.nextUrl.searchParams.get("sectionId");
  if (!discordUserId) {
    return NextResponse.json({ error: "discordUserId required" }, { status: 400 });
  }

  const chapterId = await chapterIdForSection(sectionId);

  // Global rows: both scope columns null (spelled out — Prisma's null handling is
  // three-valued, so a looser filter can read campaign rows as global).
  const filters: Prisma.SpeakerOverrideWhereInput[] = [
    { sectionId: null, chapterId: null },
  ];
  if (sectionId) filters.push({ sectionId });
  if (chapterId) filters.push({ sectionId: null, chapterId });

  const candidates = await prisma.speakerOverride.findMany({
    where: { discordUserId, deletedAt: null, OR: filters },
  });

  const scopes = {
    section: Boolean(sectionId) && candidates.some((c) => c.sectionId === sectionId),
    campaign: Boolean(chapterId) && candidates.some((c) => c.chapterId === chapterId),
    global: candidates.some((c) => c.sectionId == null && c.chapterId == null),
  };

  const override = pickSpeakerOverride(candidates, sectionId, chapterId);
  if (!override) {
    return NextResponse.json({ override: null, scope: null, scopes, chapterId });
  }

  return NextResponse.json({
    override: {
      id: override.id,
      discordUserId: override.discordUserId,
      sectionId: override.sectionId,
      chapterId: override.chapterId,
      scope: speakerScopeOf(override),
      nickname: override.nickname,
      avatarKey: override.avatarKey,
      avatarUrl: getMinioUrl(override.avatarKey, "avatars"),
      characterPresetId: override.characterPresetId,
      version: override.version,
    },
    scope: speakerScopeOf(override),
    scopes,
    chapterId,
  });
}

/** POST — upsert speaker override at the requested scope */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: required fields (discordUserId / scope) are validated right after;
  // optional fields are read defensively (?? null / !== undefined) below.
  const {
    discordUserId,
    scope: requestScope,
    sectionId,
    nickname,
    avatarKey,
    characterPresetId: requestPresetId,
    baseSectionVersion,
    baseChapterVersion,
    baseGlobalVersion,
  } = body as {
    discordUserId: string;
    scope?: string;
    sectionId?: string | null;
    nickname?: string | null;
    avatarKey?: string | null;
    characterPresetId?: string | null;
    baseSectionVersion?: number | null;
    baseChapterVersion?: number | null;
    baseGlobalVersion?: number | null;
  };

  if (!discordUserId) {
    return NextResponse.json({ error: "discordUserId required" }, { status: 400 });
  }

  const sid = sectionId || null;
  const scope = parseScope(requestScope, sid);
  const chapterId = await chapterIdForSection(sid);

  if (scope === "section" && !sid) {
    return NextResponse.json(
      { error: "sectionId required for session scope" },
      { status: 400 }
    );
  }
  if (scope === "campaign" && !chapterId) {
    return NextResponse.json(
      { error: "This section is not in a campaign" },
      { status: 400 }
    );
  }

  const cols = speakerScopeColumns(scope, { sectionId: sid, chapterId });

  // Concurrency — bump only the watermark of the scope being written, so a
  // campaign edit never conflicts with a section-scoped editor (and vice versa).
  if (cols.sectionId) {
    const bump = await bumpSectionVersion(cols.sectionId, baseSectionVersion ?? null);
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  } else if (cols.chapterId) {
    const bump = await bumpChapterVersion(cols.chapterId, baseChapterVersion ?? null);
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  } else {
    const bump = await bumpGlobalVersion(baseGlobalVersion ?? null);
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  }

  // Scope columns are spelled out (explicit nulls) so each scope keeps exactly one
  // row per user; a soft-deleted row for this scope is revived.
  const existing = await prisma.speakerOverride.findFirst({
    where: {
      discordUserId,
      sectionId: cols.sectionId,
      chapterId: cols.chapterId,
    },
  });

  const finalNickname =
    nickname === undefined ? (existing?.nickname ?? null) : nickname;
  const finalAvatarKey =
    avatarKey === undefined ? (existing?.avatarKey ?? null) : avatarKey || null;

  const presetRes = await resolveCharacterPresetId({
    requestPresetId,
    existingPresetId: existing?.characterPresetId ?? null,
    nickname: finalNickname,
    avatarKey: finalAvatarKey,
    finalAvatarKey,
    finalNickname,
    actorId: user.discordId,
  });
  if (!presetRes.ok) {
    return NextResponse.json(
      { error: presetRes.error },
      { status: presetRes.status }
    );
  }

  const before = existing
    ? {
        nickname: existing.nickname,
        avatarKey: existing.avatarKey,
        characterPresetId: existing.characterPresetId,
        sectionId: existing.sectionId,
        chapterId: existing.chapterId,
        scope: speakerScopeOf(existing),
        deletedAt: existing.deletedAt,
      }
    : null;

  let record;
  if (existing) {
    record = await prisma.speakerOverride.update({
      where: { id: existing.id },
      data: {
        nickname: finalNickname,
        avatarKey: finalAvatarKey,
        characterPresetId: presetRes.characterPresetId,
        version: { increment: 1 },
        updatedById: user.discordId,
        deletedAt: null,
      },
    });
  } else {
    record = await prisma.speakerOverride.create({
      data: {
        discordUserId,
        sectionId: cols.sectionId,
        chapterId: cols.chapterId,
        nickname: finalNickname,
        avatarKey: finalAvatarKey,
        characterPresetId: presetRes.characterPresetId,
        createdById: user.discordId,
        updatedById: user.discordId,
      },
    });
  }

  const scopeLabel =
    scope === "section" ? "session" : scope === "campaign" ? "campaign" : "global";

  await prisma.editEvent.create({
    data: {
      // Section- AND campaign-scoped edits are filed under the section the editor
      // worked in (so Recent Edits can show and revert them); global edits stay
      // unassigned, as before.
      sectionId: scope === "global" ? null : sid,
      type: "SPEAKER_UPSERT",
      entityType: "SpeakerOverride",
      entityId: record.id,
      authorId: user.discordId,
      summary: `Speaker override for ${discordUserId} (${scopeLabel}): ${record.nickname || "(no nick)"}`,
      payloadBefore: before ?? undefined,
      payloadAfter: {
        nickname: record.nickname,
        avatarKey: record.avatarKey,
        characterPresetId: record.characterPresetId,
        sectionId: record.sectionId,
        chapterId: record.chapterId,
        scope,
        discordUserId,
      },
    },
  });

  invalidateOverlayCache();

  if (presetRes.characterPresetId) {
    try {
      await recordPresetUsage(user.discordId, presetRes.characterPresetId);
    } catch {
      /* usage is best-effort */
    }
  }

  return NextResponse.json({ ok: true, override: record, scope });
}

/** DELETE — soft-delete speaker override */
export async function DELETE(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: `id` is validated right after; the version fields are optional
  // and read defensively in the concurrency checks below.
  const { id, baseSectionVersion, baseChapterVersion, baseGlobalVersion } = body as {
    id: string;
    baseSectionVersion?: number | null;
    baseChapterVersion?: number | null;
    baseGlobalVersion?: number | null;
  };

  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.speakerOverride.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Bump the watermark of the row's own scope.
  if (existing.sectionId) {
    const bump = await bumpSectionVersion(
      existing.sectionId,
      baseSectionVersion ?? null
    );
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  } else if (existing.chapterId) {
    const bump = await bumpChapterVersion(
      existing.chapterId,
      baseChapterVersion ?? null
    );
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  } else {
    const bump = await bumpGlobalVersion(baseGlobalVersion ?? null);
    if (!bump.ok) {
      return NextResponse.json(
        { error: "Conflict", version: bump.version },
        { status: 409 }
      );
    }
  }

  const record = await prisma.speakerOverride.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      version: { increment: 1 },
      updatedById: user.discordId,
    },
  });

  await prisma.editEvent.create({
    data: {
      sectionId: existing.sectionId,
      type: "SPEAKER_DELETE",
      entityType: "SpeakerOverride",
      entityId: record.id,
      authorId: user.discordId,
      summary: `Removed ${speakerScopeOf(existing)} speaker override for ${existing.discordUserId}`,
      payloadBefore: {
        nickname: existing.nickname,
        avatarKey: existing.avatarKey,
        characterPresetId: existing.characterPresetId,
        sectionId: existing.sectionId,
        chapterId: existing.chapterId,
        scope: speakerScopeOf(existing),
        discordUserId: existing.discordUserId,
      },
      payloadAfter: { deleted: true },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true });
}
