import { prisma } from "@/lib/db";
import { ReaderShell } from "@/components/ReaderShell";

export const dynamic = "force-dynamic";

export default async function ReaderLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      _count: { select: { messages: true } },
    },
  });

  const items = sections.map((s) => ({
    id: s.id,
    name: s.name,
    messageCount: s._count.messages,
  }));

  return (
    <ReaderShell sections={items} activeSectionId={null}>
      {children}
    </ReaderShell>
  );
}
