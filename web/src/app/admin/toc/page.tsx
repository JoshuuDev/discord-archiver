import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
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
    <AdminPage title="Import a table of contents" group="Archive" width="narrow">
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
      </AdminPage>
  );
}
