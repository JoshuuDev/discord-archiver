import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireEditor } from "@/lib/auth";
import { uploadAvatar } from "@/lib/storage";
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

  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: "Avatar must be under 5 MB" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const key = await uploadAvatar(buffer, discordUserId, file.type);

  return NextResponse.json({
    ok: true,
    avatarKey: key,
    avatarUrl: getMinioUrl(key, "avatars"),
  });
}
