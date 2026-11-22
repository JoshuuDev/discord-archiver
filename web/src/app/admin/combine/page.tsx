import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { CombineAdmin } from "./CombineAdmin";

export const dynamic = "force-dynamic";

export default async function CombinePage() {
  const session = await requireCapability("combine");
  if (!session) redirect("/admin");

  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    select: {
      id: true,
      name: true,
      originChannelId: true,
      isCombined: true,
      originChannel: {
        select: {
          guildId: true,
          guild: { select: { name: true } },
        },
      },
      _count: { select: { messages: true } },
    },
  });

  const channels = await prisma.channel.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      guildId: true,
      guild: { select: { name: true } },
      _count: { select: { messages: true } },
    },
  });

  const guilds = await prisma.guild.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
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
          Pick an origin section or an entire origin channel, then one or more
          source channels. Messages from sources that fall inside each origin
          section&apos;s time range are moved into that section. Filter by
          guild/server to focus large archives. Combined sections show channel
          names between cross-channel messages in the reader. Every run is
          logged below with the messages it moved and the gaps it left, and can
          be undone.
        </p>

        {sections.length === 0 ? (
          <div className="bg-[var(--discord-sidebar)] rounded-lg p-6 text-center text-[var(--discord-muted)]">
            No sections yet. Create some with the TOC tool first.
          </div>
        ) : (
          <CombineAdmin
            sections={sections.map((s) => ({
              id: s.id,
              name: s.name,
              originChannelId: s.originChannelId,
              isCombined: s.isCombined,
              guildId: s.originChannel.guildId,
              guildName: s.originChannel.guild?.name ?? null,
              _count: s._count,
            }))}
            channels={channels.map((c) => ({
              id: c.id,
              name: c.name,
              guildId: c.guildId,
              guildName: c.guild?.name ?? null,
              _count: c._count,
            }))}
            guilds={guilds}
          />
        )}
      </main>
    </div>
  );
}
