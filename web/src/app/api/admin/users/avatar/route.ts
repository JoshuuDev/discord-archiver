import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { uploadAvatar } from "@/lib/storage";
import { getMinioUrl } from "@/lib/utils";

export async function POST(req: NextRequest) {
  const session = await requireAdmin();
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

  // 5 MB limit for avatars
  if (file.size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: "Avatar must be under 5 MB" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const key = await uploadAvatar(buffer, discordUserId, file.type);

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
    override: record,
  });
}
