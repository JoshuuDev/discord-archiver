import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { ReaderShell } from "@/components/ReaderShell";
import { canAccessAdmin } from "@/lib/roles";
import type { AppRole } from "@prisma/client";

export const dynamic = "force-dynamic";

export default async function ReaderLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sections, session] = await Promise.all([
    prisma.section.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        _count: { select: { messages: true } },
      },
    }),
    auth(),
  ]);

  const items = sections.map((s) => ({
    id: s.id,
    name: s.name,
    messageCount: s._count.messages,
  }));

  const role = (session?.user?.role as AppRole | null | undefined) ?? null;
  const showAdminLink = canAccessAdmin(role);

  return (
    <ReaderShell
      sections={items}
      activeSectionId={null}
      showAdminLink={showAdminLink}
    >
      {children}
    </ReaderShell>
  );
}
