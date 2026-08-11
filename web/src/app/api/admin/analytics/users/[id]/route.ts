import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

/**
 * Per-user analytics: section read-progress matrix (viewed/unviewed + depth +
 * time) and a merged activity timeline (clicks, settings changes, searches).
 */
export async function GET(_req: Request, { params }: Props) {
  const session = await requireAdmin();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;

  const [user, sections, views, clickEvents, searchEvents] = await Promise.all([
    prisma.appUser.findUnique({
      where: { id },
      select: { id: true, username: true, displayName: true, role: true, lastSignInAt: true },
    }),
    prisma.section.findMany({
      orderBy: [{ order: "asc" }],
      select: {
        id: true,
        name: true,
        chapterId: true,
        chapter: { select: { name: true } },
        _count: { select: { messages: true } },
      },
    }),
    prisma.userSectionView.findMany({
      where: { userId: id },
      select: {
        sectionId: true,
        viewCount: true,
        firstViewedAt: true,
        lastViewedAt: true,
        maxScrollDepth: true,
        totalSeconds: true,
      },
    }),
    prisma.userEvent.findMany({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.searchEvent.findMany({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const viewMap = new Map(views.map((v) => [v.sectionId, v]));

  const timeline = [
    ...searchEvents.map((s) => ({
      at: s.createdAt.toISOString(),
      kind: "search" as const,
      label: `search: "${s.query}"`,
      detail: { resultCount: s.resultCount },
    })),
    ...clickEvents.map((e) => ({
      at: e.createdAt.toISOString(),
      kind: "event" as const,
      label:
        e.type === "settings_change"
          ? `settings: ${e.key ?? "?"}`
          : `click: ${e.key ?? "?"}`,
      detail: (e.detail as Record<string, unknown> | null) ?? undefined,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 100);

  return NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      lastSignInAt: user.lastSignInAt.toISOString(),
    },
    totalSections: sections.length,
    viewedCount: views.length,
    sections: sections.map((s) => {
      const v = viewMap.get(s.id);
      return {
        id: s.id,
        name: s.name,
        chapterName: s.chapter?.name ?? null,
        messageCount: s._count.messages,
        viewed: !!v,
        viewCount: v?.viewCount ?? 0,
        firstViewedAt: v?.firstViewedAt.toISOString() ?? null,
        lastViewedAt: v?.lastViewedAt.toISOString() ?? null,
        maxScrollDepth: v?.maxScrollDepth ?? 0,
        totalSeconds: v?.totalSeconds ?? 0,
      };
    }),
    timeline,
  });
}
