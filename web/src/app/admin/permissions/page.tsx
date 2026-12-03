import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { PermissionsForm } from "./PermissionsForm";

export default async function PermissionsPage() {
  const session = await requireCapability("permissions");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="Permissions" group="People">
        <p className="text-sm text-[var(--discord-muted)] mb-6">
          Fixed capabilities per existing role. Administrator always keeps
          everything and cannot be locked out.
        </p>
        <PermissionsForm />
      </AdminPage>
  );
}
