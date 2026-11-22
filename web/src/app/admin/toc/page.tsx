import { requireCapability } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import Link from "next/link";
import { TocForm } from "./TocForm";

export const dynamic = "force-dynamic";

export default async function TocPage() {
  const session = await requireCapability("toc");
  if (!session) redirect("/admin");

  const guilds = await prisma.guild.findMany({
    select: { id: true, name: true },
  });
  const guildNames = Object.fromEntries(guilds.map((g) => [g.id, g.name]));

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">TOC → Sections</h1>
      </header>

      <main className="max-w-4xl mx-auto p-4 md:p-6">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Paste the table of contents exactly as it appears in Discord. The full heading
          becomes the section name, and sections are listed in paste order. Links from
          multiple guilds/servers in one paste are supported.
        </p>
        <ul className="text-sm text-[var(--discord-muted)] list-disc pl-5 mb-6 space-y-1">
          <li>
            <code>Session 1 (Introduction)</code> — full title including subtitle
          </li>
          <li>
            <code>Private Session 1 (Side Story)</code>
          </li>
          <li>
            <code>Session 118.5</code> / <code>INTERMISSION #1</code>
          </li>
          <li>
            Title and link on one line:{" "}
            <code>Session 1 (Title): https://discord.com/channels/…</code>
          </li>
          <li>Title on one message, link on the next</li>
          <li>Multiple sessions in one paste (order is preserved)</li>
          <li>
            Multi-guild: each Discord link carries{" "}
            <code>guildId/channelId/messageId</code>
          </li>
        </ul>
        <p className="text-sm text-[var(--discord-muted)] mb-6">
          Missing links are reported but do not stop processing. Message ranges are
          assigned per channel by start snowflake/time. Sidebar order follows this TOC.
          After create, use Chapter Editor to group sections for the reader dropdown,
          and Section Editor → Refresh after re-extracting messages.
        </p>

        <TocForm guildNames={guildNames} />
      </main>
    </div>
  );
}
