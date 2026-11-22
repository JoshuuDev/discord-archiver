import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { UsersForm } from "./UsersForm";

export default async function UsersPage() {
  const session = await requireCapability("users");
  if (!session) redirect("/admin");

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">User Overrides</h1>
      </header>

      <main className="max-w-3xl mx-auto p-6">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Look up any Discord user ID that appears in the archive. Set a global nickname / avatar
          that applies everywhere, or a section-specific override that only shows in that section.
          Section overrides win over global.
        </p>
        <UsersForm />
      </main>
    </div>
  );
}
