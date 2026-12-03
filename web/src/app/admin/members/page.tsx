import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { MembersForm } from "./MembersForm";

export default async function MembersPage() {
  const session = await requireCapability("roles");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="Members & roles" group="People">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Manage signed-in users and pre-assign roles for Discord IDs that have
          not signed in yet. Role tooltips describe what each role can do.
        </p>
        <MembersForm />
      </AdminPage>
  );
}
