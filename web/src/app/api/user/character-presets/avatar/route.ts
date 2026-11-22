import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import {
  storeUploadedAvatar,
  UnsupportedAvatarFormatError,
} from "@/lib/avatarUpload";
import { AVATAR_MAX_UPLOAD_BYTES, formatMb } from "@/lib/imageLimits";
import { getMinioUrl } from "@/lib/utils";

/** Upload avatar for a user-owned character preset (does not write DB). */
export async function POST(req: NextRequest) {
  const session = await auth();
  const discordId = session?.user?.discordId;
  if (!discordId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const file = z.instanceof(File).nullable().catch(null).parse(form.get("file"));
  const presetId = z.string().nullable().catch(null).parse(form.get("presetId")) || undefined;

  if (!file) {
    return NextResponse.json({ error: "file required" }, { status: 400 });
  }

  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "Only image files allowed" }, { status: 400 });
  }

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
      scope: "preset",
      ownerId: presetId ?? null,
    });
  } catch (err) {
    if (err instanceof UnsupportedAvatarFormatError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }

  return NextResponse.json({
    ok: true,
    avatarKey: stored.avatarKey,
    avatarUrl: stored.avatarUrl,
    originalUrl: getMinioUrl(stored.originalKey, "avatars"),
    compressed: stored.compressed,
  });
}
