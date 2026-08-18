import { redirect } from "next/navigation";
import { requireEditor, auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ReaderShell } from "@/components/ReaderShell";
import { canAccessAdmin } from "@/lib/roles";
import type { AppRole } from "@prisma/client";

export const dynamic = "force-dynamic";

export default async function EditorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const editor = await requireEditor();
  if (!editor) {
    const session = await auth();
    if (!session?.user) redirect("/?signin=1");
    redirect("/?denied=editor");
  }

  const [sections, chapters] = await Promise.all([
    prisma.section.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        chapterId: true,
        _count: { select: { messages: true } },
      },
    }),
    prisma.chapter.findMany({
      orderBy: { order: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const items = sections.map((s) => ({
    id: s.id,
    name: s.name,
    chapterId: s.chapterId,
    messageCount: s._count.messages,
  }));

  // SAFETY: editor.role comes from getSessionUser(), whose session callback
  // writes the DB AppRole enum into the token.
  const role = editor.role as AppRole;
  const showAdminLink = canAccessAdmin(role);

  return (
    <ReaderShell
      sections={items}
      chapters={chapters}
      showAdminLink={showAdminLink}
    >
      {children}
    </ReaderShell>
  );
}
