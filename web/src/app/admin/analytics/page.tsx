import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { AnalyticsDashboard } from "./AnalyticsDashboard";

export const dynamic = "force-dynamic";

export default async function AnalyticsAdminPage() {
  const session = await requireCapability("analytics");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="Analytics" group="Insights">
        <p className="text-[var(--discord-muted)] mb-6 text-sm">
          First-party usage statistics from the Caddy access log and the public
          search API. No third-party trackers; visitor IPs are stored only as
          daily-rotating hashes.
        </p>
        <AnalyticsDashboard />
      </AdminPage>
  );
}
