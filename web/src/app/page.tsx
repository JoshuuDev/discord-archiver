import Link from "next/link";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const sections = await prisma.section.findMany({
    orderBy: { order: "asc" },
    include: {
      originChannel: true,
      _count: { select: { messages: true } },
    },
  });

  return (
    <div className="flex h-screen">
      {/* Sidebar */}
      <aside className="w-60 flex-shrink-0 bg-[var(--discord-sidebar)] flex flex-col">
        <div className="h-12 px-4 flex items-center shadow-md font-semibold text-white border-b border-black/20">
          Discord Archiver
        </div>
        <div className="flex-1 overflow-y-auto py-2">
          <div className="px-2 mb-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--discord-muted)] px-2">
              Sections
            </span>
          </div>
          {sections.length === 0 ? (
            <p className="px-4 text-sm text-[var(--discord-muted)]">
              No sections yet. Use the admin tools or bot to create some.
            </p>
          ) : (
            sections.map((s) => (
              <Link
                key={s.id}
                href={`/section/${s.id}`}
                className="flex items-center gap-2 mx-2 px-2 py-1.5 rounded hover:bg-[var(--discord-hover)] text-[var(--discord-muted)] hover:text-[var(--discord-text)] transition-colors"
              >
                <span className="text-lg opacity-60">#</span>
                <span className="truncate text-sm">{s.name}</span>
                <span className="ml-auto text-xs opacity-50">
                  {s._count.messages.toLocaleString()}
                </span>
              </Link>
            ))
          )}
        </div>
        <div className="p-3 border-t border-black/20 text-xs text-[var(--discord-muted)]">
          <Link href="/admin" className="hover:underline">
            Admin tools
          </Link>
        </div>
      </aside>

      {/* Main empty state */}
      <main className="flex-1 flex items-center justify-center bg-[var(--discord-bg)]">
        <div className="text-center max-w-md px-6">
          <h1 className="text-2xl font-bold text-white mb-2">Select a section</h1>
          <p className="text-[var(--discord-muted)]">
            Choose a section from the sidebar to start reading the archived messages.
          </p>
        </div>
      </main>
    </div>
  );
}
