import { requireCapability } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { CharacterPresetsForm } from "./CharacterPresetsForm";

export default async function CharacterPresetsAdminPage() {
  const session = await requireCapability("presets");
  if (!session) redirect("/admin");

  return (
    <div className="min-h-screen bg-[var(--discord-bg)] text-[var(--discord-text)]">
      <header className="bg-[var(--discord-sidebar)] border-b border-black/20 px-4 md:px-6 py-3 md:py-4 flex flex-wrap items-center gap-4">
        <Link
          href="/admin"
          className="text-[var(--discord-muted)] hover:text-white"
        >
          ← Admin
        </Link>
        <h1 className="text-lg font-semibold text-white">Character Presets</h1>
      </header>

      <main className="max-w-3xl mx-auto p-6">
        <p className="text-[var(--discord-muted)] text-sm mb-6">
          Create reusable character names and profile pictures. Editors can pick
          these presets in Editor Mode when using Edit Character or Separate
          Character. Editing a preset updates archive edits still linked to it.
        </p>
        <CharacterPresetsForm />
      </main>
    </div>
  );
}
