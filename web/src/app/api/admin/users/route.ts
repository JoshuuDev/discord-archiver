import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getMinioUrl } from "@/lib/utils";

/** Fields accepted on the user-override create/update body. */
const userOverrideBodySchema = z
  .object({
    discordUserId: z.string().optional(),
    sectionId: z.string().nullable().optional(),
    nickname: z.string().nullable().optional(),
    clearAvatar: z.boolean().optional(),
  })
  .catch({});

/** GET ?userId=...  → current overrides + sample message author info */
export async function GET(req: NextRequest) {
  const session = await requireCapability("users");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = req.nextUrl.searchParams.get("userId");
  if (!userId) {
    return NextResponse.json({ error: "userId required" }, { status: 400 });
  }

  // Sample a message from this author to get current Discord nickname/avatar
  const sample = await prisma.message.findFirst({
    where: { authorId: userId },
    orderBy: { createdAt: "desc" },
    select: {
      authorUsername: true,
      authorDisplayName: true,
      authorAvatarUrl: true,
    },
  });

  const overrides = await prisma.userOverride.findMany({
    where: { discordUserId: userId },
    include: {
      section: { select: { id: true, name: true } },
    },
  });

  // Prefer the cached MinIO avatar (survives Discord CDN avatar churn)
  const cachedAvatar = await prisma.avatarCache.findUnique({
    where: { userId },
    select: { storageKey: true },
  });

  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    select: { id: true, name: true },
  });

  return NextResponse.json({
    userId,
    sample: sample
      ? {
          username: sample.authorUsername,
          displayName: sample.authorDisplayName,
          avatarUrl:
            getMinioUrl(cachedAvatar?.storageKey, "avatars") ||
            sample.authorAvatarUrl,
        }
      : null,
    overrides: overrides.map((o) => ({
      id: o.id,
      sectionId: o.sectionId,
      sectionName: o.section?.name ?? null,
      nickname: o.nickname,
      avatarKey: o.avatarKey,
      avatarUrl: getMinioUrl(o.avatarKey, "avatars"),
    })),
    sections,
  });
}

/** POST – create / update an override (JSON body, no file) */
export async function POST(req: NextRequest) {
  const session = await requireCapability("users");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = userOverrideBodySchema.parse(await req.json());
  const { discordUserId, sectionId, nickname, clearAvatar } = body;

  if (!discordUserId) {
    return NextResponse.json({ error: "discordUserId required" }, { status: 400 });
  }

  // Normalize: empty string sectionId → null (global)
  const sid = sectionId || null;

  const existing = await prisma.userOverride.findUnique({
    where: {
      discordUserId_sectionId: {
        discordUserId,
        // SAFETY: a null sectionId (global override) intentionally matches
        // nothing under Postgres NULL semantics — the findFirst fallback below
        // handles the null-section case. The cast only satisfies Prisma's
        // non-nullable unique-input typing.
        sectionId: sid as string,
      },
    },
  });

  // Prisma's @@unique([discordUserId, sectionId]) with nulls can be tricky.
  // Safer approach: find manually then upsert-ish.
  let record;
  if (existing) {
    const updateData: Prisma.UserOverrideUpdateInput = {
      nickname: nickname === undefined ? existing.nickname : nickname || null,
    };
    if (clearAvatar) {
      updateData.avatarKey = null;
    }
    record = await prisma.userOverride.update({
      where: { id: existing.id },
      data: updateData,
    });
  } else {
    // Try find any matching (including null section)
    const found = await prisma.userOverride.findFirst({
      where: {
        discordUserId,
        sectionId: sid,
      },
    });
    if (found) {
      const updateData: Prisma.UserOverrideUpdateInput = {
        nickname: nickname === undefined ? found.nickname : nickname || null,
      };
      if (clearAvatar) {
        updateData.avatarKey = null;
      }
      record = await prisma.userOverride.update({
        where: { id: found.id },
        data: updateData,
      });
    } else {
      record = await prisma.userOverride.create({
        data: {
          discordUserId,
          sectionId: sid,
          nickname: nickname || null,
        },
      });
    }
  }

  return NextResponse.json({ ok: true, override: record });
}

/** DELETE – remove an override by id */
export async function DELETE(req: NextRequest) {
  const session = await requireCapability("users");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id required" }, { status: 400 });
  }

  await prisma.userOverride.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
