import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireEditor } from "@/lib/auth";
import {
  storeUploadedAvatar,
  UnsupportedAvatarFormatError,
} from "@/lib/avatarUpload";
import { AVATAR_MAX_UPLOAD_BYTES, formatMb } from "@/lib/imageLimits";
import { getMinioUrl } from "@/lib/utils";

/** Upload avatar for overlay (Trusted+). Does not write archive tables. */
export async function POST(req: NextRequest) {
  const user = await requireEditor();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const file = z.instanceof(File).nullable().catch(null).parse(form.get("file"));
  const discordUserId = z.string().nullable().catch(null).parse(form.get("discordUserId"));

  if (!file || !discordUserId) {
    return NextResponse.json(
      { error: "file and discordUserId required" },
      { status: 400 }
    );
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
      scope: "user",
      ownerId: discordUserId,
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
