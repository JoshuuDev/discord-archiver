import Link from "next/link";
import { prisma } from "@/lib/db";
import { UserChrome } from "@/components/UserChrome";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function EditorHomePage() {
  const first = await prisma.section.findFirst({
    orderBy: { order: "asc" },
    select: { id: true },
  });

  if (first) {
    redirect(`/editor/section/${first.id}`);
  }

  return (
    <>
      <header className="h-12 px-4 flex items-center justify-between shadow-md border-b border-black/20 flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-[var(--discord-accent)] text-white">
            Editor Mode
          </span>
        </div>
        <UserChrome />
      </header>
      <main className="flex-1 flex items-center justify-center">
        <div className="text-center max-w-md px-6">
          <h1 className="text-xl font-bold text-white mb-2">No sections yet</h1>
          <p className="text-[var(--discord-muted)] mb-4">
            Create sections in the Admin Panel before editing.
          </p>
          <Link
            href="/"
            className="text-[var(--discord-accent)] hover:underline text-sm"
          >
            ← Exit Editor Mode
          </Link>
        </div>
      </main>
    </>
  );
}
