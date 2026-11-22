import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { UsersList } from "./UsersList";

export const dynamic = "force-dynamic";

export default async function AnalyticsUsersPage() {
  const session = await requireCapability("analytics");
  if (!session) redirect("/admin");

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin/analytics" className="text-[var(--discord-muted)] hover:text-white">
          ← Analytics
        </Link>
        <h1 className="text-lg font-semibold text-white">User activity</h1>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Signed-in users and their section read-progress. Click a user for the
          full per-section matrix and activity timeline.
        </p>
        <UsersList />
      </main>
    </div>
  );
}
