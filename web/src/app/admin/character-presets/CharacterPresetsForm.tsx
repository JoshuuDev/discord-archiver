"use client";
import { withBasePath } from "@/lib/basePath";

import { CharacterPresetsManager } from "@/components/CharacterPresetsManager";

export function CharacterPresetsForm() {
  return (
    <CharacterPresetsManager
      apiBase={withBasePath("/api/admin/character-presets")}
      avatarUploadUrl={withBasePath("/api/admin/character-presets/avatar")}
      notePlaceholder="Admin-only note"
      emptyHint="No presets yet. Create one above."
      catalogLabel="Global catalog"
      variant="global"
    />
  );
}
