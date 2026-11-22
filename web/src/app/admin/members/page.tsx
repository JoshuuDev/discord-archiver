import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { MembersForm } from "./MembersForm";

export default async function MembersPage() {
  const session = await requireCapability("roles");
  if (!session) redirect("/admin");

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin" className="text-[var(--discord-muted)] hover:text-white">
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">Members & roles</h1>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Manage signed-in users and pre-assign roles for Discord IDs that have
          not signed in yet. Role tooltips describe what each role can do.
        </p>
        <MembersForm />
      </main>
    </div>
  );
}
