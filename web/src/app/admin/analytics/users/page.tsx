import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { UsersList } from "./UsersList";

export const dynamic = "force-dynamic";

export default async function AnalyticsUsersPage() {
  const session = await requireCapability("analytics");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="User activity" group="Insights" back={{ href: "/admin/analytics", label: "Analytics" }}>
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          Signed-in users and their section read-progress. Click a user for the
          full per-section matrix and activity timeline.
        </p>
        <UsersList />
      </AdminPage>
  );
}
