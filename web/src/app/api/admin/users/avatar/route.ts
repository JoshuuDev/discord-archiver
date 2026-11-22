import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  storeUploadedAvatar,
  UnsupportedAvatarFormatError,
} from "@/lib/avatarUpload";
import { AVATAR_MAX_UPLOAD_BYTES, formatMb } from "@/lib/imageLimits";
import { getMinioUrl } from "@/lib/utils";

export async function POST(req: NextRequest) {
  const session = await requireCapability("users");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const file = z.instanceof(File).nullable().catch(null).parse(form.get("file"));
  const discordUserId = z.string().nullable().catch(null).parse(form.get("discordUserId"));
  const sectionIdRaw = z.string().nullable().catch(null).parse(form.get("sectionId"));
  const sectionId = sectionIdRaw && sectionIdRaw !== "" ? sectionIdRaw : null;

  if (!file || !discordUserId) {
    return NextResponse.json(
      { error: "file and discordUserId required" },
      { status: 400 }
    );
  }

  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "Only image files allowed" }, { status: 400 });
  }

  // Uploads are compressed to what an avatar needs, so this is only a sanity
  // ceiling (the old 5 MB wall is gone).
  if (file.size > AVATAR_MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: `Images up to ${formatMb(AVATAR_MAX_UPLOAD_BYTES)} are accepted, and anything larger than an avatar needs is resized automatically. This one is ${formatMb(file.size)}.`,
      },
      { status: 400 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  let stored;
  try {
    stored = await storeUploadedAvatar({
      buffer,
      scope: "user",
      ownerId: discordUserId,
    });
  } catch (err) {
    if (err instanceof UnsupportedAvatarFormatError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
  const key = stored.avatarKey;

  // Upsert the override with the new avatar key
  const existing = await prisma.userOverride.findFirst({
    where: { discordUserId, sectionId },
  });

  let record;
  if (existing) {
    record = await prisma.userOverride.update({
      where: { id: existing.id },
      data: { avatarKey: key },
    });
  } else {
    record = await prisma.userOverride.create({
      data: {
        discordUserId,
        sectionId,
        avatarKey: key,
      },
    });
  }

  return NextResponse.json({
    ok: true,
    avatarKey: key,
    avatarUrl: getMinioUrl(key, "avatars"),
    originalUrl: getMinioUrl(stored.originalKey, "avatars"),
    compressed: stored.compressed,
    override: record,
  });
}
