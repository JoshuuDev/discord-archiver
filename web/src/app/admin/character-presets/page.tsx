import { requireCapability } from "@/lib/auth";
import { AdminPage } from "@/components/admin/AdminPage";
import { redirect } from "next/navigation";
import { CharacterPresetsForm } from "./CharacterPresetsForm";

export default async function CharacterPresetsAdminPage() {
  const session = await requireCapability("presets");
  if (!session) redirect("/admin");

  return (
    <AdminPage title="Character presets" group="People" width="narrow">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Create reusable character names and profile pictures. Editors can pick
          these presets in Editor Mode when using Edit Character or Separate
          Character. Editing a preset updates archive edits still linked to it.
        </p>
        <CharacterPresetsForm />
      </AdminPage>
  );
}
