import { NextRequest, NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import {
  storeUploadedAvatar,
  UnsupportedAvatarFormatError,
} from "@/lib/avatarUpload";
import { AVATAR_MAX_UPLOAD_BYTES, formatMb } from "@/lib/imageLimits";
import { getMinioUrl } from "@/lib/utils";

/** Upload avatar for a character preset (does not write DB). */
export async function POST(req: NextRequest) {
  const user = await requireCapability("presets");
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const fileEntry = form.get("file");
  const file = fileEntry instanceof File ? fileEntry : null;
  const presetIdEntry = form.get("presetId");
  const presetId = (presetIdEntry instanceof File ? null : presetIdEntry) || undefined;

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
