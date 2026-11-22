import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Signed-in users with activity summaries (views, searches, clicks/settings
 * events) for the analytics users list. Analytics capability only.
 */
export async function GET() {
  const session = await requireCapability("analytics");
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [users, totalSections, viewAgg, searchAgg, eventAgg] = await Promise.all([
    prisma.appUser.findMany({
      orderBy: [{ lastSignInAt: "desc" }],
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        lastSignInAt: true,
        firstSignInAt: true,
      },
    }),
    prisma.section.count(),
    prisma.userSectionView.groupBy({
      by: ["userId"],
      _count: { _all: true },
      _sum: { viewCount: true },
    }),
    prisma.searchEvent.groupBy({
      by: ["userId"],
      where: { userId: { not: null } },
      _count: { _all: true },
    }),
    prisma.userEvent.groupBy({
      by: ["userId"],
      where: { userId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const viewsByUser = new Map(viewAgg.map((v) => [v.userId, v]));
  const searchesByUser = new Map(searchAgg.map((s) => [s.userId, s]));
  const eventsByUser = new Map(eventAgg.map((e) => [e.userId, e]));

  return NextResponse.json({
    totalSections,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      lastSignInAt: u.lastSignInAt.toISOString(),
      firstSignInAt: u.firstSignInAt.toISOString(),
      sectionsViewed: viewsByUser.get(u.id)?._count._all ?? 0,
      totalViews: viewsByUser.get(u.id)?._sum.viewCount ?? 0,
      searches: searchesByUser.get(u.id)?._count._all ?? 0,
      events: eventsByUser.get(u.id)?._count._all ?? 0,
    })),
  });
}
