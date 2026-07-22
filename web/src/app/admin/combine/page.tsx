import { requireAdmin } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { CombineForm } from "./CombineForm";

export const dynamic = "force-dynamic";

export default async function CombinePage() {
  const session = await requireAdmin();
  if (!session) redirect("/admin");

  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      originChannelId: true,
      isCombined: true,
      _count: { select: { messages: true } },
    },
  });

  const channels = await prisma.channel.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      _count: { select: { messages: true } },
    },
  });

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">Combine Channels</h1>
      </header>

      <main className="max-w-3xl mx-auto p-6">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Pick an origin section and one or more source channels. The tool finds the earliest and
          latest message times in the origin section, then moves every message from the source
          channels that falls inside that window into the origin section.
        </p>

        {sections.length === 0 ? (
          <div className="bg-[var(--discord-sidebar)] rounded-lg p-6 text-center text-[var(--discord-muted)]">
            No sections yet. Create some with the TOC tool first.
          </div>
        ) : (
          <CombineForm sections={sections} channels={channels} />
        )}
      </main>
    </div>
  );
}
