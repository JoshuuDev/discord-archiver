import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { uploadPresetAvatar } from "@/lib/storage";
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

  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: "Avatar must be under 5 MB" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const key = await uploadPresetAvatar(buffer, file.type, presetId);

  return NextResponse.json({
    ok: true,
    avatarKey: key,
    avatarUrl: getMinioUrl(key, "avatars"),
  });
}
