import { NextRequest, NextResponse } from "next/server";
import { requireEditor } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  recordPresetUsage,
  resolveCharacterPresetId,
} from "@/lib/characterPresets";
import {
  bumpGlobalVersion,
  bumpSectionVersion,
  invalidateOverlayCache,
} from "@/lib/overlay";
import { getMinioUrl } from "@/lib/utils";

/** GET ?discordUserId=&sectionId= — current active override (section preferred) */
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

  const sectionOverride = sectionId
    ? await prisma.speakerOverride.findFirst({
        where: { discordUserId, sectionId, deletedAt: null },
      })
    : null;
  const globalOverride = await prisma.speakerOverride.findFirst({
    where: { discordUserId, sectionId: null, deletedAt: null },
  });

  const override = sectionOverride || globalOverride;
  if (!override) {
    return NextResponse.json({ override: null });
  }

  return NextResponse.json({
    override: {
      id: override.id,
      discordUserId: override.discordUserId,
      sectionId: override.sectionId,
      nickname: override.nickname,
      avatarKey: override.avatarKey,
      avatarUrl: getMinioUrl(override.avatarKey, "avatars"),
      characterPresetId: override.characterPresetId,
      version: override.version,
    },
  });
}

/** POST — upsert speaker override */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: required fields (discordUserId / id) are validated right after;
  // optional fields are read defensively (?? null / !== undefined) below.
  const {
    discordUserId,
    sectionId,
    nickname,
    avatarKey,
    characterPresetId: requestPresetId,
    baseSectionVersion,
    baseGlobalVersion,
  } = body as {
    discordUserId: string;
    sectionId?: string | null;
    nickname?: string | null;
    avatarKey?: string | null;
    characterPresetId?: string | null;
    baseSectionVersion?: number | null;
    baseGlobalVersion?: number | null;
  };

  if (!discordUserId) {
    return NextResponse.json({ error: "discordUserId required" }, { status: 400 });
  }

  const sid = sectionId || null;

  // Concurrency
  if (sid) {
    const bump = await bumpSectionVersion(sid, baseSectionVersion ?? null);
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

  const existing = await prisma.speakerOverride.findFirst({
    where: { discordUserId, sectionId: sid },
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
        sectionId: sid,
        nickname: finalNickname,
        avatarKey: finalAvatarKey,
        characterPresetId: presetRes.characterPresetId,
        createdById: user.discordId,
        updatedById: user.discordId,
      },
    });
  }

  await prisma.editEvent.create({
    data: {
      sectionId: sid,
      type: "SPEAKER_UPSERT",
      entityType: "SpeakerOverride",
      entityId: record.id,
      authorId: user.discordId,
      summary: `Speaker override for ${discordUserId}${sid ? ` (section)` : " (global)"}: ${record.nickname || "(no nick)"}`,
      payloadBefore: before ?? undefined,
      payloadAfter: {
        nickname: record.nickname,
        avatarKey: record.avatarKey,
        characterPresetId: record.characterPresetId,
        sectionId: sid,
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

  return NextResponse.json({ ok: true, override: record });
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
  const { id, baseSectionVersion, baseGlobalVersion } = body as {
    id: string;
    baseSectionVersion?: number | null;
    baseGlobalVersion?: number | null;
  };

  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  const existing = await prisma.speakerOverride.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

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
      summary: `Removed speaker override for ${existing.discordUserId}`,
      payloadBefore: {
        nickname: existing.nickname,
        avatarKey: existing.avatarKey,
        characterPresetId: existing.characterPresetId,
        sectionId: existing.sectionId,
        discordUserId: existing.discordUserId,
      },
      payloadAfter: { deleted: true },
    },
  });

  invalidateOverlayCache();
  return NextResponse.json({ ok: true });
}
