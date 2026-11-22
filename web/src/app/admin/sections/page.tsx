import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import Link from "next/link";
import { SectionsForm } from "./SectionsForm";

export const dynamic = "force-dynamic";

export default async function SectionsAdminPage() {
  const session = await requireCapability("sections");
  if (!session) redirect("/admin");

  const [sections, guilds] = await Promise.all([
    prisma.section.findMany({
      orderBy: { order: "asc" },
      select: {
        id: true,
        name: true,
        order: true,
        chapterId: true,
        startMessageId: true,
        endMessageId: true,
        isCombined: true,
        originChannelId: true,
        originChannel: {
          select: {
            id: true,
            name: true,
            guildId: true,
            guild: { select: { id: true, name: true } },
          },
        },
        chapter: { select: { id: true, name: true } },
        _count: { select: { messages: true } },
      },
    }),
    prisma.guild.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const rows = sections.map((s) => ({
    id: s.id,
    name: s.name,
    order: s.order,
    chapterId: s.chapterId,
    chapterName: s.chapter?.name ?? null,
    startMessageId: s.startMessageId,
    endMessageId: s.endMessageId,
    isCombined: s.isCombined,
    originChannelId: s.originChannelId,
    channelName: s.originChannel.name,
    guildId: s.originChannel.guildId,
    guildName: s.originChannel.guild.name,
    messageCount: s._count.messages,
  }));

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">Section Editor</h1>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Rename, reorder, or delete sections. Refresh assignments after{" "}
          <code className="bg-black/30 px-1 rounded">/extract</code> so new
          messages fall into existing ranges. Chapter membership is managed in
          the Chapter Editor.
        </p>
        <SectionsForm initialSections={rows} guilds={guilds} />
      </main>
    </div>
  );
}
