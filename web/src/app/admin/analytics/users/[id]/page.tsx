import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { UserDetail } from "./UserDetail";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function AnalyticsUserPage({ params }: Props) {
  const session = await requireCapability("analytics");
  if (!session) redirect("/admin");
  const { id } = await params;

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link href="/admin/analytics/users" className="text-[var(--discord-muted)] hover:text-white">
          ← Users
        </Link>
        <h1 className="text-lg font-semibold text-white">User activity</h1>
      </header>

      <main className="max-w-5xl mx-auto p-4 md:p-6">
        <UserDetail userId={id} />
      </main>
    </div>
  );
}
