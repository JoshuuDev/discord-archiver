import Link from "next/link";
import { prisma } from "@/lib/db";
import { UserChrome } from "@/components/UserChrome";
import { MobileNavToggle } from "@/components/MobileNavToggle";
import { redirect } from "next/navigation";
import { redirectNonEditor } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function EditorHomePage() {
  await redirectNonEditor("/");
  const first = await prisma.section.findFirst({
    orderBy: { order: "asc" },
    select: { id: true },
  });

  if (first) {
    redirect(`/editor/section/${first.id}`);
  }

  return (
    <>
      <header className="h-12 min-h-12 px-2 sm:px-4 flex items-center gap-2 shadow-md border-b border-[var(--discord-line)] flex-shrink-0">
        <MobileNavToggle />
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-[var(--discord-accent)] text-white">
            Editor Mode
          </span>
        </div>
        <UserChrome />
      </header>
      <section
        aria-label="Editor"
        className="flex-1 flex items-center justify-center"
      >
        <div className="text-center max-w-md px-6">
          <h1 className="text-xl font-bold text-heading mb-2">No sections yet</h1>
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
      </section>
    </>
  );
}
