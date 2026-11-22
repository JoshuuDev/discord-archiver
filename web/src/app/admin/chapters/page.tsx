import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ChaptersForm } from "./ChaptersForm";

export const dynamic = "force-dynamic";

export default async function ChaptersAdminPage() {
  const session = await requireCapability("chapters");
  if (!session) redirect("/admin");

  const [chapters, sections, guilds] = await Promise.all([
    prisma.chapter.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        description: true,
        order: true,
        sections: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            name: true,
            order: true,
            originChannel: {
              select: {
                guildId: true,
                guild: { select: { name: true } },
              },
            },
            _count: { select: { messages: true } },
          },
        },
        _count: { select: { sections: true } },
      },
    }),
    prisma.section.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        order: true,
        chapterId: true,
        chapter: { select: { name: true } },
        originChannel: {
          select: {
            guildId: true,
            guild: { select: { name: true } },
          },
        },
        _count: { select: { messages: true } },
      },
    }),
    prisma.guild.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">Chapter Editor</h1>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Create chapters for the reader dropdown, then assign exclusive sets of
          sections. Use the guild filter when picking sections from a multi-server
          archive. Unassigned sections do not appear under any chapter.
        </p>
        <ChaptersForm
          initialChapters={chapters.map((c) => ({
            id: c.id,
            name: c.name,
            description: c.description,
            order: c.order,
            sectionCount: c._count.sections,
            sections: c.sections.map((s) => ({
              id: s.id,
              name: s.name,
              order: s.order,
              guildId: s.originChannel.guildId,
              guildName: s.originChannel.guild.name,
              messageCount: s._count.messages,
            })),
          }))}
          initialSections={sections.map((s) => ({
            id: s.id,
            name: s.name,
            order: s.order,
            chapterId: s.chapterId,
            chapterName: s.chapter?.name ?? null,
            guildId: s.originChannel.guildId,
            guildName: s.originChannel.guild.name,
            messageCount: s._count.messages,
          }))}
          guilds={guilds}
        />
      </main>
    </div>
  );
}
