import { NextRequest, NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { bumpSectionVersion, invalidateOverlayCache } from "@/lib/overlay";

/**
 * Admin-only message hide / content edit (overlay; archive row untouched).
 * POST { messageId, sectionId, hidden?, content?, baseSectionVersion? }
 */
export async function POST(req: NextRequest) {
  const user = await requireCapability("message_content");
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: messageId is validated below; every other field is optional and
  // read defensively (?? / !== undefined / != null) throughout the handler.
  const {
    messageId,
    sectionId,
    hidden,
    content,
    baseSectionVersion,
  } = body as {
    messageId?: string;
    sectionId?: string | null;
    hidden?: boolean;
    content?: string | null;
    baseSectionVersion?: number | null;
  };

  if (!messageId) {
    return NextResponse.json({ error: "messageId required" }, { status: 400 });
  }

  const message = await prisma.message.findUnique({ where: { id: messageId } });
  if (!message) {
    return NextResponse.json({ error: "Message not found" }, { status: 404 });
  }

  const sid = sectionId ?? message.sectionId ?? null;

  if (sid && baseSectionVersion != null) {
    const meta = await prisma.sectionOverlayMeta.findUnique({
      where: { sectionId: sid },
    });
    const current = meta?.version ?? 0;
    if (current !== baseSectionVersion) {
      return NextResponse.json(
        { error: "Conflict", code: "VERSION_CONFLICT", sectionVersion: current },
        { status: 409 }
      );
    }
  }

  const existing = await prisma.messageContentOverride.findUnique({
    where: { messageId },
  });

  const nextHidden =
    hidden !== undefined ? hidden : existing?.hidden ?? false;
  const nextContent =
    content === undefined
      ? existing?.deletedAt
        ? null
        : existing?.content ?? null
      : content;

  const payloadBefore = existing
    ? {
        hidden: existing.hidden,
        content: existing.content,
        deletedAt: existing.deletedAt,
      }
    : null;

  let record;
  if (existing) {
    record = await prisma.messageContentOverride.update({
      where: { messageId },
      data: {
        sectionId: sid,
        hidden: nextHidden,
        content: nextContent,
        version: { increment: 1 },
        updatedById: user.discordId,
        deletedAt: null,
      },
    });
  } else {
    record = await prisma.messageContentOverride.create({
      data: {
        messageId,
        sectionId: sid,
        hidden: nextHidden,
        content: nextContent,
        createdById: user.discordId,
        updatedById: user.discordId,
      },
    });
  }

  if (sid) {
    await bumpSectionVersion(sid, null);
  }
  invalidateOverlayCache();

  await prisma.editEvent.create({
    data: {
      sectionId: sid,
      type: nextHidden ? "MESSAGE_HIDE" : "MESSAGE_EDIT",
      entityType: "MessageContentOverride",
      entityId: record.id,
      authorId: user.discordId,
      summary: nextHidden
        ? `Hid message ${messageId}`
        : `Edited content of message ${messageId}`,
      payloadBefore: payloadBefore ?? undefined,
      payloadAfter: {
        messageId,
        hidden: record.hidden,
        content: record.content,
      },
    },
  });

  return NextResponse.json({
    ok: true,
    override: {
      id: record.id,
      messageId: record.messageId,
      hidden: record.hidden,
      content: record.content,
      version: record.version,
    },
  });
}

/** DELETE — clear overlay for a message (unhide + restore content). */
export async function DELETE(req: NextRequest) {
  const user = await requireCapability("message_content");
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  // SAFETY: messageId is validated below; sectionId/baseSectionVersion are
  // optional and read defensively (?? / != null) throughout the handler.
  const { messageId, sectionId, baseSectionVersion } = body as {
    messageId?: string;
    sectionId?: string | null;
    baseSectionVersion?: number | null;
  };

  if (!messageId) {
    return NextResponse.json({ error: "messageId required" }, { status: 400 });
  }

  const existing = await prisma.messageContentOverride.findUnique({
    where: { messageId },
  });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ ok: true, cleared: false });
  }

  const sid = sectionId ?? existing.sectionId ?? null;

  if (sid && baseSectionVersion != null) {
    const meta = await prisma.sectionOverlayMeta.findUnique({
      where: { sectionId: sid },
    });
    const current = meta?.version ?? 0;
    if (current !== baseSectionVersion) {
      return NextResponse.json(
        { error: "Conflict", code: "VERSION_CONFLICT", sectionVersion: current },
        { status: 409 }
      );
    }
  }

  await prisma.messageContentOverride.update({
    where: { messageId },
    data: {
      deletedAt: new Date(),
      hidden: false,
      content: null,
      updatedById: user.discordId,
      version: { increment: 1 },
    },
  });

  if (sid) {
    await bumpSectionVersion(sid, null);
  }
  invalidateOverlayCache();

  await prisma.editEvent.create({
    data: {
      sectionId: sid,
      type: "MESSAGE_OVERRIDE_CLEAR",
      entityType: "MessageContentOverride",
      entityId: existing.id,
      authorId: user.discordId,
      summary: `Cleared message overlay for ${messageId}`,
      payloadBefore: {
        hidden: existing.hidden,
        content: existing.content,
      },
      payloadAfter: { deleted: true },
    },
  });

  return NextResponse.json({ ok: true, cleared: true });
}
