import { requireAdmin } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { TocForm } from "./TocForm";

export default async function TocPage() {
  const session = await requireAdmin();
  if (!session) redirect("/admin");

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-6 py-4 flex items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">TOC → Sections</h1>
      </header>

      <main className="max-w-3xl mx-auto p-6">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Paste the table of contents exactly as it appears in Discord. Supported formats:
        </p>
        <ul className="text-sm text-[var(--discord-muted)] list-disc pl-5 mb-6 space-y-1">
          <li>
            <code>Session 1 (Title): https://discord.com/channels/...</code>
          </li>
          <li>Multiple sessions in one message</li>
          <li>Title on one message, link on the next</li>
        </ul>
        <p className="text-sm text-[var(--discord-muted)] mb-6">
          Missing links are reported but do not stop processing. The bot will then fetch messages
          from each start ID until the next section.
        </p>

        <TocForm />
      </main>
    </div>
  );
}
