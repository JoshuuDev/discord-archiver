import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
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
    <AdminPage title="User activity" group="Insights" back={{ href: "/admin/analytics/users", label: "Users" }}>
        <UserDetail userId={id} />
      </AdminPage>
  );
}
