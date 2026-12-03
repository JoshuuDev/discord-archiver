import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { UsersForm } from "./UsersForm";

export default async function UsersPage() {
  const session = await requireCapability("users");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="Legacy user overrides" group="More" width="narrow">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Look up any Discord user ID that appears in the archive. Set a global nickname / avatar
          that applies everywhere, or a section-specific override that only shows in that section.
          Section overrides win over global.
        </p>
        <UsersForm />
      </AdminPage>
  );
}
